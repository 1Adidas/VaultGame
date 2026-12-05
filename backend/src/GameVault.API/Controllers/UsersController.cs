using System.Security.Claims;
using System.Text.Json;
using System.IO;
using System.IO.Compression;
using GameVault.Application.Common;
using GameVault.Application.DTOs;
using GameVault.Application.Interfaces;
using GameVault.Infrastructure.Persistence;
using GameVault.Infrastructure.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;

namespace GameVault.API.Controllers;

[ApiController]
[Route("api/v1/users")]
[Authorize]
public class UsersController(AppDbContext db, IGoogleDriveService drive, IAuthService auth) : ControllerBase
{
    private Guid UserId => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    [HttpGet("profile")]
    public async Task<ActionResult<ApiResponse<UserProfileDto>>> GetProfile(CancellationToken ct)
    {
        var user = await db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Id == UserId, ct);

        if (user is null) return NotFound();

        var roles = user.UserRoles.Select(ur => ur.Role.Name).ToList();
        var profile = new UserProfileDto(user.Id, user.Email, user.FullName, user.AvatarUrl, user.DateOfBirth, user.CreatedAt, roles, user.IsLibraryPublic, user.IsPurchaseHistoryPublic, !string.IsNullOrWhiteSpace(user.PasswordHash));
        
        return Ok(ApiResponse<UserProfileDto>.Ok(profile));
    }

    [HttpPut("profile")]
    public async Task<ActionResult<ApiResponse<UserProfileDto>>> UpdateProfile(UpdateProfileRequest request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.FullName) || request.FullName.Trim().Length > 120)
            return BadRequest(ApiResponse<UserProfileDto>.Fail("INVALID_NAME", "Họ tên không hợp lệ."));

        if (request.DateOfBirth.HasValue && (request.DateOfBirth.Value > DateOnly.FromDateTime(DateTime.UtcNow) || request.DateOfBirth.Value < new DateOnly(1900, 1, 1)))
            return BadRequest(ApiResponse<UserProfileDto>.Fail("INVALID_DATE_OF_BIRTH", "Ngày sinh không hợp lệ (phải từ năm 1900 đến hiện tại)."));

        var user = await db.Users
            .Include(u => u.UserRoles)
            .ThenInclude(ur => ur.Role)
            .FirstOrDefaultAsync(u => u.Id == UserId, ct);

        if (user is null) return NotFound();

        user.FullName = request.FullName.Trim();
        user.DateOfBirth = request.DateOfBirth;
        if (request.AvatarUrl != null)
        {
            var trimmedAvatar = request.AvatarUrl.Trim();
            if (trimmedAvatar.Length == 0)
            {
                user.AvatarUrl = null;
            }
            else if (trimmedAvatar.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
                || trimmedAvatar.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                || trimmedAvatar.StartsWith("/uploads/", StringComparison.OrdinalIgnoreCase))
            {
                user.AvatarUrl = trimmedAvatar;
            }
            else
            {
                return BadRequest(ApiResponse<UserProfileDto>.Fail("INVALID_AVATAR_URL", "URL ảnh đại diện không hợp lệ."));
            }
        }
        user.IsLibraryPublic = request.IsLibraryPublic;
        user.IsPurchaseHistoryPublic = request.IsPurchaseHistoryPublic;

        await db.SaveChangesAsync(ct);

        var roles = user.UserRoles.Select(ur => ur.Role.Name).ToList();
        var profile = new UserProfileDto(user.Id, user.Email, user.FullName, user.AvatarUrl, user.DateOfBirth, user.CreatedAt, roles, user.IsLibraryPublic, user.IsPurchaseHistoryPublic, !string.IsNullOrWhiteSpace(user.PasswordHash));
        
        return Ok(ApiResponse<UserProfileDto>.Ok(profile));
    }

    [HttpPut("change-password")]
    public async Task<ActionResult<ApiResponse<AuthResponse>>> ChangePassword(ChangePasswordRequest request, CancellationToken ct)
        => Ok(ApiResponse<AuthResponse>.Ok(await auth.ChangePasswordAsync(UserId, request, ct)));

    [HttpPost("avatar")]
    [RequestSizeLimit(6 * 1024 * 1024)]
    public async Task<ActionResult<ApiResponse<object>>> UploadAvatar(IFormFile? file, CancellationToken ct)
    {
        if (file == null || file.Length == 0)
            return BadRequest(ApiResponse<object>.Fail("AVATAR_REQUIRED", "Vui lòng chọn file ảnh hợp lệ."));

        const long maxAvatarBytes = 5 * 1024 * 1024;
        if (file.Length > maxAvatarBytes)
            return BadRequest(ApiResponse<object>.Fail("AVATAR_TOO_LARGE", "Kích thước ảnh đại diện tối đa 5 MB."));

        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        var allowedExt = new HashSet<string> { ".jpg", ".jpeg", ".png", ".webp" };
        var allowedMime = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "image/jpeg", "image/jpg", "image/png", "image/webp" };
        if (!allowedExt.Contains(ext) || !allowedMime.Contains(file.ContentType ?? string.Empty))
            return BadRequest(ApiResponse<object>.Fail("AVATAR_INVALID_TYPE", "Chỉ hỗ trợ định dạng ảnh JPG, PNG hoặc WebP."));

        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms, ct);
        ms.Position = 0;
        var header = new byte[12];
        var read = await ms.ReadAsync(header.AsMemory(0, header.Length), ct);
        if (!IsValidImageMagicBytes(header, read, ext))
            return BadRequest(ApiResponse<object>.Fail("AVATAR_INVALID_CONTENT", "Nội dung file không đúng định dạng ảnh hợp lệ."));

        ms.Position = 0;
        var safeFileName = $"avatar{ext}";
        var (_, url) = await drive.UploadAsync(ms, safeFileName, file.ContentType!, $"avatars/{UserId}", ct);

        var user = await db.Users.FindAsync([UserId], ct);
        if (user is not null)
        {
            user.AvatarUrl = url;
            await db.SaveChangesAsync(ct);
        }
        return Ok(ApiResponse<object>.Ok(new { url }));
    }

    private static bool IsValidImageMagicBytes(byte[] h, int len, string ext)
    {
        if (ext is ".jpg" or ".jpeg")
            return len >= 3 && h[0] == 0xFF && h[1] == 0xD8 && h[2] == 0xFF;
        if (ext == ".png")
            return len >= 8 && h[0] == 0x89 && h[1] == 0x50 && h[2] == 0x4E && h[3] == 0x47 && h[4] == 0x0D && h[5] == 0x0A && h[6] == 0x1A && h[7] == 0x0A;
        if (ext == ".webp")
            return len >= 12 && h[0] == 'R' && h[1] == 'I' && h[2] == 'F' && h[3] == 'F' && h[8] == 'W' && h[9] == 'E' && h[10] == 'B' && h[11] == 'P';
        return false;
    }

    [HttpGet("profile/{id:guid}")]
    [AllowAnonymous]
    public async Task<ActionResult<ApiResponse<PublicUserProfileDto>>> GetPublicProfile(Guid id, CancellationToken ct)
    {
        var user = await db.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == id && u.IsActive, ct);

        if (user is null) return NotFound(ApiResponse<PublicUserProfileDto>.Fail("USER_NOT_FOUND", "User not found"));

        var profile = new PublicUserProfileDto(user.Id, user.FullName, user.AvatarUrl, user.CreatedAt, user.IsLibraryPublic, user.IsPurchaseHistoryPublic);
        return Ok(ApiResponse<PublicUserProfileDto>.Ok(profile));
    }
}
