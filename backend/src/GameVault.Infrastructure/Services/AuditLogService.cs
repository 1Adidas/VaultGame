using GameVault.Application.Interfaces;
using GameVault.Domain.Entities;
using GameVault.Infrastructure.Persistence;

namespace GameVault.Infrastructure.Services;

public class AuditLogService : IAuditLogService
{
    private readonly AppDbContext _db;
    private readonly ICurrentUserContext _currentUser;

    public AuditLogService(AppDbContext db, ICurrentUserContext currentUser)
    {
        _db = db;
        _currentUser = currentUser;
    }

    public async Task LogAsync(
        Guid? adminUserId,
        string adminEmail,
        string action,
        string targetEntityType,
        string? targetEntityId = null,
        string? details = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        adminUserId ??= _currentUser.UserId;
        if (string.IsNullOrWhiteSpace(adminEmail))
        {
            adminEmail = _currentUser.Email ?? "system";
        }
        ipAddress ??= _currentUser.IpAddress;

        _db.AdminAuditLogs.Add(new AdminAuditLog
        {
            AdminUserId = adminUserId,
            AdminEmail = adminEmail,
            Action = action,
            TargetEntityType = targetEntityType,
            TargetEntityId = targetEntityId,
            Details = details,
            IpAddress = ipAddress,
            CreatedAt = DateTime.UtcNow
        });

        await _db.SaveChangesAsync(ct);
    }
}
