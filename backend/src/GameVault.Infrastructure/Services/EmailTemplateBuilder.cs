using System.Net;
using System.Text;

namespace GameVault.Infrastructure.Services;

/// <summary>
/// Builds consistent, Steam-inspired transactional HTML emails in formal Vietnamese.
/// Uses table-based left-aligned layout so Gmail/Outlook desktop & mobile clients render cleanly without right-shift.
/// </summary>
public static class EmailTemplateBuilder
{
    private static string Enc(string? value) => WebUtility.HtmlEncode(value ?? string.Empty);

    private static string FormatVietnamTime(DateTime utcOrUnspecified)
    {
        var utc = utcOrUnspecified.Kind == DateTimeKind.Local
            ? utcOrUnspecified.ToUniversalTime()
            : DateTime.SpecifyKind(utcOrUnspecified, DateTimeKind.Utc);
        return $"{utc.AddHours(7):dd/MM/yyyy HH:mm} (UTC+7)";
    }

    public static string BuildSecurityCodeEmail(
        string categoryLabel,
        string fullName,
        string introParagraph,
        string codeLabel,
        string code,
        string validityNote)
    {
        var body = $"""
            <p style="margin:0 0 16px;font-size:14px;line-height:1.65;color:#c7d5e0;">
              {Enc(introParagraph)}
            </p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0;background-color:#101822;border:1px solid #2a475e;border-radius:4px;">
              <tr>
                <td style="padding:20px 24px;text-align:center;">
                  <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1.2px;color:#8f98a0;margin-bottom:10px;">
                    {Enc(codeLabel)}
                  </div>
                  <div style="font-family:Consolas,'Courier New',monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#66c0f4;">
                    {Enc(code)}
                  </div>
                </td>
              </tr>
            </table>
            <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#acb2b8;">
              {Enc(validityNote)}
            </p>
            <p style="margin:0;font-size:12px;line-height:1.6;color:#8f98a0;">
              Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email hoặc đổi mật khẩu ngay để bảo vệ tài khoản.
            </p>
            """;

        return WrapSteamLayout(categoryLabel, fullName, body);
    }

    public static string BuildWelcomeEmail(string fullName, bool isGoogleAccount)
    {
        var accountSource = isGoogleAccount
            ? "Tài khoản GameVault của bạn đã được khởi tạo và liên kết thành công qua Google."
            : "Tài khoản GameVault của bạn đã được kích hoạt thành công.";

        var body = $"""
            <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#c7d5e0;">
              {Enc(accountSource)}
            </p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#101822;border:1px solid #2a475e;border-radius:4px;">
              <tr>
                <td style="padding:16px 20px;font-size:13px;line-height:1.7;color:#c7d5e0;">
                  <div style="font-weight:700;color:#ffffff;margin-bottom:6px;">Các tính năng đã sẵn sàng trên tài khoản của bạn:</div>
                  <div>• Khám phá kho trò chơi bản quyền và trải nghiệm bản chơi thử WebGL trực tiếp trên trình duyệt.</div>
                  <div>• Thanh toán nhanh qua VietQR với cơ chế kích hoạt bản quyền vào Thư viện.</div>
                  <div>• Tải bộ cài bảo mật và quản lý trò chơi qua GameVault Launcher.</div>
                </td>
              </tr>
            </table>
            <p style="margin:0;font-size:13px;line-height:1.6;color:#8f98a0;">
              Chúc bạn có những trải nghiệm giải trí trọn vẹn cùng GameVault.
            </p>
            """;

        return WrapSteamLayout("CHÀO MỪNG THÀNH VIÊN MỚI", fullName, body);
    }

    public static string BuildReceiptEmail(
        string categoryLabel,
        string fullName,
        string introParagraph,
        string orderCode,
        DateTime issuedAtUtc,
        IEnumerable<(string Title, decimal LineTotal)> items,
        decimal totalAmount,
        string currency,
        string closingParagraph)
    {
        var rows = new StringBuilder();
        foreach (var (title, lineTotal) in items)
        {
            var priceText = lineTotal <= 0 ? "Miễn phí" : $"{lineTotal:N0} {Enc(currency)}";
            rows.Append($"""
                <tr>
                  <td style="padding:10px 12px;border-bottom:1px solid #23384a;font-size:13px;color:#e5e7eb;">{Enc(title)}</td>
                  <td style="padding:10px 12px;border-bottom:1px solid #23384a;font-size:13px;color:#ffffff;text-align:right;white-space:nowrap;font-family:Consolas,'Courier New',monospace;">{priceText}</td>
                </tr>
                """);
        }

        var body = $"""
            <p style="margin:0 0 16px;font-size:14px;line-height:1.65;color:#c7d5e0;">
              {Enc(introParagraph)}
            </p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;background-color:#101822;border:1px solid #2a475e;border-radius:4px;">
              <tr>
                <td style="padding:12px 16px;font-size:12px;color:#8f98a0;border-bottom:1px solid #1f3344;">
                  Mã đơn hàng: <strong style="color:#66c0f4;font-family:Consolas,'Courier New',monospace;">#{Enc(orderCode)}</strong>
                </td>
                <td style="padding:12px 16px;font-size:12px;color:#8f98a0;text-align:right;border-bottom:1px solid #1f3344;">
                  Thời gian: <strong style="color:#c7d5e0;">{FormatVietnamTime(issuedAtUtc)}</strong>
                </td>
              </tr>
              <tr>
                <td colspan="2" style="padding:0;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                    <thead>
                      <tr style="background-color:#16222f;">
                        <th style="padding:9px 12px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;color:#8f98a0;border-bottom:1px solid #2a475e;">Trò chơi</th>
                        <th style="padding:9px 12px;text-align:right;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;color:#8f98a0;border-bottom:1px solid #2a475e;">Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows}
                    </tbody>
                    <tfoot>
                      <tr style="background-color:#16222f;">
                        <td style="padding:12px;font-size:13px;font-weight:700;color:#ffffff;">Tổng thanh toán</td>
                        <td style="padding:12px;font-size:15px;font-weight:700;color:#66c0f4;text-align:right;white-space:nowrap;font-family:Consolas,'Courier New',monospace;">{totalAmount:N0} {Enc(currency)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </td>
              </tr>
            </table>
            <p style="margin:0;font-size:13px;line-height:1.6;color:#acb2b8;">
              {Enc(closingParagraph)}
            </p>
            """;

        return WrapSteamLayout(categoryLabel, fullName, body);
    }

    public static string BuildStatusNoticeEmail(
        string categoryLabel,
        string fullName,
        string introParagraph,
        IEnumerable<(string Label, string Value)> details,
        string? closingParagraph = null)
    {
        var detailRows = new StringBuilder();
        foreach (var (label, value) in details)
        {
            if (string.IsNullOrWhiteSpace(value)) continue;
            detailRows.Append($"""
                <tr>
                  <td style="padding:8px 14px;border-bottom:1px solid #1f3344;font-size:12px;color:#8f98a0;width:38%;vertical-align:top;">{Enc(label)}</td>
                  <td style="padding:8px 14px;border-bottom:1px solid #1f3344;font-size:13px;color:#e5e7eb;font-weight:600;vertical-align:top;">{Enc(value)}</td>
                </tr>
                """);
        }

        var closingHtml = string.IsNullOrWhiteSpace(closingParagraph)
            ? string.Empty
            : $"""
               <p style="margin:16px 0 0;font-size:13px;line-height:1.65;color:#acb2b8;">
                 {Enc(closingParagraph)}
               </p>
               """;

        var body = $"""
            <p style="margin:0 0 16px;font-size:14px;line-height:1.65;color:#c7d5e0;">
              {Enc(introParagraph)}
            </p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#101822;border:1px solid #2a475e;border-radius:4px;">
              {detailRows}
            </table>
            {closingHtml}
            """;

        return WrapSteamLayout(categoryLabel, fullName, body);
    }

    private static string WrapSteamLayout(string categoryLabel, string fullName, string innerBodyHtml)
    {
        var safeName = string.IsNullOrWhiteSpace(fullName) ? "Quý khách" : Enc(fullName.Trim());
        var safeCategory = Enc(categoryLabel);

        return $"""
            <!DOCTYPE html>
            <html lang="vi">
            <head>
              <meta charset="utf-8" />
              <meta name="viewport" content="width=device-width, initial-scale=1.0" />
            </head>
            <body style="margin:0;padding:0;font-family:'Segoe UI',Arial,Helvetica,sans-serif;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background-color:#1b2838;border:1px solid #2a475e;border-radius:4px;overflow:hidden;">
                <tr>
                  <td style="background-color:#171a21;padding:20px 28px;border-bottom:2px solid #2a475e;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="font-size:20px;font-weight:700;letter-spacing:2px;color:#ffffff;">GAMEVAULT</td>
                        <td style="font-size:11px;font-weight:700;letter-spacing:1px;color:#66c0f4;text-align:right;text-transform:uppercase;">{safeCategory}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td style="padding:28px;">
                    <p style="margin:0 0 16px;font-size:16px;font-weight:700;color:#ffffff;">Xin chào {safeName},</p>
                    {innerBodyHtml}
                  </td>
                </tr>
                <tr>
                  <td style="background-color:#171a21;padding:18px 28px;border-top:1px solid #2a475e;">
                    <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#c7d5e0;">
                      Trân trọng,<br />
                      <strong style="color:#ffffff;">Đội ngũ Hỗ trợ GameVault</strong>
                    </p>
                    <p style="margin:0;font-size:11px;line-height:1.5;color:#8f98a0;">
                      Đây là email thông báo tự động từ hệ thống GameVault. Vui lòng không trả lời trực tiếp thư này.
                    </p>
                  </td>
                </tr>
              </table>
            </body>
            </html>
            """;
    }
}
