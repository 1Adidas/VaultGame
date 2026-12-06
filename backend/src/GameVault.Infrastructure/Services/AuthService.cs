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

public partial class AuthService(AppDbContext db, IJwtTokenService jwt, IEmailService email, IConfiguration config, ICacheService cache, ICurrentUserContext? currentUser = null) : IAuthService
{
    private const int MaxVerificationAttempts = 5;
    private const int MaxLoginFailedAttempts = 5;
    private static readonly TimeSpan LoginLockoutDuration = TimeSpan.FromMinutes(15);

    private sealed record LoginLockoutState(int Attempts, DateTime? LockedUntilUtc);

    [GeneratedRegex(@"^[^\s@]+@(gamevault\.com|[^\s@]+\.[^\s@]{2,})$", RegexOptions.IgnoreCase | RegexOptions.Compiled)]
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

            if (domain.Equals("gamevault.com", StringComparison.OrdinalIgnoreCase))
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

        var htmlBody = EmailTemplateBuilder.BuildSecurityCodeEmail(
            categoryLabel: "XÁC THỰC TÀI KHOẢN",
            fullName: string.Empty,
            introParagraph: "Chúng tôi nhận được yêu cầu tạo tài khoản GameVault mới bằng địa chỉ email này. Vui lòng nhập mã xác thực bên dưới để hoàn tất đăng ký.",
            codeLabel: "Mã xác thực đăng ký",
            code: otpCode,
            validityNote: "Mã có hiệu lực trong vòng 10 phút và tối đa 5 lần nhập sai. Tuyệt đối không chia sẻ mã này cho bất kỳ ai.");

        var (sent, sendError) = await email.TrySendAsync(normalizedEmail, "GameVault - Mã xác thực đăng ký tài khoản", htmlBody, ct);
        if (!sent)
        {
            tokenEntity.IsUsed = true;
            await db.SaveChangesAsync(ct);
            var msg = string.IsNullOrWhiteSpace(sendError)
                ? "Không thể gửi mã xác thực tới địa chỉ Email này. Vui lòng kiểm tra lại hoặc thử lại sau."
                : sendError;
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

        var welcomeBody = EmailTemplateBuilder.BuildWelcomeEmail(user.FullName, isGoogleAccount: false);
        _ = email.TrySendAsync(user.Email, "Chào mừng bạn đến với GameVault", welcomeBody, CancellationToken.None);

        return await BuildAuthResponse(user, ct);
    }

    public async Task<AuthResponse> LoginAsync(LoginRequest request, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var lockKey = $"auth:login-fail:{normalizedEmail}";
        var lockState = cache.Get<LoginLockoutState>(lockKey);
        if (lockState?.LockedUntilUtc is DateTime lockedUntil && lockedUntil > DateTime.UtcNow)
        {
            var waitMinutes = Math.Max(1, (int)Math.Ceiling((lockedUntil - DateTime.UtcNow).TotalMinutes));
            throw new AppException(
                "AUTH_LOGIN_LOCKED",
                $"Bạn đã nhập sai mật khẩu quá {MaxLoginFailedAttempts} lần. Vui lòng thử lại sau {waitMinutes} phút hoặc dùng chức năng Quên mật khẩu.",
                429);
        }

        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);

        bool passwordValid = false;
        if (user is not null && !string.IsNullOrWhiteSpace(user.PasswordHash))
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

        if (user is null || !passwordValid)
        {
            var nextAttempts = (lockState?.Attempts ?? 0) + 1;
            if (nextAttempts >= MaxLoginFailedAttempts)
            {
                cache.Set(lockKey, new LoginLockoutState(nextAttempts, DateTime.UtcNow.Add(LoginLockoutDuration)), LoginLockoutDuration);
                throw new AppException(
                    "AUTH_LOGIN_LOCKED",
                    $"Bạn đã nhập sai mật khẩu quá {MaxLoginFailedAttempts} lần. Tài khoản tạm khóa đăng nhập trong {(int)LoginLockoutDuration.TotalMinutes} phút.",
                    429);
            }

            cache.Set(lockKey, new LoginLockoutState(nextAttempts, null), LoginLockoutDuration);
            throw new AppException("AUTH_INVALID", "Invalid email or password", 401);
        }

        cache.Remove(lockKey);

        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

        if (!user.IsEmailVerified)
            throw new AppException("AUTH_EMAIL_NOT_VERIFIED", "Tài khoản chưa xác thực email. Vui lòng kiểm tra email hoặc gửi lại mã xác thực.", 403);

        if (string.Equals(currentUser?.ClientType, "Launcher", StringComparison.OrdinalIgnoreCase) &&
            user.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
        {
            throw new AppException("AUTH_ADMIN_LAUNCHER_FORBIDDEN", "Tài khoản Quản trị viên (Admin) không được phép sử dụng trên Launcher.", 403);
        }

        return await BuildAuthResponse(user, ct);
    }

    public async Task<AuthResponse> RefreshAsync(RefreshTokenRequest request, CancellationToken ct = default)
    {
        var hash = Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(request.RefreshToken ?? string.Empty)));
        var now = DateTime.UtcNow;

        var session = await db.UserSessions
            .Include(s => s.User).ThenInclude(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(s => s.RefreshTokenHash == hash, ct);

        if (session is not null)
        {
            if (!session.User.IsActive)
                throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);
            if (!session.User.IsEmailVerified)
                throw new AppException("AUTH_EMAIL_NOT_VERIFIED", "Tài khoản chưa xác thực email.", 403);
            if (session.IsRevoked || session.ExpiresAt <= now)
                throw new AppException("AUTH_INVALID_REFRESH", "Invalid or revoked refresh token", 401);

            return await RotateSessionResponse(session.User, session, ct);
        }

        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.RefreshTokenHash == hash && u.RefreshTokenExpiresAt > now, ct)
            ?? throw new AppException("AUTH_INVALID_REFRESH", "Invalid refresh token", 401);

        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

        if (!user.IsEmailVerified)
            throw new AppException("AUTH_EMAIL_NOT_VERIFIED", "Tài khoản chưa xác thực email.", 403);

        return await BuildAuthResponse(user, ct);
    }

    public async Task LogoutAsync(Guid userId, Guid? sessionId = null, CancellationToken ct = default)
    {
        var user = await db.Users.FindAsync([userId], ct);
        if (user is null) return;

        if (sessionId.HasValue)
        {
            var session = await db.UserSessions.FirstOrDefaultAsync(s => s.Id == sessionId.Value && s.UserId == userId, ct);
            if (session is not null)
            {
                session.IsRevoked = true;
                session.LastUsedAt = DateTime.UtcNow;
                if (string.Equals(user.RefreshTokenHash, session.RefreshTokenHash, StringComparison.Ordinal))
                {
                    user.RefreshTokenHash = null;
                    user.RefreshTokenExpiresAt = null;
                }
                await db.SaveChangesAsync(ct);
                cache.Set($"auth:session:{session.Id}", new AuthSessionCacheState(true, session.ExpiresAt), TimeSpan.FromMinutes(10));
                return;
            }
        }

        // Fallback for legacy tokens without sid: revoke all user sessions
        user.RefreshTokenHash = null;
        user.RefreshTokenExpiresAt = null;
        user.TokenVersion++;
        user.UpdatedAt = DateTime.UtcNow;
        var activeSessions = await db.UserSessions.Where(s => s.UserId == userId && !s.IsRevoked).ToListAsync(ct);
        foreach (var s in activeSessions)
        {
            s.IsRevoked = true;
            cache.Set($"auth:session:{s.Id}", new AuthSessionCacheState(true, s.ExpiresAt), TimeSpan.FromMinutes(10));
        }
        await db.SaveChangesAsync(ct);
        cache.Remove($"auth:user:{user.Id}");
    }

    public async Task<AuthResponse> CreateHandoffSessionAsync(Guid userId, string clientType = "Launcher", CancellationToken ct = default)
    {
        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("USER_NOT_FOUND", "User not found", 404);

        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

        if (!user.IsEmailVerified)
            throw new AppException("AUTH_EMAIL_NOT_VERIFIED", "Tài khoản chưa xác thực email.", 403);

        if (clientType.Equals("Launcher", StringComparison.OrdinalIgnoreCase) &&
            user.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
        {
            throw new AppException("AUTH_ADMIN_LAUNCHER_FORBIDDEN", "Tài khoản Quản trị viên (Admin) không được phép sử dụng trên Launcher.", 403);
        }

        return await BuildAuthResponse(user, ct, clientType);
    }

    public async Task<AuthResponse> ChangePasswordAsync(Guid userId, ChangePasswordRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.NewPassword) || request.NewPassword.Length < 6)
            throw new AppException("AUTH_WEAK_PASSWORD", "Mật khẩu mới phải có tối thiểu 6 ký tự. / New password must be at least 6 characters.", 400);

        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("USER_NOT_FOUND", "User not found", 404);

        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

        if (!string.IsNullOrWhiteSpace(user.PasswordHash))
        {
            if (string.IsNullOrWhiteSpace(request.CurrentPassword) || !BCrypt.Net.BCrypt.Verify(request.CurrentPassword, user.PasswordHash))
                throw new AppException("AUTH_INVALID_PASSWORD", "Mật khẩu hiện tại không chính xác. / Current password is incorrect.", 400);
        }

        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
        user.RefreshTokenHash = null;
        user.RefreshTokenExpiresAt = null;
        user.TokenVersion++;
        user.UpdatedAt = DateTime.UtcNow;

        var activeSessions = await db.UserSessions.Where(s => s.UserId == userId && !s.IsRevoked).ToListAsync(ct);
        foreach (var s in activeSessions)
        {
            s.IsRevoked = true;
            cache.Set($"auth:session:{s.Id}", new AuthSessionCacheState(true, s.ExpiresAt), TimeSpan.FromMinutes(10));
        }

        await db.SaveChangesAsync(ct);
        cache.Remove($"auth:user:{user.Id}");

        return await BuildAuthResponse(user, ct);
    }

    public async Task ForgotPasswordAsync(ForgotPasswordRequest request, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);
        if (user is null || !user.IsActive) return;

        var resetToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32))[..8];
        var tokenEntity = await IssueVerificationTokenAsync(user.Email, AuthTokenPurpose.PasswordReset, resetToken, TimeSpan.FromMinutes(15), ct);

        var resetBody = EmailTemplateBuilder.BuildSecurityCodeEmail(
            categoryLabel: "KHÔI PHỤC MẬT KHẨU",
            fullName: user.FullName,
            introParagraph: "Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản GameVault của bạn. Vui lòng nhập mã xác nhận bên dưới để thiết lập mật khẩu mới.",
            codeLabel: "Mã xác nhận đặt lại mật khẩu",
            code: resetToken,
            validityNote: "Mã có hiệu lực trong vòng 15 phút và tối đa 5 lần nhập sai.");

        var (sent, sendError) = await email.TrySendAsync(user.Email, "GameVault - Mã xác nhận đặt lại mật khẩu", resetBody, ct);

        if (!sent)
        {
            tokenEntity.IsUsed = true;
            await db.SaveChangesAsync(ct);
            throw new AppException("EMAIL_SEND_FAILED", sendError ?? "Không thể gửi mã xác nhận đặt lại mật khẩu lúc này.", 502);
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
        var activeSessions = await db.UserSessions.Where(s => s.UserId == user.Id && !s.IsRevoked).ToListAsync(ct);
        foreach (var s in activeSessions)
        {
            s.IsRevoked = true;
            cache.Set($"auth:session:{s.Id}", new AuthSessionCacheState(true, s.ExpiresAt), TimeSpan.FromMinutes(10));
        }
        await db.SaveChangesAsync(ct);
        cache.Remove($"auth:user:{user.Id}");
        cache.Remove($"auth:login-fail:{normalizedEmail}");
    }

    public async Task<bool> VerifyResetCodeAsync(string emailAddress, string code, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(emailAddress);
        var cleanCode = (code ?? string.Empty).Trim();

        var token = await db.AuthVerificationTokens
            .Where(t => t.Email == normalizedEmail && t.Purpose == AuthTokenPurpose.PasswordReset && !t.IsUsed)
            .OrderByDescending(t => t.CreatedAt)
            .FirstOrDefaultAsync(ct);

        if (token is null || token.ExpiresAt < DateTime.UtcNow)
            return false;

        if (token.FailedAttempts >= token.MaxAttempts)
        {
            token.IsUsed = true;
            await db.SaveChangesAsync(ct);
            throw new AppException("AUTH_OTP_ATTEMPTS_EXCEEDED", "Bạn đã nhập sai quá số lần quy định (5 lần). Vui lòng yêu cầu mã mới.", 429);
        }

        var expectedHash = HashVerificationCode(normalizedEmail, AuthTokenPurpose.PasswordReset, cleanCode);
        if (string.Equals(token.CodeHash, expectedHash, StringComparison.Ordinal))
            return true;

        token.FailedAttempts++;
        if (token.FailedAttempts >= token.MaxAttempts)
        {
            token.IsUsed = true;
            await db.SaveChangesAsync(ct);
            throw new AppException("AUTH_OTP_ATTEMPTS_EXCEEDED", "Bạn đã nhập sai quá số lần quy định (5 lần). Vui lòng yêu cầu mã mới.", 429);
        }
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

            var welcomeBody = EmailTemplateBuilder.BuildWelcomeEmail(user.FullName, isGoogleAccount: true);
            _ = email.TrySendAsync(user.Email, "Chào mừng bạn đến với GameVault", welcomeBody, CancellationToken.None);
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
                cache.Remove($"auth:user:{user.Id}");
            }
        }

        return await BuildAuthResponse(user, ct);
    }

    private async Task<AuthResponse> BuildAuthResponse(User user, CancellationToken ct, string? explicitClientType = null)
    {
        var roles = user.UserRoles.Select(ur => ur.Role.Name).ToList();
        var dto = new UserDto(user.Id, user.Email, user.FullName, user.AvatarUrl, roles);
        var refresh = jwt.GenerateRefreshToken();
        var (hash, expires) = jwt.HashRefreshToken(refresh);
        var clientType = !string.IsNullOrWhiteSpace(explicitClientType)
            ? explicitClientType
            : (currentUser?.ClientType ?? "Web");

        var session = new UserSession
        {
            UserId = user.Id,
            ClientType = clientType,
            RefreshTokenHash = hash,
            ExpiresAt = expires,
            CreatedAt = DateTime.UtcNow,
            LastUsedAt = DateTime.UtcNow
        };
        db.UserSessions.Add(session);

        // Prune very old/expired sessions for this user to keep table tidy
        var cutoff = DateTime.UtcNow.AddDays(-1);
        var expiredSessions = await db.UserSessions
            .Where(s => s.UserId == user.Id && (s.ExpiresAt < cutoff || s.IsRevoked))
            .OrderByDescending(s => s.CreatedAt)
            .Skip(5)
            .ToListAsync(ct);
        if (expiredSessions.Count > 0)
            db.UserSessions.RemoveRange(expiredSessions);

        user.RefreshTokenHash = hash;
        user.RefreshTokenExpiresAt = expires;
        user.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        cache.Set($"auth:session:{session.Id}", new AuthSessionCacheState(false, session.ExpiresAt), TimeSpan.FromMinutes(5));

        var access = jwt.GenerateAccessToken(dto, user.TokenVersion, session.Id);
        var accessExpiryMinutes = int.Parse(config["JWT:AccessTokenExpirationMinutes"] ?? "15");
        return new AuthResponse(access, refresh, DateTime.UtcNow.AddMinutes(accessExpiryMinutes), dto);
    }

    private async Task<AuthResponse> RotateSessionResponse(User user, UserSession session, CancellationToken ct)
    {
        var roles = user.UserRoles.Select(ur => ur.Role.Name).ToList();
        var dto = new UserDto(user.Id, user.Email, user.FullName, user.AvatarUrl, roles);
        var refresh = jwt.GenerateRefreshToken();
        var (hash, expires) = jwt.HashRefreshToken(refresh);

        session.RefreshTokenHash = hash;
        session.ExpiresAt = expires;
        session.LastUsedAt = DateTime.UtcNow;
        user.RefreshTokenHash = hash;
        user.RefreshTokenExpiresAt = expires;
        user.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        cache.Set($"auth:session:{session.Id}", new AuthSessionCacheState(false, session.ExpiresAt), TimeSpan.FromMinutes(5));

        var access = jwt.GenerateAccessToken(dto, user.TokenVersion, session.Id);
        var accessExpiryMinutes = int.Parse(config["JWT:AccessTokenExpirationMinutes"] ?? "15");
        return new AuthResponse(access, refresh, DateTime.UtcNow.AddMinutes(accessExpiryMinutes), dto);
    }

    public record AuthSessionCacheState(bool IsRevoked, DateTime ExpiresAt);

    public async Task ResendVerificationEmailAsync(ResendVerificationRequest request, CancellationToken ct = default)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);
        if (user is null)
            throw new AppException("AUTH_USER_NOT_FOUND", "Email not registered", 404);

        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa", 403);

        if (user.IsEmailVerified)
            throw new AppException("AUTH_ALREADY_VERIFIED", "Email của bạn đã được xác thực trước đó.", 400);

        if (!IsRealEmailDomain(user.Email))
            throw new AppException("AUTH_EMAIL_FAKE", "Địa chỉ email không tồn tại hoặc không hỗ trợ nhận thư.", 400);

        var otpCode = RandomNumberGenerator.GetInt32(100000, 1000000).ToString();
        var tokenEntity = await IssueVerificationTokenAsync(user.Email, AuthTokenPurpose.EmailVerification, otpCode, TimeSpan.FromMinutes(10), ct);

        var htmlBody = EmailTemplateBuilder.BuildSecurityCodeEmail(
            categoryLabel: "XÁC THỰC TÀI KHOẢN",
            fullName: user.FullName,
            introParagraph: "Vui lòng nhập mã xác thực bên dưới để kích hoạt địa chỉ email cho tài khoản GameVault của bạn.",
            codeLabel: "Mã xác thực email",
            code: otpCode,
            validityNote: "Mã có hiệu lực trong vòng 10 phút và tối đa 5 lần nhập sai.");

        var (sent, sendError) = await email.TrySendAsync(user.Email, "GameVault - Mã xác thực địa chỉ email", htmlBody, ct);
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
        cache.Remove($"auth:user:{user.Id}");

        return await BuildAuthResponse(user, ct);
    }
}
