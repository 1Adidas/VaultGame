using System.Net;
using System.Net.Mail;
using System.Text;
using GameVault.Application.Interfaces;
using Microsoft.Extensions.Configuration;

namespace GameVault.Infrastructure.Services;

public class SmtpEmailService(IConfiguration config) : IEmailService
{
    private static bool IsPlaceholder(string? value)
        => string.IsNullOrWhiteSpace(value)
           || value.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase)
           || value.Contains("your_smtp", StringComparison.OrdinalIgnoreCase)
           || value.Contains("your_gmail", StringComparison.OrdinalIgnoreCase);

    private static bool IsLocalSmtpHost(string host)
        => host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
           || host == "127.0.0.1"
           || host.Equals("mailpit", StringComparison.OrdinalIgnoreCase)
           || host.Equals("mailhog", StringComparison.OrdinalIgnoreCase);

    public async Task SendAsync(string to, string subject, string htmlBody, CancellationToken ct = default)
    {
        await TrySendAsync(to, subject, htmlBody, ct);
    }

    public async Task<(bool Success, string? Error)> TrySendAsync(string to, string subject, string htmlBody, CancellationToken ct = default)
    {
        var host = config["Smtp:Host"]?.Trim();
        var port = int.TryParse(config["Smtp:Port"], out var parsedPort) && parsedPort > 0 ? parsedPort : 587;
        var enableSsl = !bool.TryParse(config["Smtp:EnableSsl"], out var parsedSsl) || parsedSsl;
        var username = config["Smtp:Username"]?.Trim();
        var password = config["Smtp:Password"]?.Trim();
        var fromEmail = config["Smtp:FromEmail"]?.Trim();
        var fromName = string.IsNullOrWhiteSpace(config["Smtp:FromName"]) ? "GameVault" : config["Smtp:FromName"]!.Trim();

        if (IsPlaceholder(host))
        {
            Console.WriteLine($"📧 [EMAIL SKIP] Smtp:Host is not configured. Would send to: {to} | Subject: {subject}");
            return (false, "Máy chủ SMTP chưa được cấu hình (thiếu Smtp:Host).");
        }

        var isLocalRelay = IsLocalSmtpHost(host!);
        if (!isLocalRelay && (IsPlaceholder(username) || IsPlaceholder(password)))
        {
            Console.WriteLine($"📧 [EMAIL SKIP] SMTP credentials not configured. Would send to: {to} | Subject: {subject}");
            return (false, "Hệ thống email SMTP chưa được cấu hình tài khoản gửi (Smtp:Username / Smtp:Password).");
        }

        if (IsPlaceholder(fromEmail))
        {
            fromEmail = !IsPlaceholder(username) && username!.Contains('@') ? username : "noreply@gamevault.com";
        }

        var normalizedPassword = password ?? string.Empty;
        if (host!.Contains("gmail", StringComparison.OrdinalIgnoreCase) &&
            normalizedPassword.Length == 19 &&
            normalizedPassword.Count(c => c == ' ') == 3)
        {
            // Google displays App Passwords in 4x4 space-separated groups; normalize for SMTP auth
            normalizedPassword = normalizedPassword.Replace(" ", string.Empty);
        }

        try
        {
            using var message = new MailMessage
            {
                From = new MailAddress(fromEmail!, fromName, Encoding.UTF8),
                Subject = subject,
                SubjectEncoding = Encoding.UTF8,
                Body = htmlBody,
                BodyEncoding = Encoding.UTF8,
                IsBodyHtml = true,
            };
            message.To.Add(to);

            using var client = new SmtpClient(host, port)
            {
                EnableSsl = enableSsl,
                DeliveryMethod = SmtpDeliveryMethod.Network,
                Timeout = 15000,
            };

            if (!IsPlaceholder(username) && !IsPlaceholder(normalizedPassword))
            {
                client.UseDefaultCredentials = false;
                client.Credentials = new NetworkCredential(username, normalizedPassword);
            }

            await client.SendMailAsync(message, ct);
            Console.WriteLine($"📧 [SMTP SENT] To: {to} | Subject: {subject}");
            return (true, null);
        }
        catch (SmtpException ex)
        {
            Console.WriteLine($"📧 [SMTP FAILED] To: {to} | Status: {ex.StatusCode} | Error: {ex.Message}");
            var isAuthError = ex.Message.Contains("535", StringComparison.OrdinalIgnoreCase)
                || ex.Message.Contains("Authentication", StringComparison.OrdinalIgnoreCase)
                || ex.Message.Contains("Username and Password", StringComparison.OrdinalIgnoreCase);

            var userError = isAuthError
                ? "Xác thực máy chủ SMTP thất bại. Vui lòng kiểm tra Smtp:Username và Gmail App Password."
                : "Không thể gửi email qua SMTP. Vui lòng kiểm tra cấu hình SMTP hoặc thử lại sau.";
            return (false, userError);
        }
        catch (Exception ex)
        {
            Console.WriteLine($"📧 [SMTP ERROR] To: {to} | Error: {ex.Message}");
            return (false, "Không thể kết nối tới máy chủ SMTP.");
        }
    }
}
