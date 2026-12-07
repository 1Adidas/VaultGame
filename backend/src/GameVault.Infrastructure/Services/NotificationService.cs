using GameVault.Application.DTOs;
using GameVault.Application.Interfaces;
using GameVault.Domain.Entities;
using GameVault.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace GameVault.Infrastructure.Services;

public class NotificationService(AppDbContext db) : INotificationService
{
    public async Task<IReadOnlyList<NotificationDto>> GetAsync(Guid userId, CancellationToken ct = default)
        => await db.Notifications.AsNoTracking().Where(n => n.UserId == userId).OrderByDescending(n => n.CreatedAt).Take(50)
            .Select(n => new NotificationDto(n.Id, n.Type, n.Title, n.Message, n.IsRead, n.CreatedAt, n.RelatedEntityType, n.RelatedEntityId, n.Metadata)).ToListAsync(ct);

    public async Task MarkReadAsync(Guid userId, Guid notificationId, CancellationToken ct = default)
    {
        var n = await db.Notifications.FirstOrDefaultAsync(x => x.Id == notificationId && x.UserId == userId, ct);
        if (n is null) return;
        n.IsRead = true;
        n.ReadAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
    }

    public async Task CreateAsync(Guid userId, string type, string title, string message, Guid? relatedId = null, string? relatedType = null, string? metadata = null, CancellationToken ct = default)
    {
        db.Notifications.Add(new Notification
        {
            UserId = userId,
            Type = type,
            Title = title,
            Message = message,
            RelatedEntityId = relatedId,
            RelatedEntityType = relatedType ?? (relatedId.HasValue ? "Order" : null),
            Metadata = metadata
        });
        await db.SaveChangesAsync(ct);
    }

    public async Task ClearAllAsync(Guid userId, CancellationToken ct = default)
    {
        var userNotifications = await db.Notifications.Where(n => n.UserId == userId).ToListAsync(ct);
        db.Notifications.RemoveRange(userNotifications);
        await db.SaveChangesAsync(ct);
    }
}
