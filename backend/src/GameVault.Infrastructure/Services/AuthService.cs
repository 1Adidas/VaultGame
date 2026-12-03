using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using DnsClient;
using GameVault.Application.Common;
using GameVault.Application.DTOs;
using GameVault.Application.Interfaces;
using GameVault.Domain.Entities;
using GameVault.Domain.Enums;
using GameVault.Infrastructure.Persistence;
using Google.Apis.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace GameVault.Infrastructure.Services;

public partial class AuthService(AppDbContext db, IJwtTokenService jwt, IEmailService email, IConfiguration config, ICacheService cache) : IAuthService
{
    private const int MaxVerificationAttempts = 5;

    [GeneratedRegex(@"^[^\s@]+@(localhost|gamevault\.com|[^\s@]+\.[^\s@]{2,})$", RegexOptions.IgnoreCase | RegexOptions.Compiled)]
    private static partial Regex EmailFormatRegex();

    private static string NormalizeEmail(string? raw) => (raw ?? string.Empty).Trim().ToLowerInvariant();

    private static bool IsValidEmailFormat(string emailAddress)
    {
        if (string.IsNullOrWhiteSpace(emailAddress) || emailAddress.Length > 254 || !EmailFormatRegex().IsMatch(emailAddress))
            return false;
        try
        {
            var addr = new System.Net.Mail.MailAddress(emailAddress);
            return string.Equals(addr.Address, emailAddress, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static bool IsRealEmailDomain(string emailAddress)
    {
        try
        {
            var addr = new System.Net.Mail.MailAddress(emailAddress);
            var domain = addr.Host;

            if (domain.Equals("gamevault.com", StringComparison.OrdinalIgnoreCase) ||
                domain.Equals("localhost", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            var lookup = new LookupClient();
            var result = lookup.Query(domain, QueryType.MX);
            return result.Answers.MxRecords().Any();
        }
        catch
        {
            return false;
        }
    }

    private static string HashVerificationCode(string emailAddress, string purpose, string code)
    {
        var input = $"{emailAddress}|{purpose}|{code.Trim()}";
        return Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(input)));
    }

    private async Task<AuthVerificationToken> IssueVerificationTokenAsync(string normalizedEmail, string purpose, string rawCode, TimeSpan ttl, CancellationToken ct)
    {
        var existingTokens = await db.AuthVerificationTokens
            .Where(t => t.Email == normalizedEmail && t.Purpose == purpose && !t.IsUsed)
            .ToListAsync(ct);

        foreach (var t in existingTokens)
        {
            t.IsUsed = true;
        }

        var token = new AuthVerificationToken
        {
            Email = normalizedEmail,
            Purpose = purpose,
            CodeHash = HashVerificationCode(normalizedEmail, purpose, rawCode),
            ExpiresAt = DateTime.UtcNow.Add(ttl),
            FailedAttempts = 0,
            MaxAttempts = MaxVerificationAttempts,
            IsUsed = false,
            CreatedAt = DateTime.UtcNow
        };
        db.AuthVerificationTokens.Add(token);
        await db.SaveChangesAsync(ct);
        return token;
    }

    private async Task VerifyAndConsumeTokenAsync(string normalizedEmail, string[] purposes, string code, string errorCode, string errorMessage, CancellationToken ct)
    {
        var cleanCode = (code ?? string.Empty).Trim();
        var token = await db.AuthVerificationTokens
            .Where(t => t.Email == normalizedEmail && purposes.Contains(t.Purpose) && !t.IsUsed)
            .OrderByDescending(t => t.CreatedAt)
            .FirstOrDefaultAsync(ct);

        if (token is null || token.ExpiresAt < DateTime.UtcNow)
            throw new AppException(errorCode, errorMessage, 400);

        if (token.FailedAttempts >= token.MaxAttempts)
        {
            token.IsUsed = true;
            await db.SaveChangesAsync(ct);
            throw new AppException("AUTH_OTP_ATTEMPTS_EXCEEDED", "Bạn đã nhập sai quá số lần quy định (5 lần). Vui lòng yêu cầu mã mới.", 429);
        }

        var expectedHash = HashVerificationCode(normalizedEmail, token.Purpose, cleanCode);
        if (!string.Equals(token.CodeHash, expectedHash, StringComparison.Ordinal))
        {
            token.FailedAttempts++;
            if (token.FailedAttempts >= token.MaxAttempts)
            {
                token.IsUsed = true;
                await db.SaveChangesAsync(ct);
                throw new AppException("AUTH_OTP_ATTEMPTS_EXCEEDED", "Bạn đã nhập sai quá số lần quy định (5 lần). Vui lòng yêu cầu mã mới.", 429);
            }
            await db.SaveChangesAsync(ct);
            throw new AppException(errorCode, errorMessage, 400);
        }

        token.IsUsed = true;
        await db.SaveChangesAsync(ct);
    }

    public async Task SendRegisterOtpAsync(SendRegisterOtpRequest request, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        if (!IsValidEmailFormat(normalizedEmail))
            throw new AppException("AUTH_EMAIL_INVALID", "Địa chỉ email không hợp lệ.", 400);

        if (await db.Users.AnyAsync(u => u.Email == normalizedEmail, ct))
            throw new AppException("AUTH_EMAIL_EXISTS", "Email đã tồn tại / Email already registered", 409);

        if (!IsRealEmailDomain(normalizedEmail))
            throw new AppException("AUTH_EMAIL_FAKE", "Địa chỉ email không tồn tại hoặc không hợp lệ. Vui lòng sử dụng email thật!", 400);

        var otpCode = RandomNumberGenerator.GetInt32(100000, 1000000).ToString();
        var tokenEntity = await IssueVerificationTokenAsync(normalizedEmail, AuthTokenPurpose.RegisterOtp, otpCode, TimeSpan.FromMinutes(10), ct);

        var htmlBody = $"""
            <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #1a1a2e; color: #e0e0e0; border-radius: 12px; overflow: hidden;">
              <div style="background: #141824; border-bottom: 1px solid #2b3248; padding: 28px 24px; text-align: center;">
                <h1 style="color: #fff; margin: 0; font-size: 26px;">GameVault</h1>
                <p style="color: #b5bfd6; margin: 8px 0 0;">Xác thực địa chỉ Email đăng ký / Registration Verification</p>
              </div>
              <div style="padding: 32px 24px;">
                <p>Mã OTP xác thực đăng ký tài khoản GameVault của bạn là:</p>
                <div style="background: #121521; border: 1px solid #3f4868; padding: 18px; border-radius: 8px; text-align: center; margin: 20px 0;">
                  <span style="font-size: 30px; font-weight: bold; letter-spacing: 8px; color: #ffffff;">{otpCode}</span>
                </div>
                <p style="color: #aaa; font-size: 13px;">Mã có hiệu lực trong vòng 10 phút (tối đa 5 lần nhập sai). Không chia sẻ mã này cho bất kỳ ai.</p>
              </div>
            </div>
            """;

        var (sent, sendError) = await email.TrySendAsync(normalizedEmail, "Mã xác thực đăng ký GameVault / Registration OTP", htmlBody, ct);
        if (!sent)
        {
            tokenEntity.IsUsed = true;
            await db.SaveChangesAsync(ct);
            var isSandboxError = !string.IsNullOrEmpty(sendError) && sendError.Contains("testing emails to your own email", StringComparison.OrdinalIgnoreCase);
            var msg = isSandboxError
                ? "Hệ thống gửi email Resend đang ở chế độ thử nghiệm (onboarding@resend.dev), chỉ gửi được tới email chủ tài khoản Resend. Vui lòng dùng email đã đăng ký Resend hoặc xác minh tên miền trên Resend."
                : "Không thể gửi mã xác thực tới địa chỉ Email này. Vui lòng kiểm tra lại hoặc thử lại sau.";
            throw new AppException("EMAIL_SEND_FAILED", msg, 400);
        }
    }

    public async Task<AuthResponse> RegisterAsync(RegisterRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.Password) || request.Password.Length < 6)
            throw new AppException("AUTH_WEAK_PASSWORD", "Mật khẩu phải có tối thiểu 6 ký tự. / Password must be at least 6 characters.", 400);

        if (string.IsNullOrWhiteSpace(request.FullName))
            throw new AppException("AUTH_NAME_REQUIRED", "Họ tên không được để trống.", 400);

        var normalizedEmail = NormalizeEmail(request.Email);
        if (!IsValidEmailFormat(normalizedEmail))
            throw new AppException("AUTH_EMAIL_INVALID", "Địa chỉ email không hợp lệ.", 400);

        if (await db.Users.AnyAsync(u => u.Email == normalizedEmail, ct))
            throw new AppException("AUTH_EMAIL_EXISTS", "Email đã tồn tại / Email already registered", 409);

        if (!IsRealEmailDomain(normalizedEmail))
            throw new AppException("AUTH_EMAIL_FAKE", "Địa chỉ email không tồn tại hoặc không hợp lệ. Vui lòng sử dụng email thật! / Invalid or non-existent email domain. Please use a real email!", 400);

        await VerifyAndConsumeTokenAsync(
            normalizedEmail,
            [AuthTokenPurpose.RegisterOtp],
            request.OtpCode ?? string.Empty,
            "AUTH_INVALID_OTP",
            "Mã xác thực OTP không đúng hoặc đã hết hạn. Vui lòng kiểm tra email và thử lại.",
            ct);

        var customerRole = await db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.Customer, ct)
            ?? throw new AppException("AUTH_ROLE_MISSING", "Customer role not found", 500);

        var user = new User
        {
            Email = normalizedEmail,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password),
            FullName = request.FullName.Trim(),
            IsEmailVerified = true,
            TokenVersion = 1
        };
        user.UserRoles.Add(new UserRole { Role = customerRole, User = user });
        db.Users.Add(user);
        await db.SaveChangesAsync(ct);

        _ = email.TrySendAsync(user.Email, "Chào mừng bạn đến với GameVault! / Welcome to GameVault!", $"""
            <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #1a1a2e; color: #e0e0e0; border-radius: 12px; overflow: hidden;">
              <div style="background: #141824; border-bottom: 1px solid #2b3248; padding: 32px 24px; text-align: center;">
                <h1 style="color: #fff; margin: 0; font-size: 28px;">GameVault</h1>
                <p style="color: #b5bfd6; margin: 8px 0 0;">Nền tảng game hàng đầu</p>
              </div>
              <div style="padding: 32px 24px;">
                <h2 style="color: #ffffff; margin: 0 0 16px;">Xin chào {user.FullName}!</h2>
                <p>Chào mừng bạn đã đăng ký tài khoản GameVault thành công!</p>
                <p>Bạn có thể bắt đầu khám phá kho game phong phú, chơi thử các bản demo WebGL ngay trên trình duyệt và mua game yêu thích.</p>
                <hr style="border: none; border-top: 1px solid #333; margin: 24px 0;" />
                <p style="color: #888; font-size: 13px;">Welcome to GameVault, {user.FullName}! Start exploring our game catalog, play WebGL demos in your browser, and purchase your favorite titles.</p>
              </div>
            </div>
            """, ct);

        return await BuildAuthResponse(user, ct);
    }

    public async Task<AuthResponse> LoginAsync(LoginRequest request, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct)
            ?? throw new AppException("AUTH_INVALID", "Invalid email or password", 401);

        bool passwordValid = false;
        if (!string.IsNullOrWhiteSpace(user.PasswordHash))
        {
            try
            {
                passwordValid = BCrypt.Net.BCrypt.Verify(request.Password, user.PasswordHash);
            }
            catch (BCrypt.Net.SaltParseException)
            {
                passwordValid = false;
            }
        }

        if (!passwordValid)
            throw new AppException("AUTH_INVALID", "Invalid email or password", 401);

        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

        if (!user.IsEmailVerified)
            throw new AppException("AUTH_EMAIL_NOT_VERIFIED", "Tài khoản chưa xác thực email. Vui lòng kiểm tra email hoặc gửi lại mã xác thực.", 403);

        return await BuildAuthResponse(user, ct);
    }

    public async Task<AuthResponse> RefreshAsync(RefreshTokenRequest request, CancellationToken ct = default)
    {
        var hash = Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(request.RefreshToken ?? string.Empty)));
        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.RefreshTokenHash == hash && u.RefreshTokenExpiresAt > DateTime.UtcNow, ct)
            ?? throw new AppException("AUTH_INVALID_REFRESH", "Invalid refresh token", 401);

        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

        if (!user.IsEmailVerified)
            throw new AppException("AUTH_EMAIL_NOT_VERIFIED", "Tài khoản chưa xác thực email.", 403);

        return await BuildAuthResponse(user, ct);
    }

    public async Task LogoutAsync(Guid userId, CancellationToken ct = default)
    {
        var user = await db.Users.FindAsync([userId], ct);
        if (user is null) return;
        user.RefreshTokenHash = null;
        user.RefreshTokenExpiresAt = null;
        user.TokenVersion++;
        user.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        cache.Remove($"auth:user:{user.Id}");
    }

    public async Task ForgotPasswordAsync(ForgotPasswordRequest request, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);
        if (user is null || !user.IsActive) return;

        var resetToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32))[..8];
        var tokenEntity = await IssueVerificationTokenAsync(user.Email, AuthTokenPurpose.PasswordReset, resetToken, TimeSpan.FromMinutes(15), ct);

        var (sent, _) = await email.TrySendAsync(user.Email, "Đặt lại mật khẩu GameVault / Reset Your GameVault Password", $"""
            <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #1a1a2e; color: #e0e0e0; border-radius: 12px; overflow: hidden;">
              <div style="background: #141824; border-bottom: 1px solid #2b3248; padding: 32px 24px; text-align: center;">
                <h1 style="color: #fff; margin: 0; font-size: 28px;">GameVault</h1>
                <p style="color: #b5bfd6; margin: 8px 0 0;">Đặt lại mật khẩu</p>
              </div>
              <div style="padding: 32px 24px;">
                <h2 style="color: #ffffff; margin: 0 0 16px;">Xin chào {user.FullName},</h2>
                <p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn.</p>
                <p>Nếu bạn không yêu cầu điều này, vui lòng bỏ qua email này.</p>
                <p style="margin: 24px 0; text-align: center;">
                  <span style="display: inline-block; background: #121521; border: 1px solid #3f4868; color: #fff; padding: 14px 32px; border-radius: 8px; font-size: 16px; font-weight: bold; letter-spacing: 2px;">{resetToken}</span>
                </p>
                <p style="color: #888; font-size: 13px; text-align: center;">Mã xác nhận có hiệu lực trong 15 phút (tối đa 5 lần nhập sai).</p>
                <hr style="border: none; border-top: 1px solid #333; margin: 24px 0;" />
                <p style="color: #888; font-size: 13px;">We received a request to reset your password. If you didn't make this request, please ignore this email.</p>
              </div>
            </div>
            """, ct);

        if (!sent)
        {
            tokenEntity.IsUsed = true;
            await db.SaveChangesAsync(ct);
        }
    }

    public async Task ResetPasswordAsync(ResetPasswordRequest request, CancellationToken ct = default)
    {
        var parts = (request.Token ?? string.Empty).Split('|');
        if (parts.Length != 2) throw new AppException("AUTH_INVALID_TOKEN", "Invalid token format", 400);
        var normalizedEmail = NormalizeEmail(parts[0]);
        var code = parts[1].Trim();

        if (string.IsNullOrWhiteSpace(request.NewPassword) || request.NewPassword.Length < 6)
            throw new AppException("AUTH_WEAK_PASSWORD", "Mật khẩu mới phải có tối thiểu 6 ký tự. / New password must be at least 6 characters.", 400);

        await VerifyAndConsumeTokenAsync(
            normalizedEmail,
            [AuthTokenPurpose.PasswordReset],
            code,
            "AUTH_INVALID_TOKEN",
            "Mã đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.",
            ct);

        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);
        if (user is null) throw new AppException("AUTH_INVALID_TOKEN", "User not found", 400);

        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
        user.RefreshTokenHash = null;
        user.RefreshTokenExpiresAt = null;
        user.TokenVersion++;
        user.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        cache.Remove($"auth:user:{user.Id}");
    }

    public async Task<bool> VerifyResetCodeAsync(string emailAddress, string code, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(emailAddress);
        var cleanCode = (code ?? string.Empty).Trim();

        var token = await db.AuthVerificationTokens
            .Where(t => t.Email == normalizedEmail && t.Purpose == AuthTokenPurpose.PasswordReset && !t.IsUsed)
            .OrderByDescending(t => t.CreatedAt)
            .FirstOrDefaultAsync(ct);

        if (token is null || token.ExpiresAt < DateTime.UtcNow || token.FailedAttempts >= token.MaxAttempts)
            return false;

        var expectedHash = HashVerificationCode(normalizedEmail, AuthTokenPurpose.PasswordReset, cleanCode);
        if (string.Equals(token.CodeHash, expectedHash, StringComparison.Ordinal))
            return true;

        token.FailedAttempts++;
        if (token.FailedAttempts >= token.MaxAttempts) token.IsUsed = true;
        await db.SaveChangesAsync(ct);
        return false;
    }

    public async Task<AuthResponse> LoginWithGoogleAsync(GoogleLoginRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.IdToken))
            throw new AppException("AUTH_GOOGLE_INVALID", "Google ID token is required", 400);

        GoogleJsonWebSignature.Payload payload;
        try
        {
            var validationSettings = new GoogleJsonWebSignature.ValidationSettings
            {
                IssuedAtClockTolerance = TimeSpan.FromMinutes(5),
                ExpirationTimeClockTolerance = TimeSpan.FromMinutes(5)
            };
            var clientId = config["Authentication:Google:ClientId"];
            if (!string.IsNullOrWhiteSpace(clientId) &&
                !clientId.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase) &&
                !clientId.StartsWith("YOUR ", StringComparison.OrdinalIgnoreCase))
            {
                validationSettings.Audience = [clientId];
            }

            payload = await GoogleJsonWebSignature.ValidateAsync(request.IdToken, validationSettings);
        }
        catch (Exception ex)
        {
            throw new AppException("AUTH_GOOGLE_INVALID", $"Invalid Google ID token: {ex.Message}", 401);
        }

        if (string.IsNullOrEmpty(payload.Email) || !payload.EmailVerified)
            throw new AppException("AUTH_GOOGLE_UNVERIFIED", "Tài khoản Google chưa xác thực email hợp lệ.", 401);

        var emailAddress = NormalizeEmail(payload.Email);
        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Email == emailAddress, ct);

        if (user == null)
        {
            var customerRole = await db.Roles.FirstOrDefaultAsync(r => r.Name == RoleNames.Customer, ct)
                ?? throw new AppException("AUTH_ROLE_MISSING", "Customer role not found", 500);

            user = new User
            {
                Email = emailAddress,
                FullName = payload.Name ?? emailAddress.Split('@')[0],
                AvatarUrl = payload.Picture,
                IsEmailVerified = true,
                PasswordHash = string.Empty,
                IsActive = true,
                TokenVersion = 1
            };
            user.UserRoles.Add(new UserRole { Role = customerRole, User = user });
            db.Users.Add(user);
            await db.SaveChangesAsync(ct);

            _ = email.TrySendAsync(user.Email, "Chào mừng bạn đến với GameVault! / Welcome to GameVault!", $"""
                <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #1a1a2e; color: #e0e0e0; border-radius: 12px; overflow: hidden;">
                  <div style="background: #141824; border-bottom: 1px solid #2b3248; padding: 32px 24px; text-align: center;">
                    <h1 style="color: #fff; margin: 0; font-size: 28px;">GameVault</h1>
                    <p style="color: #b5bfd6; margin: 8px 0 0;">Nền tảng game hàng đầu</p>
                  </div>
                  <div style="padding: 32px 24px;">
                    <h2 style="color: #ffffff; margin: 0 0 16px;">Xin chào {user.FullName}!</h2>
                    <p>Chào mừng bạn đã đăng ký tài khoản GameVault thành công bằng liên kết Google!</p>
                    <p>Bạn có thể bắt đầu khám phá kho game phong phú, chơi thử các bản demo WebGL ngay trên trình duyệt và mua game yêu thích.</p>
                  </div>
                </div>
                """, ct);
        }
        else
        {
            if (!user.IsActive)
                throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

            bool updated = false;
            if (string.IsNullOrEmpty(user.AvatarUrl) && !string.IsNullOrEmpty(payload.Picture))
            {
                user.AvatarUrl = payload.Picture;
                updated = true;
            }
            if (!user.IsEmailVerified)
            {
                user.IsEmailVerified = true;
                updated = true;
            }
            if (updated)
            {
                user.UpdatedAt = DateTime.UtcNow;
                await db.SaveChangesAsync(ct);
            }
        }

        return await BuildAuthResponse(user, ct);
    }

    private async Task<AuthResponse> BuildAuthResponse(User user, CancellationToken ct)
    {
        var roles = user.UserRoles.Select(ur => ur.Role.Name).ToList();
        var dto = new UserDto(user.Id, user.Email, user.FullName, user.AvatarUrl, roles);
        var refresh = jwt.GenerateRefreshToken();
        var (hash, expires) = jwt.HashRefreshToken(refresh);
        user.RefreshTokenHash = hash;
        user.RefreshTokenExpiresAt = expires;
        user.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        var access = jwt.GenerateAccessToken(dto, user.TokenVersion);
        var accessExpiryMinutes = int.Parse(config["JWT:AccessTokenExpirationMinutes"] ?? "15");
        return new AuthResponse(access, refresh, DateTime.UtcNow.AddMinutes(accessExpiryMinutes), dto);
    }

    public async Task ResendVerificationEmailAsync(ResendVerificationRequest request, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);
        if (user is null)
            throw new AppException("AUTH_USER_NOT_FOUND", "Email not registered", 404);

        if (user.IsEmailVerified)
            throw new AppException("AUTH_ALREADY_VERIFIED", "Email của bạn đã được xác thực trước đó.", 400);

        var otpCode = RandomNumberGenerator.GetInt32(100000, 1000000).ToString();
        var tokenEntity = await IssueVerificationTokenAsync(user.Email, AuthTokenPurpose.EmailVerification, otpCode, TimeSpan.FromMinutes(10), ct);

        var htmlBody = $"""
            <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #1a1a2e; color: #e0e0e0; border-radius: 12px; overflow: hidden;">
              <div style="background: #141824; border-bottom: 1px solid #2b3248; padding: 28px 24px; text-align: center;">
                <h1 style="color: #fff; margin: 0; font-size: 26px;">GameVault</h1>
                <p style="color: #b5bfd6; margin: 8px 0 0;">Xác thực tài khoản / Email Verification</p>
              </div>
              <div style="padding: 32px 24px;">
                <p>Xin chào {user.FullName}, mã OTP xác thực email GameVault của bạn là:</p>
                <div style="background: #121521; border: 1px solid #3f4868; padding: 18px; border-radius: 8px; text-align: center; margin: 20px 0;">
                  <span style="font-size: 30px; font-weight: bold; letter-spacing: 8px; color: #ffffff;">{otpCode}</span>
                </div>
                <p style="color: #aaa; font-size: 13px;">Mã có hiệu lực trong vòng 10 phút (tối đa 5 lần nhập sai).</p>
              </div>
            </div>
            """;

        var (sent, sendError) = await email.TrySendAsync(user.Email, "Mã xác thực email GameVault / Email Verification OTP", htmlBody, ct);
        if (!sent)
        {
            tokenEntity.IsUsed = true;
            await db.SaveChangesAsync(ct);
            throw new AppException("EMAIL_SEND_FAILED", sendError ?? "Không thể gửi email xác thực.", 400);
        }
    }

    public async Task<AuthResponse> VerifyEmailAsync(VerifyEmailRequest request, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct)
            ?? throw new AppException("AUTH_USER_NOT_FOUND", "Email not registered", 404);

        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

        await VerifyAndConsumeTokenAsync(
            normalizedEmail,
            [AuthTokenPurpose.EmailVerification, AuthTokenPurpose.RegisterOtp],
            request.OtpCode,
            "AUTH_INVALID_OTP",
            "Mã xác thực OTP không đúng hoặc đã hết hạn.",
            ct);

        user.IsEmailVerified = true;
        user.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);

        return await BuildAuthResponse(user, ct);
    }
}
