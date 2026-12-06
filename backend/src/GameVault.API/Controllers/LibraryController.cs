using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using GameVault.Application.Common;
using GameVault.Application.DTOs;
using GameVault.Application.Interfaces;
using GameVault.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace GameVault.API.Controllers;

[ApiController]
[Authorize]
[Route("api/v1/library")]
public class LibraryController(ILibraryService library, AppDbContext db, IConfiguration config) : ControllerBase
{
    private Guid? CurrentUserId
    {
        get
        {
            var idClaim = User.FindFirstValue(ClaimTypes.NameIdentifier);
            return Guid.TryParse(idClaim, out var parsed) ? parsed : null;
        }
    }

    private Guid UserId => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    [HttpGet]
    [AllowAnonymous]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<LibraryGameDto>>>> Get(
        [FromQuery] Guid? userId,
        [FromQuery] bool includeHidden = false,
        CancellationToken ct = default)
    {
        var targetUserId = userId ?? CurrentUserId;
        if (targetUserId == null)
            return Unauthorized(ApiResponse<IReadOnlyList<LibraryGameDto>>.Fail("UNAUTHORIZED", "Not logged in"));

        var isOwn = targetUserId.Value == CurrentUserId;

        if (!isOwn)
        {
            var targetUser = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == targetUserId.Value, ct);
            if (targetUser == null)
                return NotFound(ApiResponse<IReadOnlyList<LibraryGameDto>>.Fail("USER_NOT_FOUND", "User not found"));

            if (!targetUser.IsLibraryPublic)
                return Ok(ApiResponse<IReadOnlyList<LibraryGameDto>>.Ok(new List<LibraryGameDto>()));
        }

        return Ok(ApiResponse<IReadOnlyList<LibraryGameDto>>.Ok(
            await library.GetLibraryAsync(targetUserId.Value, includeHidden: isOwn && includeHidden, isPublicView: !isOwn, ct)));
    }

    [HttpGet("{gameId:guid}/download")]
    public async Task<ActionResult<ApiResponse<DownloadLinkDto>>> Download(Guid gameId, CancellationToken ct)
        => Ok(ApiResponse<DownloadLinkDto>.Ok(await library.GetDownloadLinkAsync(UserId, gameId, ct)));

    [HttpGet("{gameId:guid}/installer/stream")]
    [EnableRateLimiting("installer-download")]
    public async Task<IActionResult> InstallerStream(
        Guid gameId,
        [FromQuery] Guid requestId,
        [FromQuery] long expires,
        [FromQuery] string sig,
        CancellationToken ct)
    {
        if (requestId == Guid.Empty || string.IsNullOrWhiteSpace(sig))
            return BadRequest(ApiResponse<object>.Fail("INVALID_DOWNLOAD_REQUEST", "Thiếu thông tin xác thực tải xuống."));

        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() > expires)
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail("DOWNLOAD_LINK_EXPIRED", "Liên kết tải xuống đã hết hạn. Vui lòng thử tải lại."));

        if (!VerifyDownloadSignature(requestId, UserId, gameId, expires, sig))
            return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail("INVALID_DOWNLOAD_SIGNATURE", "Chữ ký tải xuống không hợp lệ."));

        var (stream, fileName, contentType, fileSize) = await library.OpenInstallerStreamAsync(UserId, gameId, requestId, ct);
        if (fileSize > 0)
        {
            Response.ContentLength = fileSize;
        }
        return File(stream, contentType, fileName);
    }

    [HttpPost("{gameId:guid}/downloads/{requestId:guid}/status")]
    public async Task<ActionResult<ApiResponse<object>>> UpdateDownloadStatus(
        Guid gameId,
        Guid requestId,
        [FromBody] DownloadStatusUpdateRequest request,
        CancellationToken ct)
    {
        await library.UpdateDownloadStatusAsync(UserId, gameId, requestId, request.Status, ct);
        return Ok(ApiResponse<object>.Ok(new { success = true }));
    }

    [HttpPost("{gameId:guid}/launch-authorize")]
    public async Task<ActionResult<ApiResponse<LaunchAuthorizeDto>>> LaunchAuthorize(Guid gameId, CancellationToken ct)
        => Ok(ApiResponse<LaunchAuthorizeDto>.Ok(await library.AuthorizeLaunchAsync(UserId, gameId, ct)));

    [HttpPost("{gameId:guid}/playtime")]
    public async Task<ActionResult<ApiResponse<object>>> RecordPlayTime(Guid gameId, [FromBody] RecordPlayTimeRequest request, CancellationToken ct)
    {
        var playTimeMinutes = await library.RecordPlayTimeAsync(UserId, gameId, request.Seconds, ct);
        return Ok(ApiResponse<object>.Ok(new { playTimeMinutes }));
    }

    [HttpPost("{gameId:guid}/hide")]
    public async Task<ActionResult<ApiResponse<object>>> Hide(Guid gameId, CancellationToken ct)
    {
        await library.HideGameAsync(UserId, gameId, ct);
        return Ok(ApiResponse<object>.Ok(new { hidden = true }));
    }

    [HttpPost("{gameId:guid}/restore")]
    public async Task<ActionResult<ApiResponse<object>>> Restore(Guid gameId, CancellationToken ct)
    {
        await library.RestoreGameAsync(UserId, gameId, ct);
        return Ok(ApiResponse<object>.Ok(new { hidden = false }));
    }

    [HttpDelete("{gameId:guid}")]
    public async Task<ActionResult<ApiResponse<object>>> Remove(Guid gameId, CancellationToken ct)
    {
        await library.RemoveFromLibraryAsync(UserId, gameId, ct);
        return Ok(ApiResponse<object>.Ok(new { }));
    }

    private bool VerifyDownloadSignature(Guid requestId, Guid userId, Guid gameId, long expires, string providedSig)
    {
        var secret = Encoding.UTF8.GetBytes(config["JWT:Secret"] ?? "gamevault-download-secret");
        var payload = Encoding.UTF8.GetBytes($"{requestId}|{userId}|{gameId}|{expires}");
        using var hmac = new HMACSHA256(secret);
        var expected = Convert.ToHexString(hmac.ComputeHash(payload)).ToLowerInvariant();
        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        var providedBytes = Encoding.UTF8.GetBytes(providedSig.Trim().ToLowerInvariant());
        return expectedBytes.Length == providedBytes.Length &&
               CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes);
    }
}
