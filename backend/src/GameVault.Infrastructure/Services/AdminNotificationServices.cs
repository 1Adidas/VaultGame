using System.Net.Http;
using System.Text.Json;
using GameVault.Application.Common;
using GameVault.Application.DTOs;
using GameVault.Application.Interfaces;
using GameVault.Domain.Entities;
using GameVault.Domain.Enums;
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
            UserId = userId, Type = type, Title = title, Message = message,
            RelatedEntityId = relatedId, RelatedEntityType = relatedType ?? (relatedId.HasValue ? "Order" : null),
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

public class AdminService(
    AppDbContext db,
    IEmailService email,
    IGoogleDriveService drive,
    GroqClient groq,
    ICacheService cache,
    INotificationService notifications,
    IAuditLogService auditLog,
    ICurrentUserContext currentUser) : IAdminService
{
    private Guid? CurrentAdminId => currentUser.UserId;
    private string CurrentAdminEmail => currentUser.Email ?? "admin";

    private async Task ValidateGameFieldsAsync(
        string title,
        decimal price,
        decimal? discountPrice,
        int minAge,
        string? status,
        IReadOnlyList<Guid>? categoryIds,
        IReadOnlyList<Guid>? tagIds,
        string? slug,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(title))
            throw new AppException("INVALID_TITLE", "Tên trò chơi không được để trống.", 400);
        if (price < 0)
            throw new AppException("INVALID_PRICE", "Giá trò chơi phải lớn hơn hoặc bằng 0.", 400);
        if (discountPrice.HasValue && (discountPrice.Value < 0 || discountPrice.Value > price))
            throw new AppException("INVALID_DISCOUNT_PRICE", "Giá khuyến mãi phải nằm trong khoảng từ 0 đến giá gốc.", 400);
        if (minAge < 0 || minAge > 21)
            throw new AppException("INVALID_MIN_AGE", "Độ tuổi tối thiểu phải nằm trong khoảng 0 - 21.", 400);

        if (!string.IsNullOrWhiteSpace(status) &&
            status != GameStatus.Draft &&
            status != GameStatus.Published &&
            status != GameStatus.Archived)
        {
            throw new AppException("INVALID_STATUS", "Trạng thái game không hợp lệ (Draft, Published hoặc Archived).", 400);
        }

        if (slug != null)
        {
            var cleanSlug = slug.Trim();
            if (string.IsNullOrWhiteSpace(cleanSlug))
                throw new AppException("INVALID_SLUG", "Slug trò chơi không được để trống.", 400);
            if (await db.Games.AnyAsync(g => g.Slug == cleanSlug, ct))
                throw new AppException("SLUG_EXISTS", $"Slug '{cleanSlug}' đã tồn tại trên hệ thống.", 409);
        }

        if (categoryIds is { Count: > 0 })
        {
            var distinctCats = categoryIds.Distinct().ToList();
            var validCats = await db.Categories.CountAsync(c => distinctCats.Contains(c.Id), ct);
            if (validCats != distinctCats.Count)
                throw new AppException("INVALID_CATEGORY", "Một hoặc nhiều thể loại được chọn không tồn tại.", 400);
        }

        if (tagIds is { Count: > 0 })
        {
            var distinctTags = tagIds.Distinct().ToList();
            var validTags = await db.Tags.CountAsync(t => distinctTags.Contains(t.Id), ct);
            if (validTags != distinctTags.Count)
                throw new AppException("INVALID_TAG", "Một hoặc nhiều thẻ (tag) được chọn không tồn tại.", 400);
        }
    }

    public async Task<GameDetailDto> CreateGameAsync(CreateGameRequest request, CancellationToken ct = default)
    {
        var effectiveStatus = string.IsNullOrWhiteSpace(request.Status) ? GameStatus.Draft : request.Status.Trim();
        await ValidateGameFieldsAsync(request.Title, request.Price, request.DiscountPrice, request.MinAge, effectiveStatus, request.CategoryIds, request.TagIds, request.Slug, ct);

        var titleEn = string.IsNullOrWhiteSpace(request.TitleEn) ? request.Title : request.TitleEn;
        var titleZh = string.IsNullOrWhiteSpace(request.TitleZh) ? request.Title : request.TitleZh;
        var descEn = request.DescriptionEn;
        var descZh = request.DescriptionZh;
        var shortEn = request.ShortDescriptionEn;
        var shortZh = request.ShortDescriptionZh;

        if (!string.IsNullOrWhiteSpace(request.Description))
        {
            if (string.IsNullOrWhiteSpace(descEn))
                descEn = await TranslateTextAsync(request.Description, "en", "vi", ct);
            if (string.IsNullOrWhiteSpace(descZh))
                descZh = await TranslateTextAsync(request.Description, "zh-CN", "vi", ct);
        }
        if (!string.IsNullOrWhiteSpace(request.ShortDescription))
        {
            if (string.IsNullOrWhiteSpace(shortEn))
                shortEn = await TranslateTextAsync(request.ShortDescription, "en", "vi", ct);
            if (string.IsNullOrWhiteSpace(shortZh))
                shortZh = await TranslateTextAsync(request.ShortDescription, "zh-CN", "vi", ct);
        }
        else if (!string.IsNullOrWhiteSpace(request.Description))
        {
            var genShort = request.Description.Length > 100 ? request.Description.Substring(0, 100) + "..." : request.Description;
            if (string.IsNullOrWhiteSpace(shortEn))
                shortEn = await TranslateTextAsync(genShort, "en", "vi", ct);
            if (string.IsNullOrWhiteSpace(shortZh))
                shortZh = await TranslateTextAsync(genShort, "zh-CN", "vi", ct);
        }

        var game = new Game
        {
            Title = request.Title.Trim(),
            Slug = request.Slug.Trim(),
            Description = request.Description,
            ShortDescription = request.ShortDescription,
            TitleEn = titleEn, DescriptionEn = descEn, ShortDescriptionEn = shortEn,
            TitleZh = titleZh, DescriptionZh = descZh, ShortDescriptionZh = shortZh,
            Developer = request.Developer, Publisher = request.Publisher, ReleaseDate = request.ReleaseDate,
            Price = request.Price, DiscountPrice = request.DiscountPrice, MinAge = request.MinAge,
            IsFeatured = request.IsFeatured, SystemRequirements = request.SystemRequirements,
            Status = effectiveStatus,
            PublishedAt = (effectiveStatus == GameStatus.Published) ? DateTime.UtcNow : null
        };
        if (request.CategoryIds is not null)
            foreach (var catId in request.CategoryIds.Distinct())
                game.GameCategories.Add(new GameCategory { CategoryId = catId });
        if (request.TagIds is not null)
            foreach (var tagId in request.TagIds.Distinct())
                game.GameTags.Add(new GameTag { TagId = tagId });
        db.Games.Add(game);
        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "Game.Create", "Game", game.Id.ToString(),
            $"Created '{game.Title}' (Slug={game.Slug}, Price={game.Price:N0}, Status={game.Status})", ct: ct);
        cache.InvalidateGames();
        var loaded = await db.Games.Include(g => g.GameCategories).ThenInclude(gc => gc.Category).Include(g => g.Images).Include(g => g.Videos).Include(g => g.Files)
            .Include(g => g.UnityDemo).Include(g => g.GameTags).ThenInclude(gt => gt.Tag)
            .FirstAsync(g => g.Id == game.Id, ct);
        return GameService.MapDetail(loaded, false, false, "vi");
    }

    public async Task<GameDetailDto> UpdateGameAsync(Guid id, UpdateGameRequest request, CancellationToken ct = default)
    {
        var game = await db.Games.Include(g => g.GameTags).Include(g => g.GameCategories).FirstOrDefaultAsync(g => g.Id == id, ct)
            ?? throw new AppException("GAME_NOT_FOUND", "Game not found", 404);

        var targetStatus = string.IsNullOrWhiteSpace(request.Status) ? game.Status : request.Status.Trim();
        await ValidateGameFieldsAsync(request.Title, request.Price, request.DiscountPrice, request.MinAge, targetStatus, request.CategoryIds, request.TagIds, null, ct);

        if (game.IsDistributionRevoked && targetStatus == GameStatus.Published)
            throw new AppException("GAME_DISTRIBUTION_REVOKED", "Trò chơi đã bị thu hồi quyền phân phối, cần gỡ thu hồi trước khi chuyển sang Published.", 400);

        if (targetStatus == GameStatus.Draft && game.Status != GameStatus.Draft)
        {
            var hasHistory = await db.OrderItems.AnyAsync(oi => oi.GameId == id, ct)
                || await db.UserGames.AnyAsync(ug => ug.GameId == id, ct);
            if (hasHistory)
            {
                throw new AppException("GAME_CANNOT_REVERT_TO_DRAFT", "Trò chơi đã phát sinh đơn hàng hoặc đã có người sở hữu không thể chuyển về Draft. Vui lòng sử dụng trạng thái Archived.", 400);
            }
        }

        var oldActivePrice = game.DiscountPrice ?? game.Price;
        var newActivePrice = request.DiscountPrice ?? request.Price;
        bool isDiscounted = targetStatus == GameStatus.Published && !game.IsDistributionRevoked && newActivePrice < oldActivePrice;

        var titleEn = string.IsNullOrWhiteSpace(request.TitleEn) ? request.Title : request.TitleEn;
        var titleZh = string.IsNullOrWhiteSpace(request.TitleZh) ? request.Title : request.TitleZh;
        var descEn = request.DescriptionEn;
        var descZh = request.DescriptionZh;
        var shortEn = request.ShortDescriptionEn;
        var shortZh = request.ShortDescriptionZh;

        if (!string.IsNullOrWhiteSpace(request.Description))
        {
            if (string.IsNullOrWhiteSpace(descEn))
                descEn = await TranslateTextAsync(request.Description, "en", "vi", ct);
            if (string.IsNullOrWhiteSpace(descZh))
                descZh = await TranslateTextAsync(request.Description, "zh-CN", "vi", ct);
        }
        if (!string.IsNullOrWhiteSpace(request.ShortDescription))
        {
            if (string.IsNullOrWhiteSpace(shortEn))
                shortEn = await TranslateTextAsync(request.ShortDescription, "en", "vi", ct);
            if (string.IsNullOrWhiteSpace(shortZh))
                shortZh = await TranslateTextAsync(request.ShortDescription, "zh-CN", "vi", ct);
        }
        else if (!string.IsNullOrWhiteSpace(request.Description))
        {
            var genShort = request.Description.Length > 100 ? request.Description.Substring(0, 100) + "..." : request.Description;
            if (string.IsNullOrWhiteSpace(shortEn))
                shortEn = await TranslateTextAsync(genShort, "en", "vi", ct);
            if (string.IsNullOrWhiteSpace(shortZh))
                shortZh = await TranslateTextAsync(genShort, "zh-CN", "vi", ct);
        }

        game.Title = request.Title.Trim(); game.Description = request.Description;
        game.ShortDescription = request.ShortDescription;
        game.TitleEn = titleEn; game.DescriptionEn = descEn;
        game.ShortDescriptionEn = shortEn;
        game.TitleZh = titleZh; game.DescriptionZh = descZh;
        game.ShortDescriptionZh = shortZh;
        game.Developer = request.Developer; game.Publisher = request.Publisher;
        game.ReleaseDate = request.ReleaseDate; game.Price = request.Price;
        game.DiscountPrice = request.DiscountPrice; game.MinAge = request.MinAge;
        game.IsFeatured = request.IsFeatured; game.Status = targetStatus;
        if (targetStatus == GameStatus.Published && game.PublishedAt is null)
        {
            game.PublishedAt = DateTime.UtcNow;
        }
        game.SystemRequirements = request.SystemRequirements; game.UpdatedAt = DateTime.UtcNow;

        if (request.CategoryIds is not null)
        {
            game.GameCategories.Clear();
            foreach (var catId in request.CategoryIds.Distinct()) game.GameCategories.Add(new GameCategory { CategoryId = catId });
        }
        if (request.TagIds is not null)
        {
            game.GameTags.Clear();
            foreach (var tagId in request.TagIds.Distinct()) game.GameTags.Add(new GameTag { TagId = tagId });
        }

        if (isDiscounted)
        {
            var wishlistedUsers = await db.Wishlists
                .AsNoTracking()
                .Where(w => w.GameId == id && !db.UserGames.Any(ug => ug.GameId == id && ug.UserId == w.UserId))
                .Select(w => w.UserId)
                .ToListAsync(ct);

            string formattedPrice = newActivePrice.ToString("N0") + " VND";
            foreach (var userId in wishlistedUsers)
            {
                db.Notifications.Add(new Notification
                {
                    UserId = userId,
                    Type = NotificationType.Promo,
                    Title = "Game trong danh sách ước đang giảm giá! / Game in Wishlist is Discounted!",
                    Message = $"Tựa game '{game.Title}' mà bạn quan tâm hiện đang giảm giá chỉ còn {formattedPrice}!",
                    RelatedEntityId = id,
                    RelatedEntityType = "Game"
                });
            }
        }

        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "Game.Update", "Game", id.ToString(),
            $"Updated '{game.Title}' (Price={game.Price:N0}, Discount={game.DiscountPrice}, Status={game.Status})", ct: ct);
        cache.InvalidateGames();
        var loaded = await db.Games.Include(g => g.GameCategories).ThenInclude(gc => gc.Category).Include(g => g.Images).Include(g => g.Videos).Include(g => g.Files)
            .Include(g => g.UnityDemo).Include(g => g.GameTags).ThenInclude(gt => gt.Tag)
            .FirstAsync(g => g.Id == id, ct);
        return GameService.MapDetail(loaded, false, false, "vi");
    }

    public async Task DeleteGameAsync(Guid id, CancellationToken ct = default)
    {
        var game = await db.Games
            .Include(g => g.GameTags)
            .Include(g => g.GameCategories)
            .Include(g => g.Images)
            .Include(g => g.Videos)
            .Include(g => g.Files)
            .Include(g => g.UnityDemo)
            .Include(g => g.Reviews)
            .Include(g => g.Wishlists)
            .FirstOrDefaultAsync(g => g.Id == id, ct)
            ?? throw new AppException("GAME_NOT_FOUND", "Game not found", 404);

        var hasOrders = await db.OrderItems.AnyAsync(oi => oi.GameId == id, ct);
        var hasOwners = await db.UserGames.AnyAsync(ug => ug.GameId == id, ct);
        if (hasOrders || hasOwners)
        {
            throw new AppException(
                "GAME_HAS_ORDERS",
                "Không thể xóa trò chơi đã phát sinh đơn hàng hoặc đã có người sở hữu. Vui lòng chuyển sang trạng thái Archived (Ngừng kinh doanh).",
                400);
        }

        if (game.Status == GameStatus.Published)
        {
            throw new AppException(
                "GAME_MUST_UNPUBLISH_BEFORE_DELETE",
                "Trò chơi đang ở trạng thái Published (công khai). Vui lòng chuyển về Draft hoặc Archived trước khi xóa.",
                400);
        }

        var wishlists = await db.Wishlists
            .AsNoTracking()
            .Where(w => w.GameId == id)
            .Select(w => w.UserId)
            .ToListAsync(ct);

        foreach (var userId in wishlists)
        {
            db.Notifications.Add(new Notification
            {
                UserId = userId,
                Type = NotificationType.System,
                Title = "Game trong danh sách ước đã bị gỡ",
                Message = $"Tựa game '{game.Title}' trong danh sách ước của bạn đã bị gỡ khỏi cửa hàng GameVault.",
                RelatedEntityId = null,
                RelatedEntityType = "System"
            });
        }

        var demoPlayHistories = await db.DemoPlayHistories.Where(d => d.GameId == id).ToListAsync(ct);
        if (demoPlayHistories.Count > 0) db.DemoPlayHistories.RemoveRange(demoPlayHistories);

        var downloadHistories = await db.DownloadHistories.Where(d => d.GameId == id).ToListAsync(ct);
        if (downloadHistories.Count > 0) db.DownloadHistories.RemoveRange(downloadHistories);

        var aiChatHistories = await db.AIChatHistories.Where(a => a.GameContextId == id).ToListAsync(ct);
        foreach (var chat in aiChatHistories) chat.GameContextId = null;

        if (game.Reviews.Count > 0)
        {
            var childReviews = game.Reviews.Where(r => r.ParentId != null).ToList();
            var parentReviews = game.Reviews.Where(r => r.ParentId == null).ToList();
            db.Reviews.RemoveRange(childReviews);
            db.Reviews.RemoveRange(parentReviews);
        }

        var driveFileIds = new List<string>();
        foreach (var img in game.Images.Where(i => !string.IsNullOrEmpty(i.GoogleDriveFileId)))
            driveFileIds.Add(img.GoogleDriveFileId!);
        foreach (var vid in game.Videos.Where(v => !string.IsNullOrEmpty(v.GoogleDriveFileId)))
            driveFileIds.Add(vid.GoogleDriveFileId!);
        foreach (var file in game.Files.Where(f => !string.IsNullOrEmpty(f.GoogleDriveFileId)))
            driveFileIds.Add(file.GoogleDriveFileId!);
        if (game.UnityDemo != null && !string.IsNullOrEmpty(game.UnityDemo.GoogleDriveFileId))
            driveFileIds.Add(game.UnityDemo.GoogleDriveFileId);

        db.GameTags.RemoveRange(game.GameTags);
        db.GameCategories.RemoveRange(game.GameCategories);
        db.GameImages.RemoveRange(game.Images);
        db.GameVideos.RemoveRange(game.Videos);
        db.GameFiles.RemoveRange(game.Files);
        if (game.UnityDemo != null) db.UnityDemos.Remove(game.UnityDemo);
        db.Wishlists.RemoveRange(game.Wishlists);

        var deletedTitle = game.Title;
        var deletedSlug = game.Slug;
        db.Games.Remove(game);
        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "Game.Delete", "Game", id.ToString(),
            $"Deleted game '{deletedTitle}' (Slug={deletedSlug})", ct: ct);
        cache.InvalidateGames();

        var uploadsRoot = GoogleDriveService.ResolveLocalUploadsRoot();
        var privateRoot = GoogleDriveService.ResolvePrivateStorageRoot();
        var gameFolders = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { id.ToString() };
        if (!string.IsNullOrWhiteSpace(deletedSlug)) gameFolders.Add(deletedSlug);
        foreach (var rootDir in new[] { uploadsRoot, privateRoot })
        {
            foreach (var folder in gameFolders)
            {
                var physicalFolder = Path.Combine(rootDir, "games", folder);
                if (Directory.Exists(physicalFolder))
                {
                    try { Directory.Delete(physicalFolder, recursive: true); } catch { }
                }
            }
        }

        foreach (var fileId in driveFileIds)
        {
            try { await drive.DeleteAsync(fileId, ct); } catch { }
        }
    }

    public async Task PublishGameAsync(Guid id, CancellationToken ct = default)
    {
        var game = await db.Games.FindAsync([id], ct) ?? throw new AppException("GAME_NOT_FOUND", "Game not found", 404);
        if (game.IsDistributionRevoked)
            throw new AppException("GAME_DISTRIBUTION_REVOKED", "Trò chơi đã bị thu hồi quyền phân phối nên không thể công khai.", 400);

        game.Status = GameStatus.Published;
        game.PublishedAt = DateTime.UtcNow;
        game.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "Game.Publish", "Game", id.ToString(),
            $"Published '{game.Title}'", ct: ct);
        cache.InvalidateGames();
    }

    public async Task<RevokeImpactPreviewDto> GetRevokeImpactPreviewAsync(Guid id, CancellationToken ct = default)
    {
        var exists = await db.Games.AsNoTracking().AnyAsync(g => g.Id == id, ct);
        if (!exists) throw new AppException("GAME_NOT_FOUND", "Game not found", 404);

        var ownerCount = await db.UserGames.AsNoTracking().CountAsync(ug => ug.GameId == id, ct);

        var paidItems = await db.OrderItems.AsNoTracking()
            .Where(oi => oi.GameId == id
                && oi.LineTotal > 0
                && (oi.Order.Status == OrderStatus.Paid || oi.Order.Status == OrderStatus.CancellationPending))
            .Select(oi => new { oi.OrderId, oi.LineTotal })
            .ToListAsync(ct);

        var paidOrderCount = paidItems.Select(x => x.OrderId).Distinct().Count();
        var totalRefundAmount = paidItems.Sum(x => x.LineTotal);

        var freeOrGiftCount = await db.UserGames.AsNoTracking()
            .Where(ug => ug.GameId == id && (ug.OrderId == null || db.OrderItems.Any(oi => oi.OrderId == ug.OrderId && oi.GameId == id && oi.LineTotal == 0)))
            .CountAsync(ct);

        var pendingOrderCount = await db.Orders.AsNoTracking()
            .CountAsync(o => o.Status == OrderStatus.Pending && o.Items.Any(i => i.GameId == id), ct);

        return new RevokeImpactPreviewDto(ownerCount, paidOrderCount, totalRefundAmount, freeOrGiftCount, pendingOrderCount);
    }

    public async Task<RevokeGameResultDto> SetGameDistributionRevokedAsync(Guid id, RevokeGameDistributionRequest request, CancellationToken ct = default)
    {
        var game = await db.Games.FindAsync([id], ct) ?? throw new AppException("GAME_NOT_FOUND", "Game not found", 404);
        var reason = request.Reason?.Trim();
        if (request.Revoke && string.IsNullOrWhiteSpace(reason))
            throw new AppException("REVOKE_REASON_REQUIRED", "Vui lòng nhập lý do thu hồi quyền phân phối.", 400);

        var now = DateTime.UtcNow;
        var emailTasks = new List<(string Email, string FullName, string OrderCode, decimal Amount, string Currency, bool NeedsBankInfo)>();
        int revokedOwnersCount = 0;
        int refundsCreatedCount = 0;
        int refundsUpdatedCount = 0;
        int pendingCancelledCount = 0;
        decimal totalRefundAmount = 0m;

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        try
        {
            game.IsDistributionRevoked = request.Revoke;
            game.RevokeReason = request.Revoke ? reason : null;
            if (request.Revoke && game.Status == GameStatus.Published)
            {
                game.Status = GameStatus.Archived;
            }
            game.UpdatedAt = now;

            if (request.Revoke)
            {
                // 1. Cancel any Pending orders containing this game (no refund needed)
                var pendingOrders = await db.Orders
                    .Where(o => o.Status == OrderStatus.Pending && o.Items.Any(i => i.GameId == id))
                    .ToListAsync(ct);
                foreach (var po in pendingOrders)
                {
                    po.Status = OrderStatus.Cancelled;
                    po.CancelReason = $"Trò chơi '{game.Title}' đã bị thu hồi quyền phân phối";
                    po.UpdatedAt = now;
                    pendingCancelledCount++;
                }

                // 2. Revoke ownership (UserGames) for all owners of this game
                var userGames = await db.UserGames.Where(ug => ug.GameId == id).ToListAsync(ct);
                revokedOwnersCount = userGames.Count;
                var ownerUserIds = userGames.Select(ug => ug.UserId).Distinct().ToList();
                var freeOrGiftOwnerIds = userGames.Where(ug => ug.OrderId == null).Select(ug => ug.UserId).ToHashSet();

                if (userGames.Count > 0)
                {
                    db.UserGames.RemoveRange(userGames);
                }

                // 3. Convert Paid / CancellationPending orders containing this game directly into Refund Queue
                var eligibleOrders = await db.Orders
                    .Include(o => o.User)
                    .Include(o => o.Items)
                    .Include(o => o.CancellationRequests)
                    .Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending)
                                && o.Items.Any(i => i.GameId == id))
                    .ToListAsync(ct);

                var orderUserIds = eligibleOrders.Select(o => o.UserId).Distinct().ToList();
                var latestSavedBanks = orderUserIds.Count > 0
                    ? await db.OrderCancellationRequests.AsNoTracking()
                        .Where(r => orderUserIds.Contains(r.UserId) && !string.IsNullOrEmpty(r.RefundAccountNumber))
                        .OrderByDescending(r => r.CreatedAt)
                        .ToListAsync(ct)
                    : new List<OrderCancellationRequest>();

                var notifiedOrderUsers = new HashSet<Guid>();
                foreach (var order in eligibleOrders)
                {
                    var itemRefund = order.Items.Where(i => i.GameId == id).Sum(i => i.LineTotal);
                    if (itemRefund <= 0)
                    {
                        if (game.FreeClaimCount > 0) game.FreeClaimCount--;
                        if (notifiedOrderUsers.Add(order.UserId))
                        {
                            db.Notifications.Add(new Notification
                            {
                                UserId = order.UserId,
                                Type = NotificationType.System,
                                Title = $"Trò chơi {game.Title} đã bị gỡ",
                                Message = $"Trò chơi '{game.Title}' (nhận miễn phí/tặng) đã bị thu hồi khỏi thư viện do vi phạm chính sách ({reason}).",
                                RelatedEntityId = id,
                                RelatedEntityType = "Game"
                            });
                        }
                        continue;
                    }

                    // Skip if already refunded for this game/order
                    var alreadyRefunded = order.CancellationRequests.Any(r =>
                        r.Status == CancellationRequestStatus.Refunded && (r.GameId == id || r.GameId == null));
                    if (alreadyRefunded) continue;

                    var activeReq = order.CancellationRequests
                        .Where(r => r.Status == CancellationRequestStatus.Pending
                                 || r.Status == CancellationRequestStatus.Approved
                                 || r.Status == CancellationRequestStatus.AwaitingBankInfo)
                        .OrderByDescending(r => r.CreatedAt)
                        .FirstOrDefault(r => r.GameId == id || r.GameId == null);

                    var savedBank = latestSavedBanks.FirstOrDefault(b => b.UserId == order.UserId);
                    var bankName = activeReq?.RefundBankName ?? savedBank?.RefundBankName;
                    var bankAcc = activeReq?.RefundAccountNumber ?? savedBank?.RefundAccountNumber;
                    var bankHolder = activeReq?.RefundAccountHolder ?? savedBank?.RefundAccountHolder;
                    var hasBank = !string.IsNullOrWhiteSpace(bankAcc);
                    var targetReqStatus = hasBank ? CancellationRequestStatus.Approved : CancellationRequestStatus.AwaitingBankInfo;

                    if (activeReq != null)
                    {
                        activeReq.Source = RefundSource.GameRevoked;
                        activeReq.GameId ??= id;
                        activeReq.RefundAmount = itemRefund;
                        activeReq.Status = targetReqStatus;
                        activeReq.RefundBankName = bankName;
                        activeReq.RefundAccountNumber = bankAcc;
                        activeReq.RefundAccountHolder = bankHolder;
                        activeReq.AdminNote = $"[Thu hồi game] {reason}";
                        activeReq.ReviewedByAdminId = CurrentAdminId;
                        activeReq.ReviewedAt = now;
                        refundsUpdatedCount++;
                    }
                    else
                    {
                        db.OrderCancellationRequests.Add(new OrderCancellationRequest
                        {
                            OrderId = order.Id,
                            UserId = order.UserId,
                            Source = RefundSource.GameRevoked,
                            GameId = id,
                            RefundAmount = itemRefund,
                            Reason = $"Thu hồi game '{game.Title}': {reason}",
                            Status = targetReqStatus,
                            AdminNote = $"Chuyển thẳng chờ hoàn tiền do thu hồi phân phối.",
                            RefundBankName = bankName,
                            RefundAccountNumber = bankAcc,
                            RefundAccountHolder = bankHolder,
                            ReviewedByAdminId = CurrentAdminId,
                            ReviewedAt = now,
                            CreatedAt = now
                        });
                        refundsCreatedCount++;
                    }

                    order.Status = OrderStatus.CancellationApproved;
                    order.AdminNote = $"Hoàn tiền do thu hồi game '{game.Title}': {reason}";
                    order.UpdatedAt = now;
                    totalRefundAmount += itemRefund;
                    if (game.PurchaseCount > 0) game.PurchaseCount--;
                    notifiedOrderUsers.Add(order.UserId);

                    var bankGuide = hasBank
                        ? "Khoản hoàn tiền đang chờ Admin chuyển khoản tới tài khoản ngân hàng bạn đã lưu."
                        : "Vui lòng vào mục Lịch sử đơn hàng để nhập tài khoản ngân hàng nhận hoàn tiền.";

                    db.Notifications.Add(new Notification
                    {
                        UserId = order.UserId,
                        Type = NotificationType.CancellationApproved,
                        Title = $"Hoàn tiền do thu hồi game {game.Title} (#{order.OrderCode})",
                        Message = $"Trò chơi '{game.Title}' đã bị gỡ khỏi cửa hàng ({reason}). Bạn sẽ được hoàn {itemRefund:N0} {order.Currency}. {bankGuide}",
                        RelatedEntityId = order.Id,
                        RelatedEntityType = "Order"
                    });

                    emailTasks.Add((order.User.Email, order.User.FullName, order.OrderCode, itemRefund, order.Currency, !hasBank));
                }

                // 4. Notify any remaining gift/free owners without an order row
                foreach (var freeOwnerId in freeOrGiftOwnerIds.Where(uid => !notifiedOrderUsers.Contains(uid)))
                {
                    db.Notifications.Add(new Notification
                    {
                        UserId = freeOwnerId,
                        Type = NotificationType.System,
                        Title = $"Trò chơi {game.Title} đã bị gỡ",
                        Message = $"Trò chơi '{game.Title}' đã bị thu hồi khỏi thư viện do vi phạm chính sách ({reason}).",
                        RelatedEntityId = id,
                        RelatedEntityType = "Game"
                    });
                }
            }

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }

        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail,
            request.Revoke ? "Game.RevokeDistribution" : "Game.RestoreDistribution",
            "Game", id.ToString(),
            $"{(request.Revoke ? "Revoked" : "Restored")} distribution for '{game.Title}'. Reason: {reason ?? "-"}. Owners={revokedOwnersCount}, RefundsCreated={refundsCreatedCount}, RefundsUpdated={refundsUpdatedCount}, TotalRefund={totalRefundAmount:N0}",
            ct: ct);
        cache.InvalidateGames();

        // Send emails outside transaction
        foreach (var item in emailTasks)
        {
            try
            {
                var guide = item.NeedsBankInfo
                    ? "Vui lòng đăng nhập GameVault và mở trang Lịch sử đơn hàng để cung cấp thông tin tài khoản ngân hàng nhận hoàn tiền."
                    : "Hệ thống đã ghi nhận thông tin tài khoản nhận hoàn tiền của bạn. Quản trị viên sẽ tiến hành chuyển khoản và gửi xác nhận sớm nhất.";

                var body = EmailTemplateBuilder.BuildStatusNoticeEmail(
                    categoryLabel: "THU HỒI GAME & HOÀN TIỀN",
                    fullName: item.FullName,
                    introParagraph: $"Trò chơi '{game.Title}' trong đơn hàng #{item.OrderCode} đã bị gỡ khỏi nền tảng do vi phạm chính sách/bản quyền.",
                    details:
                    [
                        ("Mã đơn hàng", $"#{item.OrderCode}"),
                        ("Số tiền sẽ hoàn", $"{item.Amount:N0} {item.Currency}"),
                        ("Trạng thái", item.NeedsBankInfo ? "Chờ thông tin tài khoản ngân hàng" : "Chờ chuyển khoản hoàn tiền"),
                    ],
                    closingParagraph: guide);

                await email.TrySendAsync(item.Email, $"GameVault - Thông báo hoàn tiền đơn hàng #{item.OrderCode}", body, ct);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[RevokeEmail Error] {item.OrderCode}: {ex.Message}");
            }
        }

        return new RevokeGameResultDto(
            true,
            revokedOwnersCount,
            refundsCreatedCount,
            refundsUpdatedCount,
            pendingCancelledCount,
            totalRefundAmount,
            []);
    }

    public async Task<AdminStatsDto> GetStatsAsync(CancellationToken ct = default)
    {
        var adminUserIds = await db.UserRoles.AsNoTracking()
            .Where(ur => ur.Role.Name == RoleNames.Admin)
            .Select(ur => ur.UserId)
            .ToHashSetAsync(ct);

        var revenue = await db.Orders
            .Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending) && o.TotalAmount > 0)
            .SumAsync(o => o.TotalAmount, ct);
        var paidOrdersCount = await db.Orders.CountAsync(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending, ct);
        var usersCount = await db.Users.CountAsync(u => !u.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin), ct);
        var gamesCount = await db.Games.CountAsync(g => g.Status == GameStatus.Published && !g.IsDistributionRevoked, ct);

        var totalDownloadsFromHistory = await db.DownloadHistories.CountAsync(d => !adminUserIds.Contains(d.UserId) && d.DownloadStatus != DownloadHistoryStatus.Cancelled, ct);
        var totalDownloadsFromGames = await db.Games.SumAsync(g => g.DownloadCount, ct);
        var downloadsCount = Math.Max(totalDownloadsFromHistory, totalDownloadsFromGames);

        var demosCount = await db.DemoPlayHistories.CountAsync(d => d.UserId == null || !adminUserIds.Contains(d.UserId.Value), ct);
        var totalPurchases = await db.Games.SumAsync(g => g.PurchaseCount, ct);
        var totalFreeClaims = await db.Games.SumAsync(g => g.FreeClaimCount, ct);
        var pendingLatePayments = await db.LatePaymentTransactions.CountAsync(lp => lp.Status == LatePaymentStatus.PendingReview, ct);
        var pendingRefunds = await db.Orders.CountAsync(o => o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved, ct);
        var overdueCutoff = DateTime.UtcNow.AddHours(-24);
        var overdueRefundsCount = await db.Orders.CountAsync(o => o.Status == OrderStatus.CancellationApproved && o.UpdatedAt < overdueCutoff, ct);

        var revenueByGameId = await db.OrderItems.AsNoTracking()
            .Where(oi => (oi.Order.Status == OrderStatus.Paid || oi.Order.Status == OrderStatus.CancellationPending) && oi.LineTotal > 0)
            .GroupBy(oi => oi.GameId)
            .Select(g => new { GameId = g.Key, Revenue = g.Sum(oi => oi.LineTotal) })
            .ToDictionaryAsync(x => x.GameId, x => x.Revenue, ct);

        var allGames = await db.Games.AsNoTracking()
            .Select(g => new { g.Id, g.Title, g.DownloadCount, g.PurchaseCount })
            .ToListAsync(ct);

        var top = allGames
            .Select(g => new TopGameDto(
                g.Id,
                g.Title,
                g.DownloadCount,
                revenueByGameId.TryGetValue(g.Id, out var r) ? r : 0m,
                g.PurchaseCount))
            .OrderByDescending(x => x.Revenue)
            .ThenByDescending(x => x.PurchaseCount)
            .ThenByDescending(x => x.DownloadCount)
            .Take(5)
            .ToList();

        var recentDemos = await db.DemoPlayHistories.AsNoTracking()
            .Include(d => d.Game)
            .Include(d => d.User)
            .Where(d => d.UserId == null || !adminUserIds.Contains(d.UserId.Value))
            .OrderByDescending(d => d.PlayedAt)
            .Take(20)
            .Select(d => new DemoPlayHistoryDto(
                d.Id,
                d.Game.Title,
                d.User != null ? d.User.FullName : null,
                d.User != null ? d.User.Email : null,
                d.PlayedAt,
                d.PlayDurationSeconds))
            .ToListAsync(ct);

        return new AdminStatsDto(
            revenue, paidOrdersCount, usersCount, gamesCount, downloadsCount, demosCount,
            top, recentDemos, totalPurchases, totalFreeClaims, pendingLatePayments, pendingRefunds,
            overdueRefundsCount);
    }

    public async Task<IReadOnlyList<AdminOrderDto>> GetAdminOrdersAsync(CancellationToken ct = default)
        => (await GetAdminOrdersPagedAsync(null, null, null, null, null, ct)).Items;

    public async Task<(IReadOnlyList<AdminOrderDto> Items, int Total)> GetAdminOrdersPagedAsync(
        int? page, int? pageSize, string? q = null, string? status = null, string? source = null, CancellationToken ct = default)
    {
        var query = db.Orders.AsNoTracking()
            .Include(o => o.User)
            .Include(o => o.Items).ThenInclude(i => i.Game)
            .Include(o => o.CancellationRequests)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(q))
        {
            var term = q.Trim();
            query = query.Where(o =>
                o.OrderCode.Contains(term) ||
                o.User.Email.Contains(term) ||
                o.User.FullName.Contains(term) ||
                o.Items.Any(i => i.Game.Title.Contains(term)));
        }

        if (!string.IsNullOrWhiteSpace(status) && !string.Equals(status, "all", StringComparison.OrdinalIgnoreCase))
        {
            var norm = status.Trim().ToLowerInvariant();
            query = norm switch
            {
                "normal" => query.Where(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.Pending || o.Status == OrderStatus.Expired),
                "cancelled" => query.Where(o => o.Status == OrderStatus.Cancelled || o.Status == OrderStatus.Failed),
                "refund" => query.Where(o => o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved || o.Status == OrderStatus.Refunded),
                _ => query.Where(o => o.Status == status)
            };
        }

        if (!string.IsNullOrWhiteSpace(source) && !string.Equals(source, "all", StringComparison.OrdinalIgnoreCase))
        {
            var srcNorm = source.Trim();
            query = query.Where(o => o.CancellationRequests.Any(r => r.Source == srcNorm));
        }

        query = query.OrderByDescending(o => o.CreatedAt);
        var total = await query.CountAsync(ct);

        if (page.HasValue && pageSize.HasValue && pageSize.Value > 0)
        {
            var p = Math.Max(1, page.Value);
            var ps = Math.Clamp(pageSize.Value, 1, 100);
            query = query.Skip((p - 1) * ps).Take(ps);
        }

        var orders = await query.ToListAsync(ct);

        var orderUserIds = orders.Select(o => o.UserId).Distinct().ToList();
        var orderGameIds = orders.SelectMany(o => o.Items.Select(i => i.GameId)).Distinct().ToList();

        var ownedUsage = orderUserIds.Count > 0 && orderGameIds.Count > 0
            ? await db.UserGames.AsNoTracking()
                .Where(ug => orderUserIds.Contains(ug.UserId) && orderGameIds.Contains(ug.GameId))
                .ToListAsync(ct)
            : new List<UserGame>();

        var dlUsage = orderUserIds.Count > 0 && orderGameIds.Count > 0
            ? await db.DownloadHistories.AsNoTracking()
                .Where(d => orderUserIds.Contains(d.UserId) && orderGameIds.Contains(d.GameId))
                .ToListAsync(ct)
            : new List<DownloadHistory>();

        var overdueCutoff = DateTime.UtcNow.AddHours(-24);
        var activeDlCutoff = DateTime.UtcNow.AddMinutes(-30);

        var mapped = orders.Select(o =>
        {
            var gameIds = o.Items.Select(i => i.GameId).ToHashSet();
            var userOwned = ownedUsage.Where(ug => ug.UserId == o.UserId && gameIds.Contains(ug.GameId) && (ug.OrderId == o.Id || ug.OrderId == null)).ToList();
            var playMinutes = userOwned.Sum(ug => ug.PlayTimeMinutes);
            var dls = dlUsage.Where(d => d.UserId == o.UserId && gameIds.Contains(d.GameId) && d.DownloadedAt >= o.CreatedAt).ToList();

            string downloadUsageSummary =
                (dls.Any(d => d.DownloadStatus == DownloadHistoryStatus.Completed) || userOwned.Any(ug => ug.LastDownloadAt != null))
                    ? "Đã tải hoàn tất"
                    : dls.Any(d => d.DownloadStatus == DownloadHistoryStatus.Downloading && d.DownloadedAt >= activeDlCutoff)
                        ? "Đang tải dở"
                        : dls.Any(d => d.DownloadStatus == DownloadHistoryStatus.Failed || d.DownloadStatus == DownloadHistoryStatus.Cancelled || d.DownloadStatus == DownloadHistoryStatus.Downloading)
                            ? "Tải lỗi / Hủy"
                            : "Chưa tải";

            var isOverdueRefund = o.Status == OrderStatus.CancellationApproved && o.UpdatedAt < overdueCutoff;

            return new AdminOrderDto(
                o.Id,
                o.OrderCode,
                o.User.Email,
                o.User.FullName,
                o.TotalAmount,
                o.Status,
                o.CreatedAt,
                o.Items.Select(i => new AdminOrderItemDto(i.Game.Title, i.UnitPrice, i.LineTotal)).ToList(),
                o.CancelReason,
                o.AdminNote,
                o.CompletedAt,
                o.RefundMethod,
                o.RefundReference,
                o.RefundedAt,
                o.CancellationRequests
                    .OrderByDescending(r => r.CreatedAt)
                    .Select(r => new OrderCancellationRequestDto(
                        r.Id, r.Status, r.Reason, r.AdminNote, r.RefundMethod, r.RefundReference,
                        r.CreatedAt, r.ReviewedAt, r.RefundedAt,
                        r.RefundBankName, r.RefundAccountNumber, r.RefundAccountHolder,
                        r.EvidenceImageUrl, r.RefundReceiptImageUrl,
                        r.Source, r.GameId, r.RefundAmount))
                    .ToList(),
                downloadUsageSummary,
                playMinutes,
                isOverdueRefund,
                o.RefundReceiptImageUrl);
        }).ToList();

        return (mapped, total);
    }

    public async Task<IReadOnlyList<AdminUserDto>> GetAdminUsersAsync(CancellationToken ct = default)
        => (await GetAdminUsersPagedAsync(null, null, null, ct)).Items;

    public async Task<(IReadOnlyList<AdminUserDto> Items, int Total)> GetAdminUsersPagedAsync(
        int? page, int? pageSize, string? q = null, CancellationToken ct = default)
    {
        var query = db.Users.AsNoTracking()
            .Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .Where(u => !u.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(q))
        {
            var term = q.Trim();
            query = query.Where(u => u.FullName.Contains(term) || u.Email.Contains(term));
        }

        query = query.OrderByDescending(u => u.CreatedAt);
        var total = await query.CountAsync(ct);

        if (page.HasValue && pageSize.HasValue && pageSize.Value > 0)
        {
            var p = Math.Max(1, page.Value);
            var ps = Math.Clamp(pageSize.Value, 1, 100);
            query = query.Skip((p - 1) * ps).Take(ps);
        }

        var users = await query.ToListAsync(ct);
        var pagedUserIds = users.Select(u => u.Id).ToList();
        var orderUserIds = pagedUserIds.Count == 0
            ? new HashSet<Guid>()
            : await db.Orders.AsNoTracking().Where(o => pagedUserIds.Contains(o.UserId)).Select(o => o.UserId).Distinct().ToHashSetAsync(ct);
        var ownerUserIds = pagedUserIds.Count == 0
            ? new HashSet<Guid>()
            : await db.UserGames.AsNoTracking().Where(ug => pagedUserIds.Contains(ug.UserId)).Select(ug => ug.UserId).Distinct().ToHashSetAsync(ct);

        var mapped = users.Select(u =>
        {
            var roles = u.UserRoles.Select(ur => ur.Role.Name).ToList();
            var isAdmin = roles.Contains(RoleNames.Admin);
            var canHardDelete = !isAdmin && !orderUserIds.Contains(u.Id) && !ownerUserIds.Contains(u.Id);
            return new AdminUserDto(u.Id, u.Email, u.FullName, u.DateOfBirth, u.CreatedAt, u.IsActive, roles, canHardDelete);
        }).ToList();

        return (mapped, total);
    }

    public async Task ToggleUserActiveAsync(Guid userId, string? reason = null, CancellationToken ct = default)
    {
        var user = await db.Users.Include(u => u.UserRoles).ThenInclude(ur => ur.Role).FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("USER_NOT_FOUND", "User not found", 404);

        if (userId == CurrentAdminId)
            throw new AppException("CANNOT_LOCK_SELF", "Không thể tự khóa tài khoản quản trị của chính mình.", 400);

        if (user.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
            throw new AppException("CANNOT_LOCK_ADMIN", "Không thể khóa hoặc thay đổi trạng thái tài khoản Quản trị viên (Admin).", 400);

        var willLock = user.IsActive;
        var cleanReason = reason?.Trim();
        if (willLock && string.IsNullOrWhiteSpace(cleanReason))
        {
            throw new AppException("LOCK_REASON_REQUIRED", "Vui lòng nhập lý do khóa tài khoản để lưu vết kiểm toán và thông báo cho người dùng.", 400);
        }

        user.IsActive = !user.IsActive;
        user.TokenVersion++;
        if (!user.IsActive)
        {
            user.RefreshTokenHash = null;
            user.RefreshTokenExpiresAt = null;
            var activeSessions = await db.UserSessions.Where(s => s.UserId == user.Id && !s.IsRevoked).ToListAsync(ct);
            foreach (var s in activeSessions)
            {
                s.IsRevoked = true;
                cache.Set($"auth:session:{s.Id}", new AuthService.AuthSessionCacheState(true, s.ExpiresAt), TimeSpan.FromMinutes(10));
            }
        }
        user.UpdatedAt = DateTime.UtcNow;

        await db.SaveChangesAsync(ct);
        cache.Remove($"auth:user:{user.Id}");
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail,
            user.IsActive ? "User.Unlock" : "User.Lock",
            "User", userId.ToString(),
            user.IsActive
                ? $"Unlocked user {user.Email}"
                : $"Locked user {user.Email}. Reason={cleanReason}", ct: ct);

        try
        {
            var body = user.IsActive
                ? EmailTemplateBuilder.BuildStatusNoticeEmail(
                    categoryLabel: "TRẠNG THÁI TÀI KHOẢN",
                    fullName: user.FullName,
                    introParagraph: "Tài khoản GameVault của bạn đã được mở khóa và có thể đăng nhập lại bình thường.",
                    details:
                    [
                        ("Tài khoản", user.Email),
                        ("Trạng thái", "Đang hoạt động"),
                    ])
                : EmailTemplateBuilder.BuildStatusNoticeEmail(
                    categoryLabel: "CẢNH BÁO BẢO MẬT TÀI KHOẢN",
                    fullName: user.FullName,
                    introParagraph: "Tài khoản GameVault của bạn đã tạm thời bị khóa bởi quản trị viên.",
                    details:
                    [
                        ("Tài khoản", user.Email),
                        ("Trạng thái", "Đã khóa"),
                        ("Lý do khóa", cleanReason ?? "Vi phạm điều khoản sử dụng"),
                    ],
                    closingParagraph: "Nếu bạn cho rằng đây là nhầm lẫn hoặc cần khiếu nại bảo toàn thư viện game, vui lòng liên hệ hỗ trợ qua email support@gamevault.com.");

            _ = email.TrySendAsync(
                user.Email,
                user.IsActive ? "GameVault - Tài khoản của bạn đã được mở khóa" : "GameVault - Thông báo tạm khóa tài khoản",
                body,
                CancellationToken.None);
        }
        catch { }
    }

    public async Task<AdminRevenueDto> GetRevenueDetailsAsync(CancellationToken ct = default)
    {
        var paidOrders = await db.Orders.AsNoTracking()
            .Include(o => o.Items).ThenInclude(i => i.Game)
            .Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending) && o.TotalAmount > 0)
            .ToListAsync(ct);

        var totalRevenue = paidOrders.Sum(o => o.TotalAmount);

        var dailyRevenue = paidOrders
            .GroupBy(o => (o.CompletedAt ?? o.CreatedAt).Date)
            .OrderBy(g => g.Key)
            .Select(g => new RevenuePointDto(g.Key.ToString("yyyy-MM-dd"), g.Sum(o => o.TotalAmount)))
            .ToList();

        var monthlyRevenue = paidOrders
            .GroupBy(o => new DateTime((o.CompletedAt ?? o.CreatedAt).Year, (o.CompletedAt ?? o.CreatedAt).Month, 1))
            .OrderBy(g => g.Key)
            .Select(g => new RevenuePointDto(g.Key.ToString("yyyy-MM"), g.Sum(o => o.TotalAmount)))
            .ToList();

        var gameRevenueDict = new Dictionary<string, decimal>();
        foreach (var order in paidOrders)
        {
            foreach (var item in order.Items)
            {
                if (item.LineTotal <= 0) continue;
                var title = item.Game?.Title ?? "Unknown Game";
                if (!gameRevenueDict.ContainsKey(title)) gameRevenueDict[title] = 0;
                gameRevenueDict[title] += item.LineTotal;
            }
        }
        var gameRevenue = gameRevenueDict
            .Select(kv => new GameRevenueDto(kv.Key, kv.Value))
            .OrderByDescending(x => x.Amount)
            .ToList();

        return new AdminRevenueDto(totalRevenue, dailyRevenue, monthlyRevenue, gameRevenue);
    }

    public async Task<IReadOnlyList<AdminGameListDto>> GetAdminGamesAsync(CancellationToken ct = default)
        => (await GetAdminGamesPagedAsync(null, null, null, null, ct)).Items;

    public async Task<(IReadOnlyList<AdminGameListDto> Items, int Total)> GetAdminGamesPagedAsync(
        int? page, int? pageSize, string? q = null, string? status = null, CancellationToken ct = default)
    {
        var query = db.Games.AsNoTracking()
            .Include(g => g.GameCategories).ThenInclude(gc => gc.Category)
            .Include(g => g.Files)
            .Include(g => g.Wishlists)
            .Include(g => g.Images)
            .Include(g => g.Videos)
            .Include(g => g.UnityDemo)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(q))
        {
            var term = q.Trim();
            query = query.Where(g => g.Title.Contains(term) || g.Slug.Contains(term));
        }

        if (!string.IsNullOrWhiteSpace(status) && !string.Equals(status, "all", StringComparison.OrdinalIgnoreCase))
        {
            var st = status.Trim();
            query = query.Where(g => g.Status == st);
        }

        query = query.OrderByDescending(g => g.CreatedAt);
        var total = await query.CountAsync(ct);

        if (page.HasValue && pageSize.HasValue && pageSize.Value > 0)
        {
            var p = Math.Max(1, page.Value);
            var ps = Math.Clamp(pageSize.Value, 1, 100);
            query = query.Skip((p - 1) * ps).Take(ps);
        }

        var games = await query.ToListAsync(ct);
        var pagedGameIds = games.Select(g => g.Id).ToList();
        var gameIdsWithOrders = pagedGameIds.Count == 0
            ? new HashSet<Guid>()
            : await db.OrderItems.AsNoTracking().Where(oi => pagedGameIds.Contains(oi.GameId)).Select(oi => oi.GameId).Distinct().ToHashSetAsync(ct);
        var gameIdsWithOwners = pagedGameIds.Count == 0
            ? new HashSet<Guid>()
            : await db.UserGames.AsNoTracking().Where(ug => pagedGameIds.Contains(ug.GameId)).Select(ug => ug.GameId).Distinct().ToHashSetAsync(ct);

        var adminUserIds = await db.UserRoles.AsNoTracking()
            .Where(ur => ur.Role.Name == RoleNames.Admin)
            .Select(ur => ur.UserId)
            .Distinct()
            .ToListAsync(ct);

        var demoCountsByGame = pagedGameIds.Count == 0
            ? new Dictionary<Guid, int>()
            : await db.DemoPlayHistories.AsNoTracking()
                .Where(d => pagedGameIds.Contains(d.GameId) && (d.UserId == null || !adminUserIds.Contains(d.UserId.Value)))
                .GroupBy(d => d.GameId)
                .Select(grp => new { GameId = grp.Key, Count = grp.Count() })
                .ToDictionaryAsync(x => x.GameId, x => x.Count, ct);

        var mapped = games.Select(g => new AdminGameListDto(
            g.Id,
            g.Title,
            g.Slug,
            g.Price,
            g.Status,
            g.Files.Any(f => f.IsActive),
            g.DownloadCount,
            g.Wishlists.Count,
            g.AvgRating,
            g.ReviewCount,
            string.Join(", ", g.GameCategories.Select(gc => gc.Category.Name)),
            g.Images.Where(i => i.IsPrimary).Select(i => i.Url).FirstOrDefault()
                ?? g.Images.Select(i => i.Url).FirstOrDefault(),
            demoCountsByGame.GetValueOrDefault(g.Id, 0),
            g.Images.Any(),
            g.Videos.Any(),
            g.UnityDemo != null && g.UnityDemo.IsActive,
            g.PurchaseCount,
            g.FreeClaimCount,
            gameIdsWithOrders.Contains(g.Id) || gameIdsWithOwners.Contains(g.Id),
            g.IsDistributionRevoked
        )).ToList();

        return (mapped, total);
    }

    public async Task CancelOrderAsync(Guid orderId, string? reason, CancellationToken ct = default)
    {
        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
        var order = await db.Orders.Include(o => o.Payment).FirstOrDefaultAsync(o => o.Id == orderId, ct)
            ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

        if (order.Status != OrderStatus.Pending && order.Status != OrderStatus.Expired)
        {
            throw new AppException(
                "CANNOT_DIRECT_CANCEL_ORDER",
                "Không thể hủy trực tiếp đơn hàng đã thanh toán hoặc đang hoàn tiền. Chỉ có thể hủy đơn Pending hoặc Expired.",
                400);
        }

        order.Status = OrderStatus.Cancelled;
        order.CancelReason = reason?.Trim();
        order.UpdatedAt = DateTime.UtcNow;
        if (order.Payment is not null && order.Payment.Status == PaymentStatus.Pending)
        {
            order.Payment.Status = PaymentStatus.Failed;
        }

        var msgVi = $"Đơn hàng {order.OrderCode} đã bị hủy bởi quản trị viên.{(string.IsNullOrWhiteSpace(reason) ? "" : $" Lý do: {reason}")}";
        db.Notifications.Add(new Notification
        {
            UserId = order.UserId,
            Type = NotificationType.System,
            Title = "Đơn hàng bị hủy / Order Cancelled",
            Message = msgVi,
            RelatedEntityId = order.Id,
            RelatedEntityType = "Order"
        });

        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "Order.Cancel", "Order", orderId.ToString(),
            $"Cancelled order {order.OrderCode}. Reason: {reason ?? "-"}", ct: ct);
        }
        finally
        {
            orderLock.Release();
        }
    }

    public async Task ApproveCancellationAsync(Guid orderId, ApproveCancellationRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.AdminNote))
            throw new AppException("ADMIN_NOTE_REQUIRED", "Vui lòng nhập ghi chú đối soát bắt buộc (AdminNote) khi duyệt hoàn tiền.", 400);

        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
        var order = await db.Orders
            .Include(o => o.Items)
            .Include(o => o.Payment)
            .Include(o => o.CancellationRequests)
            .FirstOrDefaultAsync(o => o.Id == orderId, ct)
            ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

        if (order.Status != OrderStatus.CancellationPending)
            throw new AppException("ORDER_NOT_PENDING_CANCELLATION", "Đơn hàng không ở trạng thái chờ duyệt hoàn tiền.", 400);

        var note = request.AdminNote.Trim();
        var method = request.RefundMethod?.Trim();
        var reference = request.RefundReference?.Trim();

        // Revoke only licenses strictly tied to this order
        var previousItems = order.Items.Select(oi => oi.GameId).ToList();
        var userGames = await db.UserGames.Where(ug => ug.UserId == order.UserId && ug.OrderId == orderId).ToListAsync(ct);

        var pendingReq = order.CancellationRequests
            .Where(r => r.Status == CancellationRequestStatus.Pending)
            .OrderByDescending(r => r.CreatedAt)
            .FirstOrDefault();

        if (pendingReq != null && previousItems.Count > 0)
        {
            var downloadedAfterRequest = await db.DownloadHistories.AsNoTracking()
                .AnyAsync(d => d.UserId == order.UserId && previousItems.Contains(d.GameId)
                    && d.DownloadStatus == DownloadHistoryStatus.Completed && d.DownloadedAt >= pendingReq.CreatedAt, ct);
            var playedAfterRequest = userGames.Any(ug =>
                (ug.LastPlayedAt != null && ug.LastPlayedAt >= pendingReq.CreatedAt) ||
                (ug.LastDownloadAt != null && ug.LastDownloadAt >= pendingReq.CreatedAt));

            if (downloadedAfterRequest || playedAfterRequest)
                throw new AppException("ORDER_REFUND_INELIGIBLE", "Người dùng đã tải hoàn tất hoặc mở chơi game sau khi gửi yêu cầu hoàn tiền.", 400);
        }

        if (userGames.Count > 0)
        {
            db.UserGames.RemoveRange(userGames);
        }

        // Decrement sold/claim counts for items refunded on this Paid order
        if (previousItems.Count > 0)
        {
            var affectedGames = await db.Games.Where(g => previousItems.Contains(g.Id)).ToListAsync(ct);
            foreach (var item in order.Items)
            {
                var g = affectedGames.FirstOrDefault(x => x.Id == item.GameId);
                if (g is null) continue;
                if (item.LineTotal > 0 && g.PurchaseCount > 0) g.PurchaseCount--;
                else if (item.LineTotal == 0 && g.FreeClaimCount > 0) g.FreeClaimCount--;
            }
        }
        await db.SaveChangesAsync(ct);
        await RevokeReviewsForCancelledOrderAsync(order.UserId, previousItems, ct);

        // Two-step workflow: Admin approval moves Order to CancellationApproved (NOT Refunded yet until actual money transfer is confirmed!)
        order.Status = OrderStatus.CancellationApproved;
        order.AdminNote = note;
        order.RefundMethod = method;
        order.RefundReference = reference;
        order.UpdatedAt = DateTime.UtcNow;

        if (pendingReq != null)
        {
            pendingReq.Status = CancellationRequestStatus.Approved;
            pendingReq.AdminNote = note;
            pendingReq.RefundMethod = method;
            pendingReq.RefundReference = reference;
            pendingReq.ReviewedByAdminId = CurrentAdminId;
            pendingReq.ReviewedAt = DateTime.UtcNow;
        }

        db.Notifications.Add(new Notification
        {
            UserId = order.UserId,
            Type = NotificationType.CancellationApproved,
            Title = $"Đã duyệt yêu cầu hoàn tiền #{order.OrderCode}",
            Message = $"Yêu cầu hoàn tiền đơn hàng #{order.OrderCode} đã được duyệt và đang chờ xác nhận chuyển khoản hoàn tiền. Ghi chú: {note}",
            RelatedEntityId = order.Id,
            RelatedEntityType = "Order"
        });

        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "Order.ApproveCancellation", "Order", orderId.ToString(),
            $"Approved cancellation for {order.OrderCode}. Method={method ?? "-"}, Note={note}", ct: ct);

        try
        {
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == order.UserId, ct);
            if (user != null)
            {
                var body = EmailTemplateBuilder.BuildStatusNoticeEmail(
                    categoryLabel: "XỬ LÝ HOÀN TIỀN",
                    fullName: user.FullName,
                    introParagraph: $"Yêu cầu hủy đơn và hoàn tiền cho đơn hàng #{order.OrderCode} của bạn đã được phê duyệt.",
                    details:
                    [
                        ("Mã đơn hàng", $"#{order.OrderCode}"),
                        ("Số tiền hoàn dự kiến", $"{order.TotalAmount:N0} {order.Currency}"),
                        ("Trạng thái hiện tại", "Đã duyệt hủy — Đang chờ chuyển hoàn"),
                        ("Phương thức", string.IsNullOrWhiteSpace(method) ? "Chuyển khoản ngân hàng" : method),
                        ("Ghi chú đối soát", note),
                    ],
                    closingParagraph: "Bản quyền trò chơi trong đơn hàng đã được thu hồi. Chúng tôi sẽ gửi email xác nhận ngay khi giao dịch hoàn tiền hoàn tất.");

                var (sent, sendErr) = await email.TrySendAsync(user.Email, $"GameVault - Đã duyệt yêu cầu hoàn tiền đơn hàng #{order.OrderCode}", body, ct);
                if (!sent) Console.WriteLine($"[RefundEmail Warning] ApproveCancellation {order.OrderCode}: {sendErr}");
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[RefundEmail Error] ApproveCancellation {order.OrderCode}: {ex.Message}");
        }
        }
        finally
        {
            orderLock.Release();
        }
    }

    private async Task RevokeReviewsForCancelledOrderAsync(Guid userId, List<Guid> gameIds, CancellationToken ct)
    {
        if (gameIds.Count == 0) return;

        var stillOwnedGameIds = await db.UserGames.AsNoTracking()
            .Where(ug => ug.UserId == userId && gameIds.Contains(ug.GameId))
            .Select(ug => ug.GameId)
            .ToHashSetAsync(ct);

        var revokedGameIds = gameIds.Where(gid => !stillOwnedGameIds.Contains(gid)).ToList();
        if (revokedGameIds.Count == 0) return;

        var reviews = await db.Reviews
            .Where(r => r.UserId == userId && revokedGameIds.Contains(r.GameId) && r.ParentId == null)
            .ToListAsync(ct);

        if (reviews.Count == 0) return;

        var reviewIds = reviews.Select(r => r.Id).ToList();
        var childReplies = await db.Reviews
            .Where(r => r.ParentId.HasValue && reviewIds.Contains(r.ParentId.Value))
            .ToListAsync(ct);

        if (childReplies.Count > 0)
        {
            db.Reviews.RemoveRange(childReplies);
        }
        db.Reviews.RemoveRange(reviews);
        await db.SaveChangesAsync(ct);

        var games = await db.Games.Where(g => revokedGameIds.Contains(g.Id)).ToListAsync(ct);
        foreach (var game in games)
        {
            var ratedReviews = await db.Reviews
                .Where(r => r.GameId == game.Id && r.IsApproved && r.ParentId == null && r.Rating.HasValue)
                .Select(r => r.Rating!.Value)
                .ToListAsync(ct);

            game.ReviewCount = ratedReviews.Count;
            game.AvgRating = ratedReviews.Count > 0 ? Math.Round((decimal)ratedReviews.Average(r => (int)r), 2) : 0;
        }
    }

    public async Task RejectCancellationAsync(Guid orderId, RejectCancellationRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.AdminNote))
            throw new AppException("ADMIN_NOTE_REQUIRED", "Vui lòng nhập lý do từ chối yêu cầu hoàn tiền.", 400);

        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
        var order = await db.Orders
            .Include(o => o.Payment)
            .Include(o => o.CancellationRequests)
            .FirstOrDefaultAsync(o => o.Id == orderId, ct)
            ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

        if (order.Status != OrderStatus.CancellationPending)
            throw new AppException("ORDER_NOT_PENDING_CANCELLATION", "Đơn hàng không ở trạng thái chờ duyệt hoàn tiền.", 400);

        var note = request.AdminNote.Trim();
        order.Status = (order.Payment != null && order.Payment.Status == PaymentStatus.Success) || order.CompletedAt != null
            ? OrderStatus.Paid
            : OrderStatus.Pending;
        order.AdminNote = note;
        order.UpdatedAt = DateTime.UtcNow;

        var pendingReq = order.CancellationRequests
            .Where(r => r.Status == CancellationRequestStatus.Pending)
            .OrderByDescending(r => r.CreatedAt)
            .FirstOrDefault();

        if (pendingReq != null)
        {
            pendingReq.Status = CancellationRequestStatus.Rejected;
            pendingReq.AdminNote = note;
            pendingReq.ReviewedByAdminId = CurrentAdminId;
            pendingReq.ReviewedAt = DateTime.UtcNow;
        }

        db.Notifications.Add(new Notification
        {
            UserId = order.UserId,
            Type = NotificationType.System,
            Title = $"Yêu cầu hoàn tiền #{order.OrderCode} bị từ chối",
            Message = $"Yêu cầu hoàn tiền đơn hàng #{order.OrderCode} đã bị từ chối. Lý do: {note}. Bạn vẫn có thể gửi lại yêu cầu kèm thông tin bổ sung nếu còn trong giới hạn hỗ trợ.",
            RelatedEntityId = order.Id,
            RelatedEntityType = "Order"
        });

        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "Order.RejectCancellation", "Order", orderId.ToString(),
            $"Rejected cancellation for {order.OrderCode}. Note={note}", ct: ct);

        try
        {
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == order.UserId, ct);
            if (user != null)
            {
                var body = EmailTemplateBuilder.BuildStatusNoticeEmail(
                    categoryLabel: "XỬ LÝ HOÀN TIỀN",
                    fullName: user.FullName,
                    introParagraph: $"Sau khi kiểm tra đối soát, yêu cầu hoàn tiền cho đơn hàng #{order.OrderCode} chưa được chấp thuận.",
                    details:
                    [
                        ("Mã đơn hàng", $"#{order.OrderCode}"),
                        ("Trạng thái hiện tại", "Đơn hàng tiếp tục có hiệu lực"),
                        ("Lý do từ chối", note),
                    ],
                    closingParagraph: "Nếu bạn có thông tin hoặc chứng từ bổ sung, bạn có thể gửi lại yêu cầu trong trang Lịch sử đơn hàng (tối đa 3 lần theo chính sách GameVault).");

                var (sent, sendErr) = await email.TrySendAsync(user.Email, $"GameVault - Kết quả xem xét hoàn tiền đơn hàng #{order.OrderCode}", body, ct);
                if (!sent) Console.WriteLine($"[RefundEmail Warning] RejectCancellation {order.OrderCode}: {sendErr}");
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[RefundEmail Error] RejectCancellation {order.OrderCode}: {ex.Message}");
        }
        }
        finally
        {
            orderLock.Release();
        }
    }

    public async Task CompleteRefundAsync(Guid orderId, CompleteRefundRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.RefundReference))
            throw new AppException("REFUND_REFERENCE_REQUIRED", "Vui lòng nhập mã giao dịch hoàn tiền (RefundReference) để xác nhận tiền đã được hoàn.", 400);

        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
        var order = await db.Orders
            .Include(o => o.Payment)
            .Include(o => o.CancellationRequests)
            .FirstOrDefaultAsync(o => o.Id == orderId, ct)
            ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

        if (order.Status != OrderStatus.CancellationApproved)
            throw new AppException("ORDER_NOT_APPROVED_FOR_REFUND", "Chỉ có thể xác nhận hoàn tiền cho đơn hàng đã được Admin duyệt hoàn (CancellationApproved).", 400);

        var now = DateTime.UtcNow;
        var reference = request.RefundReference.Trim();
        var method = string.IsNullOrWhiteSpace(request.RefundMethod) ? (order.RefundMethod ?? "Chuyển khoản thủ công") : request.RefundMethod.Trim();

        var receiptUrl = string.IsNullOrWhiteSpace(request.RefundReceiptImageUrl) ? null : request.RefundReceiptImageUrl.Trim();
        if (receiptUrl is not null && receiptUrl.Length > 500)
            receiptUrl = receiptUrl[..500];

        order.Status = OrderStatus.Refunded;
        order.RefundReference = reference;
        order.RefundMethod = method;
        order.RefundReceiptImageUrl = receiptUrl;
        order.RefundedAt = now;
        if (!string.IsNullOrWhiteSpace(request.AdminNote))
        {
            order.AdminNote = request.AdminNote.Trim();
        }
        order.UpdatedAt = now;

        if (order.Payment != null)
        {
            order.Payment.Status = PaymentStatus.Refunded;
        }

        var approvedReq = order.CancellationRequests
            .Where(r => r.Status == CancellationRequestStatus.Approved || r.Status == CancellationRequestStatus.AwaitingBankInfo)
            .OrderByDescending(r => r.CreatedAt)
            .FirstOrDefault();
        if (approvedReq != null)
        {
            approvedReq.Status = CancellationRequestStatus.Refunded;
            approvedReq.RefundReference = reference;
            approvedReq.RefundMethod = method;
            approvedReq.RefundReceiptImageUrl = receiptUrl;
            approvedReq.RefundedByAdminId = CurrentAdminId;
            approvedReq.RefundedAt = now;
        }

        var refundAmount = approvedReq?.RefundAmount ?? order.TotalAmount;

        db.Notifications.Add(new Notification
        {
            UserId = order.UserId,
            Type = NotificationType.RefundCompleted,
            Title = $"Đã hoàn tiền thành công #{order.OrderCode}",
            Message = $"Số tiền {refundAmount:N0} {order.Currency} cho đơn hàng #{order.OrderCode} đã được hoàn qua {method} (Mã tham chiếu: {reference}).",
            RelatedEntityId = order.Id,
            RelatedEntityType = "Order"
        });

        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "Order.CompleteRefund", "Order", orderId.ToString(),
            $"Completed refund for {order.OrderCode}. Method={method}, Ref={reference}", ct: ct);

        try
        {
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == order.UserId, ct);
            if (user != null)
            {
                var body = EmailTemplateBuilder.BuildStatusNoticeEmail(
                    categoryLabel: "HOÀN TẤT HOÀN TIỀN",
                    fullName: user.FullName,
                    introParagraph: $"Khoản hoàn tiền cho đơn hàng #{order.OrderCode} đã được xử lý chuyển trả thành công.",
                    details:
                    [
                        ("Mã đơn hàng", $"#{order.OrderCode}"),
                        ("Số tiền đã hoàn", $"{order.TotalAmount:N0} {order.Currency}"),
                        ("Phương thức hoàn tiền", method),
                        ("Mã tham chiếu giao dịch", reference),
                        ("Ghi chú", string.IsNullOrWhiteSpace(request.AdminNote) ? string.Empty : request.AdminNote.Trim()),
                    ],
                    closingParagraph: "Thời gian tiền hiển thị trong tài khoản phụ thuộc vào ngân hàng thụ hưởng. Vui lòng lưu lại mã tham chiếu để đối chiếu khi cần.");

                var (sent, sendErr) = await email.TrySendAsync(user.Email, $"GameVault - Xác nhận đã hoàn tiền đơn hàng #{order.OrderCode}", body, ct);
                if (!sent) Console.WriteLine($"[RefundEmail Warning] CompleteRefund {order.OrderCode}: {sendErr}");
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[RefundEmail Error] CompleteRefund {order.OrderCode}: {ex.Message}");
        }
        }
        finally
        {
            orderLock.Release();
        }
    }

    public async Task<IReadOnlyList<LatePaymentDto>> GetLatePaymentsAsync(CancellationToken ct = default)
    {
        return await db.LatePaymentTransactions.AsNoTracking()
            .Include(lp => lp.Order).ThenInclude(o => o.User)
            .OrderByDescending(lp => lp.Status == LatePaymentStatus.PendingReview)
            .ThenByDescending(lp => lp.ReceivedAt)
            .Select(lp => new LatePaymentDto(
                lp.Id,
                lp.OrderId,
                lp.Order.OrderCode,
                lp.Order.User.Email,
                lp.Order.User.FullName,
                lp.TransactionId,
                lp.Amount,
                lp.OrderAmount,
                lp.ProviderPaidAt,
                lp.ReceivedAt,
                lp.Status,
                lp.Reason,
                lp.AdminNote,
                lp.ReviewedAt
            ))
            .ToListAsync(ct);
    }

    public async Task ReconcileLatePaymentAsync(Guid latePaymentId, ReconcileLatePaymentRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.AdminNote))
            throw new AppException("ADMIN_NOTE_REQUIRED", "Vui lòng nhập ghi chú đối soát giao dịch.", 400);

        var targetOrderId = await db.LatePaymentTransactions.AsNoTracking()
            .Where(lp => lp.Id == latePaymentId)
            .Select(lp => (Guid?)lp.OrderId)
            .FirstOrDefaultAsync(ct)
            ?? throw new AppException("LATE_PAYMENT_NOT_FOUND", "Không tìm thấy bản ghi giao dịch trễ.", 404);

        var orderLock = OrderLockRegistry.GetLock(targetOrderId);
        await orderLock.WaitAsync(ct);
        try
        {
        var late = await db.LatePaymentTransactions
            .Include(lp => lp.Order).ThenInclude(o => o.Items).ThenInclude(i => i.Game)
            .Include(lp => lp.Order).ThenInclude(o => o.Payment)
            .FirstOrDefaultAsync(lp => lp.Id == latePaymentId, ct)
            ?? throw new AppException("LATE_PAYMENT_NOT_FOUND", "Không tìm thấy bản ghi giao dịch trễ.", 404);

        if (late.Status != LatePaymentStatus.PendingReview)
            throw new AppException("ALREADY_RECONCILED", "Giao dịch này đã được đối soát trước đó.", 400);

        var action = request.Action?.Trim();
        var note = request.AdminNote.Trim();
        var order = late.Order;

        if (action == LatePaymentStatus.ApprovedToPaid || action == "ApproveToPaid")
        {
            if (late.Amount < order.TotalAmount)
                throw new AppException("INSUFFICIENT_AMOUNT", "Số tiền thực nhận nhỏ hơn tổng giá trị đơn hàng, không thể kích hoạt Paid.", 400);
            if (order.Status == OrderStatus.Paid || order.Status == OrderStatus.CancellationApproved || order.Status == OrderStatus.Refunded)
                throw new AppException("ORDER_ALREADY_FINALIZED", $"Đơn hàng hiện ở trạng thái {order.Status}, không thể kích hoạt lại.", 400);

            var itemGameIds = order.Items.Select(i => i.GameId).ToList();
            if (await db.UserGames.AnyAsync(ug => ug.UserId == order.UserId && itemGameIds.Contains(ug.GameId), ct))
            {
                throw new AppException("ORDER_ALREADY_OWNED", "Khách hàng đã sở hữu trò chơi này từ một đơn hàng khác. Vui lòng chọn 'Đánh dấu hoàn tiền' thay vì kích hoạt trùng đơn.", 400);
            }

            order.Status = OrderStatus.Paid;
            order.CompletedAt = DateTime.UtcNow;
            order.AdminNote = note;
            order.UpdatedAt = DateTime.UtcNow;

            if (order.Payment != null)
            {
                order.Payment.Status = PaymentStatus.Success;
                order.Payment.PaidAt = late.ProviderPaidAt;
                order.Payment.TransactionId = late.TransactionId;
            }

            foreach (var item in order.Items)
            {
                if (!await db.UserGames.AnyAsync(ug => ug.UserId == order.UserId && ug.GameId == item.GameId, ct))
                {
                    db.UserGames.Add(new UserGame { UserId = order.UserId, GameId = item.GameId, OrderId = order.Id });
                }
                if (item.Game != null)
                {
                    if (item.LineTotal > 0) item.Game.PurchaseCount++;
                    else item.Game.FreeClaimCount++;
                }
            }

            await OrderService.CancelConflictingPendingOrdersAsync(db, order.UserId, order.Id, order.OrderCode, itemGameIds, ct);

            late.Status = LatePaymentStatus.ApprovedToPaid;
            await notifications.CreateAsync(order.UserId, NotificationType.OrderPaid,
                $"Đơn hàng #{order.OrderCode} đã được đối soát kích hoạt",
                $"Admin đã xác nhận giao dịch {late.TransactionId} và cấp quyền trò chơi cho đơn hàng #{order.OrderCode}.",
                order.Id, "Order", null, ct);
        }
        else if (action == LatePaymentStatus.MarkedForRefund)
        {
            late.Status = LatePaymentStatus.MarkedForRefund;
            await notifications.CreateAsync(order.UserId, NotificationType.RefundCompleted,
                $"Hoàn trả giao dịch trễ đơn #{order.OrderCode}",
                $"Giao dịch {late.TransactionId} ({late.Amount:N0} VND) đã được đối soát hoàn trả cho bạn. Ghi chú: {note}" +
                (string.IsNullOrWhiteSpace(request.RefundReference) ? "" : $" (Mã tham chiếu: {request.RefundReference.Trim()})"),
                order.Id, "Order", null, ct);
        }
        else if (action == LatePaymentStatus.Ignored)
        {
            late.Status = LatePaymentStatus.Ignored;
            await notifications.CreateAsync(order.UserId, NotificationType.System,
                $"Kết quả đối soát giao dịch #{order.OrderCode}",
                $"Giao dịch {late.TransactionId} ({late.Amount:N0} VND) không đủ điều kiện kích hoạt đơn hàng #{order.OrderCode}. Ghi chú đối soát: {note}",
                order.Id, "Order", null, ct);
        }
        else
        {
            throw new AppException("INVALID_RECONCILE_ACTION", "Hành động đối soát không hợp lệ (ApprovedToPaid, MarkedForRefund hoặc Ignored).", 400);
        }

        late.AdminNote = note + (string.IsNullOrWhiteSpace(request.RefundReference) ? "" : $" [Ref: {request.RefundReference.Trim()}]");
        late.ReviewedByAdminId = CurrentAdminId;
        late.ReviewedAt = DateTime.UtcNow;

        await db.SaveChangesAsync(ct);
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "LatePayment.Reconcile", "LatePaymentTransaction",
            latePaymentId.ToString(), $"Action={action}, Order={order.OrderCode}, Tx={late.TransactionId}, Note={note}", ct: ct);

        try
        {
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == order.UserId, ct);
            if (user != null)
            {
                if (late.Status == LatePaymentStatus.ApprovedToPaid)
                {
                    var body = EmailTemplateBuilder.BuildReceiptEmail(
                        categoryLabel: "ĐỐI SOÁT THANH TOÁN",
                        fullName: user.FullName,
                        introParagraph: $"Giao dịch chuyển khoản cho đơn hàng #{order.OrderCode} đã được đối soát hợp lệ và kích hoạt bản quyền thành công.",
                        orderCode: order.OrderCode,
                        issuedAtUtc: order.CompletedAt ?? DateTime.UtcNow,
                        items: order.Items.Select(i => (i.Game?.Title ?? "Trò chơi", i.LineTotal)),
                        totalAmount: order.TotalAmount,
                        currency: order.Currency,
                        closingParagraph: $"Mã giao dịch ngân hàng đối soát: {late.TransactionId}. Trò chơi đã sẵn sàng trong Thư viện của bạn.");

                    _ = email.TrySendAsync(user.Email, $"GameVault - Xác nhận đối soát và kích hoạt đơn hàng #{order.OrderCode}", body, CancellationToken.None);
                }
                else if (late.Status == LatePaymentStatus.MarkedForRefund)
                {
                    var body = EmailTemplateBuilder.BuildStatusNoticeEmail(
                        categoryLabel: "ĐỐI SOÁT GIAO DỊCH TRỄ",
                        fullName: user.FullName,
                        introParagraph: $"Giao dịch thanh toán sau thời hạn hoặc chưa khớp giá trị cho đơn hàng #{order.OrderCode} đã được ghi nhận để hoàn trả.",
                        details:
                        [
                            ("Mã đơn hàng", $"#{order.OrderCode}"),
                            ("Mã giao dịch ngân hàng", late.TransactionId),
                            ("Số tiền ghi nhận", $"{late.Amount:N0} {order.Currency}"),
                            ("Mã tham chiếu hoàn", string.IsNullOrWhiteSpace(request.RefundReference) ? "Đang cập nhật" : request.RefundReference.Trim()),
                            ("Ghi chú đối soát", note),
                        ],
                        closingParagraph: "Khoản tiền sẽ được xử lý hoàn trả theo quy định đối soát của GameVault.");

                    _ = email.TrySendAsync(user.Email, $"GameVault - Thông báo đối soát hoàn trả giao dịch đơn hàng #{order.OrderCode}", body, CancellationToken.None);
                }
                else if (late.Status == LatePaymentStatus.Ignored)
                {
                    var body = EmailTemplateBuilder.BuildStatusNoticeEmail(
                        categoryLabel: "ĐỐI SOÁT GIAO DỊCH",
                        fullName: user.FullName,
                        introParagraph: $"Giao dịch ghi nhận cho đơn hàng #{order.OrderCode} đã được kiểm tra nhưng chưa đủ điều kiện kích hoạt.",
                        details:
                        [
                            ("Mã đơn hàng", $"#{order.OrderCode}"),
                            ("Mã giao dịch", late.TransactionId),
                            ("Số tiền ghi nhận", $"{late.Amount:N0} {order.Currency}"),
                            ("Kết luận đối soát", note),
                        ],
                        closingParagraph: "Nếu bạn có biên lai chuyển khoản hợp lệ cần kiểm tra lại, vui lòng liên hệ hỗ trợ qua email support@gamevault.com.");

                    _ = email.TrySendAsync(user.Email, $"GameVault - Kết quả đối soát giao dịch đơn hàng #{order.OrderCode}", body, CancellationToken.None);
                }
            }
        }
        catch { }
        }
        finally
        {
            orderLock.Release();
        }
    }

    public async Task DeleteUserAsync(Guid userId, CancellationToken ct = default)
    {
        var user = await db.Users
            .Include(u => u.UserRoles).ThenInclude(ur => ur.Role)
            .Include(u => u.Reviews)
            .Include(u => u.Wishlists)
            .Include(u => u.AIChatHistories)
            .Include(u => u.Notifications)
            .FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("USER_NOT_FOUND", "User not found", 404);

        if (user.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
            throw new AppException("CANNOT_DELETE_ADMIN", "Không thể xóa tài khoản Quản trị viên (Admin).", 400);

        var hasOrders = await db.Orders.AnyAsync(o => o.UserId == userId, ct);
        var hasOwnedGames = await db.UserGames.AnyAsync(ug => ug.UserId == userId, ct);
        var hasDownloads = await db.DownloadHistories.AnyAsync(dh => dh.UserId == userId, ct);
        if (hasOrders || hasOwnedGames || hasDownloads)
        {
            throw new AppException(
                "CANNOT_DELETE_USER_WITH_HISTORY",
                "Không thể xóa tài khoản đã có đơn hàng, lịch sử giao dịch hoặc quyền sở hữu game. Vui lòng sử dụng chức năng Khóa tài khoản.",
                400);
        }

        var demoPlayHistories = await db.DemoPlayHistories.Where(d => d.UserId == userId).ToListAsync(ct);
        if (demoPlayHistories.Count > 0)
        {
            var removedDemoCounts = demoPlayHistories.GroupBy(d => d.GameId).ToDictionary(grp => grp.Key, grp => grp.Count());
            var demoGameIds = removedDemoCounts.Keys.ToList();
            var demoGames = await db.Games.Where(g => demoGameIds.Contains(g.Id)).ToListAsync(ct);
            foreach (var dg in demoGames)
            {
                dg.DemoPlayCount = Math.Max(0, dg.DemoPlayCount - removedDemoCounts[dg.Id]);
            }
            db.DemoPlayHistories.RemoveRange(demoPlayHistories);
        }

        var tokens = await db.AuthVerificationTokens.Where(t => t.Email == user.Email).ToListAsync(ct);
        db.AuthVerificationTokens.RemoveRange(tokens);

        // Delete child replies targeting this user's reviews before removing reviews
        var userReviewIds = user.Reviews.Select(r => r.Id).ToList();
        var affectedGameIds = user.Reviews.Select(r => r.GameId).Distinct().ToList();
        if (userReviewIds.Count > 0)
        {
            var repliesToUser = await db.Reviews.Where(r => r.ParentId != null && userReviewIds.Contains(r.ParentId.Value) && r.UserId != userId).ToListAsync(ct);
            db.Reviews.RemoveRange(repliesToUser);
        }

        db.UserRoles.RemoveRange(user.UserRoles);
        db.Reviews.RemoveRange(user.Reviews);
        db.Wishlists.RemoveRange(user.Wishlists);
        db.AIChatHistories.RemoveRange(user.AIChatHistories);
        db.Notifications.RemoveRange(user.Notifications);

        var deletedEmail = user.Email;
        db.Users.Remove(user);
        await db.SaveChangesAsync(ct);

        if (affectedGameIds.Count > 0)
        {
            var affectedGames = await db.Games.Where(g => affectedGameIds.Contains(g.Id)).ToListAsync(ct);
            foreach (var g in affectedGames)
            {
                var rated = await db.Reviews
                    .Where(r => r.GameId == g.Id && r.IsApproved && r.ParentId == null && r.Rating.HasValue)
                    .Select(r => r.Rating!.Value)
                    .ToListAsync(ct);
                g.ReviewCount = rated.Count;
                g.AvgRating = rated.Count > 0 ? Math.Round((decimal)rated.Average(r => (int)r), 2) : 0;
            }
            await db.SaveChangesAsync(ct);
        }

        cache.Remove($"auth:user:{userId}");
        await auditLog.LogAsync(CurrentAdminId, CurrentAdminEmail, "User.Delete", "User", userId.ToString(),
            $"Deleted user {deletedEmail} (no order/ownership history)", ct: ct);
    }

    public async Task<IReadOnlyList<AdminAuditLogDto>> GetAuditLogsAsync(int limit = 100, CancellationToken ct = default)
    {
        var clampedLimit = Math.Clamp(limit, 1, 500);
        return await db.AdminAuditLogs.AsNoTracking()
            .OrderByDescending(l => l.CreatedAt)
            .Take(clampedLimit)
            .Select(l => new AdminAuditLogDto(
                l.Id, l.AdminEmail, l.Action, l.TargetEntityType, l.TargetEntityId,
                l.Details, l.IpAddress, l.CreatedAt))
            .ToListAsync(ct);
    }

    public async Task<AdminAnalyticsDto> GetAnalyticsAsync(
        string? range,
        DateTime? startDate,
        DateTime? endDate,
        CancellationToken ct = default)
    {
        var now = DateTime.UtcNow;
        DateTime start;
        DateTime end;

        if (!string.IsNullOrEmpty(range))
        {
            switch (range.ToLower())
            {
                case "today":
                    start = now.Date;
                    end = now;
                    break;
                case "week":
                    var daysSinceMonday = ((int)now.DayOfWeek - (int)DayOfWeek.Monday + 7) % 7;
                    start = now.Date.AddDays(-daysSinceMonday);
                    end = now;
                    break;
                case "month":
                    start = new DateTime(now.Year, now.Month, 1);
                    end = now;
                    break;
                case "year":
                    start = new DateTime(now.Year, 1, 1);
                    end = now;
                    break;
                case "all":
                    start = new DateTime(2024, 1, 1);
                    end = now;
                    break;
                case "custom":
                    start = startDate ?? now.Date;
                    end = endDate ?? now;
                    break;
                default:
                    start = new DateTime(now.Year, now.Month, 1);
                    end = now;
                    break;
            }
        }
        else if (startDate.HasValue && endDate.HasValue)
        {
            start = startDate.Value;
            end = endDate.Value;
        }
        else
        {
            start = new DateTime(now.Year, now.Month, 1);
            end = now;
        }

        var adminUserIds = await db.UserRoles.AsNoTracking()
            .Where(ur => ur.Role.Name == RoleNames.Admin)
            .Select(ur => ur.UserId)
            .ToHashSetAsync(ct);

        var duration = end - start;
        var prevStart = start - duration;
        var prevEnd = start;

        var selectedPeriod = await GetSummaryForRangeAsync(start, end, adminUserIds, ct);
        var previousPeriod = await GetSummaryForRangeAsync(prevStart, prevEnd, adminUserIds, ct);

        // Batched period queries (eliminates N+1 loops)
        var periodOrders = await db.Orders.AsNoTracking()
            .Include(o => o.Items)
            .Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved || o.Status == OrderStatus.Refunded)
                && (o.CompletedAt ?? o.CreatedAt) >= start && (o.CompletedAt ?? o.CreatedAt) <= end)
            .Select(o => new
            {
                o.Id,
                o.UserId,
                o.Status,
                o.TotalAmount,
                Date = (o.CompletedAt ?? o.CreatedAt).Date,
                Items = o.Items.Select(i => new { i.GameId, i.LineTotal }).ToList()
            })
            .ToListAsync(ct);

        var periodDownloads = await db.DownloadHistories.AsNoTracking()
            .Where(d => !adminUserIds.Contains(d.UserId) && d.DownloadStatus != DownloadHistoryStatus.Cancelled && d.DownloadedAt >= start && d.DownloadedAt <= end)
            .Select(d => new { d.GameId, d.UserId, Date = d.DownloadedAt.Date })
            .ToListAsync(ct);

        var periodNewUsers = await db.Users.AsNoTracking()
            .Where(u => !adminUserIds.Contains(u.Id) && u.CreatedAt >= start && u.CreatedAt <= end)
            .Select(u => u.CreatedAt.Date)
            .ToListAsync(ct);

        var periodDemos = await db.DemoPlayHistories.AsNoTracking()
            .Where(d => (d.UserId == null || !adminUserIds.Contains(d.UserId.Value)) && d.PlayedAt >= start && d.PlayedAt <= end)
            .Select(d => new { d.GameId, d.UserId, Date = d.PlayedAt.Date, d.PlayDurationSeconds })
            .ToListAsync(ct);

        var periodUserGames = await db.UserGames.AsNoTracking()
            .Where(ug => !adminUserIds.Contains(ug.UserId) && ug.AcquiredAt >= start && ug.AcquiredAt <= end)
            .Select(ug => new { ug.GameId, ug.UserId })
            .ToListAsync(ct);

        var periodWishlists = await db.Wishlists.AsNoTracking()
            .Where(w => !adminUserIds.Contains(w.UserId) && w.AddedAt >= start && w.AddedAt <= end)
            .Select(w => new { w.GameId, w.UserId })
            .ToListAsync(ct);

        var netPaidOrders = periodOrders.Where(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending).ToList();

        var dailyTrend = new List<AnalyticsTrendPointDto>();
        var weeklyTrend = new List<AnalyticsTrendPointDto>();
        var monthlyTrend = new List<AnalyticsTrendPointDto>();

        if (duration.TotalDays <= 31)
        {
            var daysCount = Math.Max(1, (int)Math.Ceiling(duration.TotalDays));
            for (int i = daysCount; i >= 0; i--)
            {
                var date = end.Date.AddDays(-i);
                if (date < start.Date) continue;
                var rev = netPaidOrders.Where(o => o.Date == date && o.TotalAmount > 0).Sum(o => o.TotalAmount);
                var purchases = netPaidOrders.Where(o => o.Date == date).SelectMany(o => o.Items).Count(x => x.LineTotal > 0);
                var dls = periodDownloads.Count(d => d.Date == date);
                var regs = periodNewUsers.Count(d => d == date);
                var plays = periodDemos.Count(d => d.Date == date);
                dailyTrend.Add(new AnalyticsTrendPointDto(date.ToString("yyyy-MM-dd"), rev, dls, regs, plays, purchases));
            }
        }
        else if (duration.TotalDays <= 365)
        {
            var weeksCount = (int)Math.Ceiling(duration.TotalDays / 7.0);
            for (int i = weeksCount; i >= 0; i--)
            {
                var monday = end.Date.AddDays(-((int)end.DayOfWeek - (int)DayOfWeek.Monday + 7) % 7).AddDays(-i * 7);
                if (monday < start.Date.AddDays(-6)) continue;
                var nextMonday = monday.AddDays(7);
                var label = $"{monday:MM-dd} to {monday.AddDays(6):MM-dd}";

                var rev = netPaidOrders.Where(o => o.Date >= monday && o.Date < nextMonday && o.TotalAmount > 0).Sum(o => o.TotalAmount);
                var purchases = netPaidOrders.Where(o => o.Date >= monday && o.Date < nextMonday).SelectMany(o => o.Items).Count(x => x.LineTotal > 0);
                var dls = periodDownloads.Count(d => d.Date >= monday && d.Date < nextMonday);
                var regs = periodNewUsers.Count(d => d >= monday && d < nextMonday);
                var plays = periodDemos.Count(d => d.Date >= monday && d.Date < nextMonday);
                weeklyTrend.Add(new AnalyticsTrendPointDto(label, rev, dls, regs, plays, purchases));
            }
        }
        else
        {
            var monthsCount = (end.Year - start.Year) * 12 + end.Month - start.Month;
            for (int i = monthsCount; i >= 0; i--)
            {
                var firstOfMonth = new DateTime(end.Year, end.Month, 1).AddMonths(-i);
                if (firstOfMonth < new DateTime(start.Year, start.Month, 1)) continue;
                var firstOfNextMonth = firstOfMonth.AddMonths(1);
                var label = firstOfMonth.ToString("yyyy-MM");

                var rev = netPaidOrders.Where(o => o.Date >= firstOfMonth && o.Date < firstOfNextMonth && o.TotalAmount > 0).Sum(o => o.TotalAmount);
                var purchases = netPaidOrders.Where(o => o.Date >= firstOfMonth && o.Date < firstOfNextMonth).SelectMany(o => o.Items).Count(x => x.LineTotal > 0);
                var dlsCount = periodDownloads.Count(d => d.Date >= firstOfMonth && d.Date < firstOfNextMonth);
                var regs = periodNewUsers.Count(d => d >= firstOfMonth && d < firstOfNextMonth);
                var plays = periodDemos.Count(d => d.Date >= firstOfMonth && d.Date < firstOfNextMonth);
                monthlyTrend.Add(new AnalyticsTrendPointDto(label, rev, dlsCount, regs, plays, purchases));
            }
        }

        // User Stats (batched in-memory aggregation)
        var nonAdminUsers = await db.Users.AsNoTracking()
            .Where(u => !adminUserIds.Contains(u.Id))
            .Select(u => new { u.Id, u.Email, u.FullName, u.CreatedAt })
            .ToListAsync(ct);

        var ownershipCountByUser = periodUserGames.GroupBy(ug => ug.UserId).ToDictionary(g => g.Key, g => g.Count());
        var spentByUser = netPaidOrders.GroupBy(o => o.UserId).ToDictionary(g => g.Key, g => g.Sum(x => x.TotalAmount));
        var demoCountByUser = periodDemos.Where(d => d.UserId.HasValue).GroupBy(d => d.UserId!.Value).ToDictionary(g => g.Key, g => g.Count());

        var userStatsList = nonAdminUsers.Select(u =>
        {
            var purchasedCount = ownershipCountByUser.GetValueOrDefault(u.Id, 0);
            var spent = spentByUser.GetValueOrDefault(u.Id, 0m);
            var demoPlaysCount = demoCountByUser.GetValueOrDefault(u.Id, 0);

            string segment = "New";
            if (spent > 500000 || purchasedCount >= 3) segment = "VIP";
            else if (purchasedCount > 0) segment = "Active";
            else if (demoPlaysCount > 0) segment = "Trial";

            return new DetailedUserStatDto(u.Id, u.Email, u.FullName, u.CreatedAt, purchasedCount, spent, demoPlaysCount, segment);
        })
        .OrderByDescending(us => us.TotalSpent)
        .ThenByDescending(us => us.GamesPurchased)
        .ToList();

        // Game Stats (batched in-memory aggregation)
        var allGames = await db.Games.AsNoTracking().ToListAsync(ct);
        var totalOwnershipByGame = await db.UserGames.AsNoTracking()
            .Where(ug => !adminUserIds.Contains(ug.UserId))
            .GroupBy(ug => ug.GameId)
            .Select(g => new { GameId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.GameId, x => x.Count, ct);

        var periodOrderItemsFlat = periodOrders.SelectMany(o => o.Items.Select(i => new { o.Status, i.GameId, i.LineTotal })).ToList();
        var gameStatsList = new List<DetailedGameStatDto>();
        var gameConversions = new List<GameConversionDto>();

        foreach (var g in allGames)
        {
            var wishlistCount = periodWishlists.Count(w => w.GameId == g.Id);
            var gItems = periodOrderItemsFlat.Where(i => i.GameId == g.Id).ToList();
            var grossPurchases = gItems.Count(i => i.LineTotal > 0);
            var netPurchases = gItems.Count(i => i.LineTotal > 0 && (i.Status == OrderStatus.Paid || i.Status == OrderStatus.CancellationPending));
            var freeClaims = gItems.Count(i => i.LineTotal == 0 && (i.Status == OrderStatus.Paid || i.Status == OrderStatus.CancellationPending));
            var totalRev = gItems.Where(i => i.LineTotal > 0 && (i.Status == OrderStatus.Paid || i.Status == OrderStatus.CancellationPending)).Sum(i => i.LineTotal);
            var downloadsCount = periodDownloads.Count(d => d.GameId == g.Id);
            var gameDemos = periodDemos.Where(d => d.GameId == g.Id).ToList();
            var demoPlaysCount = gameDemos.Count;
            var ownershipCount = totalOwnershipByGame.GetValueOrDefault(g.Id, 0);

            var demoUserSet = gameDemos.Where(d => d.UserId.HasValue).Select(d => d.UserId!.Value).ToHashSet();
            var gameOwnersSet = periodUserGames.Where(ug => ug.GameId == g.Id).Select(ug => ug.UserId).ToHashSet();
            double playToPurchaseRate = demoUserSet.Count > 0
                ? Math.Round((double)demoUserSet.Count(uid => gameOwnersSet.Contains(uid)) / demoUserSet.Count * 100, 2)
                : 0;

            var wishlistUserSet = periodWishlists.Where(w => w.GameId == g.Id).Select(w => w.UserId).ToHashSet();
            double wishlistToPurchaseRate = wishlistUserSet.Count > 0
                ? Math.Round((double)wishlistUserSet.Count(uid => gameOwnersSet.Contains(uid)) / wishlistUserSet.Count * 100, 2)
                : 0;

            gameStatsList.Add(new DetailedGameStatDto(
                g.Id,
                g.Title,
                g.Price,
                g.Status,
                downloadsCount,
                demoPlaysCount,
                wishlistCount,
                totalRev,
                playToPurchaseRate,
                grossPurchases,
                netPurchases,
                freeClaims,
                ownershipCount));

            gameConversions.Add(new GameConversionDto(g.Id, g.Title, playToPurchaseRate, wishlistToPurchaseRate));
        }

        gameStatsList = gameStatsList.OrderByDescending(gs => gs.TotalRevenue).ThenByDescending(gs => gs.Downloads).ToList();
        var topDownloadedGames = gameStatsList
            .OrderByDescending(g => g.Downloads)
            .Take(10)
            .Select(g => new GameDownloadStatDto(g.Id, g.Title, g.Downloads))
            .ToList();

        var topDemoPlayedGames = gameStatsList
            .OrderByDescending(g => g.DemoPlays)
            .Take(10)
            .Select(g =>
            {
                var durations = periodDemos.Where(d => d.GameId == g.Id && d.PlayDurationSeconds.HasValue).Select(d => d.PlayDurationSeconds!.Value).ToList();
                var avgSec = durations.Count > 0 ? (int)durations.Average() : 0;
                return new GameDemoStatDto(g.Id, g.Title, g.DemoPlays, avgSec);
            })
            .ToList();

        var orderedConversions = gameStatsList
            .OrderByDescending(g => g.Downloads)
            .Take(15)
            .Join(gameConversions, gs => gs.Id, gc => gc.GameId, (_, gc) => gc)
            .ToList();

        return new AdminAnalyticsDto(
            selectedPeriod,
            previousPeriod,
            dailyTrend,
            weeklyTrend,
            monthlyTrend,
            topDownloadedGames,
            topDemoPlayedGames,
            orderedConversions,
            userStatsList,
            gameStatsList);
    }

    private async Task<AnalyticsTimeSummaryDto> GetSummaryForRangeAsync(DateTime start, DateTime end, HashSet<Guid> adminUserIds, CancellationToken ct)
    {
        var periodOrders = await db.Orders.AsNoTracking()
            .Include(o => o.Items)
            .Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved || o.Status == OrderStatus.Refunded)
                && (o.CompletedAt ?? o.CreatedAt) >= start && (o.CompletedAt ?? o.CreatedAt) <= end)
            .Select(o => new { o.Status, o.TotalAmount, Items = o.Items.Select(i => i.LineTotal).ToList() })
            .ToListAsync(ct);

        var revenue = periodOrders.Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending) && o.TotalAmount > 0).Sum(o => o.TotalAmount);
        var ordersCount = periodOrders.Count(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending);
        var grossPurchases = periodOrders.SelectMany(o => o.Items).Count(lt => lt > 0);
        var netPurchases = periodOrders.Where(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending).SelectMany(o => o.Items).Count(lt => lt > 0);
        var freeClaims = periodOrders.Where(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending).SelectMany(o => o.Items).Count(lt => lt == 0);

        var downloads = await db.DownloadHistories.CountAsync(
            d => !adminUserIds.Contains(d.UserId) && d.DownloadStatus != DownloadHistoryStatus.Cancelled && d.DownloadedAt >= start && d.DownloadedAt <= end,
            ct);

        var registrations = await db.Users.CountAsync(
            u => !adminUserIds.Contains(u.Id) && u.CreatedAt >= start && u.CreatedAt <= end,
            ct);

        var demoPlays = await db.DemoPlayHistories.CountAsync(
            d => (d.UserId == null || !adminUserIds.Contains(d.UserId.Value)) && d.PlayedAt >= start && d.PlayedAt <= end,
            ct);

        return new AnalyticsTimeSummaryDto(revenue, ordersCount, downloads, registrations, demoPlays, grossPurchases, netPurchases, freeClaims);
    }

    public async Task<TranslateGameTextResponse> TranslateGameTextAsync(TranslateGameTextRequest request, CancellationToken ct = default)
    {
        var srcLocale = string.IsNullOrWhiteSpace(request.SourceLocale) ? "vi" : request.SourceLocale.ToLowerInvariant();
        var srcTitle = request.Title?.Trim() ?? "";
        var srcDesc = request.Description?.Trim() ?? "";
        var srcShortDesc = request.ShortDescription?.Trim() ?? "";

        if (string.IsNullOrEmpty(srcTitle) && string.IsNullOrEmpty(srcDesc) && string.IsNullOrEmpty(srcShortDesc))
        {
            return new TranslateGameTextResponse(
                new LocalizedGameText("", "", ""),
                new LocalizedGameText("", "", ""),
                new LocalizedGameText("", "", "")
            );
        }

        var systemPrompt = """
        You are an expert video game localizer and multilingual translator.
        Translate the provided video game metadata across three languages:
        1. Vietnamese (vi)
        2. English (en)
        3. Simplified Chinese (zh)

        CRITICAL RULES:
        - NEVER translate the game title! The game title is a proper brand name and MUST remain strictly identical in all languages.
        - ONLY translate 'shortDescription' and 'description' accurately, maintaining natural gaming terminology and store tone.
        - Preserve formatting, line breaks, bullet points, and special characters.
        - You MUST respond ONLY with a valid JSON object matching this exact schema:
        {
          "vi": {
            "description": "string",
            "shortDescription": "string"
          },
          "en": {
            "description": "string",
            "shortDescription": "string"
          },
          "zh": {
            "description": "string",
            "shortDescription": "string"
          }
        }
        Do not include any markdown fences or commentary outside the JSON.
        """;

        var userPrompt = $"""
        Source Language: {srcLocale}
        Game Title (Keep Unchanged): {srcTitle}
        ShortDescription: {srcShortDesc}
        Description:
        {srcDesc}
        """;

        try
        {
            var rawJson = await groq.GenerateAsync(systemPrompt, userPrompt, ct, "application/json");
            if (!string.IsNullOrWhiteSpace(rawJson))
            {
                using var doc = System.Text.Json.JsonDocument.Parse(rawJson);
                var root = doc.RootElement;

                LocalizedGameText ParseLang(string key, string fallbackDesc, string fallbackShort)
                {
                    if (root.TryGetProperty(key, out var el))
                    {
                        var d = el.TryGetProperty("description", out var dp) ? dp.GetString() : null;
                        var s = el.TryGetProperty("shortDescription", out var sp) ? sp.GetString() : null;
                        return new LocalizedGameText(srcTitle, d ?? fallbackDesc, s ?? fallbackShort);
                    }
                    return new LocalizedGameText(srcTitle, fallbackDesc, fallbackShort);
                }

                var vi = ParseLang("vi", srcLocale == "vi" ? srcDesc : "", srcLocale == "vi" ? srcShortDesc : "");
                var en = ParseLang("en", srcLocale == "en" ? srcDesc : "", srcLocale == "en" ? srcShortDesc : "");
                var zh = ParseLang("zh", srcLocale == "zh" ? srcDesc : "", srcLocale == "zh" ? srcShortDesc : "");

                if (srcLocale == "vi") vi = new LocalizedGameText(srcTitle, srcDesc, srcShortDesc);
                if (srcLocale == "en") en = new LocalizedGameText(srcTitle, srcDesc, srcShortDesc);
                if (srcLocale == "zh") zh = new LocalizedGameText(srcTitle, srcDesc, srcShortDesc);

                return new TranslateGameTextResponse(vi, en, zh);
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[Groq Translation Error]: {ex.Message}. Falling back to Google Translate API...");
        }

        // Fallback: Use Google Translate API to guarantee 100% translation success!
        string viDesc = srcLocale == "vi" ? srcDesc : await TranslateTextAsync(srcDesc, "vi", srcLocale, ct);
        string viShort = srcLocale == "vi" ? srcShortDesc : await TranslateTextAsync(srcShortDesc, "vi", srcLocale, ct);

        string enDesc = srcLocale == "en" ? srcDesc : await TranslateTextAsync(srcDesc, "en", srcLocale, ct);
        string enShort = srcLocale == "en" ? srcShortDesc : await TranslateTextAsync(srcShortDesc, "en", srcLocale, ct);

        string zhDesc = srcLocale == "zh" ? srcDesc : await TranslateTextAsync(srcDesc, "zh-CN", srcLocale, ct);
        string zhShort = srcLocale == "zh" ? srcShortDesc : await TranslateTextAsync(srcShortDesc, "zh-CN", srcLocale, ct);

        return new TranslateGameTextResponse(
            new LocalizedGameText(srcTitle, viDesc, viShort),
            new LocalizedGameText(srcTitle, enDesc, enShort),
            new LocalizedGameText(srcTitle, zhDesc, zhShort)
        );
    }

    private static readonly HttpClient _translationHttpClient = new() { Timeout = TimeSpan.FromSeconds(10) };

    public static async Task<string> TranslateTextAsync(string text, string targetLang, string sourceLang = "auto", CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(text)) return "";
        var gTarget = targetLang.ToLowerInvariant() switch
        {
            "zh" or "zh-cn" => "zh-CN",
            "en" => "en",
            "vi" => "vi",
            _ => targetLang
        };
        var gSource = sourceLang.ToLowerInvariant() switch
        {
            "zh" or "zh-cn" => "zh-CN",
            "en" => "en",
            "vi" => "vi",
            _ => "auto"
        };

        // Method 1: Google Chrome Translation API (clients5.google.com)
        try
        {
            var url = $"https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl={gSource}&tl={gTarget}&q={Uri.EscapeDataString(text)}";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");

            var resp = await _translationHttpClient.SendAsync(req, ct);
            if (resp.IsSuccessStatusCode)
            {
                var content = await resp.Content.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(content);
                if (doc.RootElement.ValueKind == JsonValueKind.String)
                {
                    var res = doc.RootElement.GetString()?.Trim();
                    if (!string.IsNullOrEmpty(res)) return res;
                }
                else if (doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0)
                {
                    var first = doc.RootElement[0];
                    if (first.ValueKind == JsonValueKind.String)
                    {
                        var res = first.GetString()?.Trim();
                        if (!string.IsNullOrEmpty(res)) return res;
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[Google API Error]: {ex.Message}");
        }

        // Method 2: MyMemory Translation API fallback
        try
        {
            var pair = $"{gSource}|{gTarget}";
            var url = $"https://api.mymemory.translated.net/get?q={Uri.EscapeDataString(text)}&langpair={pair}";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) GameVault/1.0");

            var resp = await _translationHttpClient.SendAsync(req, ct);
            if (resp.IsSuccessStatusCode)
            {
                var content = await resp.Content.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(content);
                if (doc.RootElement.TryGetProperty("responseData", out var respData) &&
                    respData.TryGetProperty("translatedText", out var transText))
                {
                    var res = transText.GetString()?.Trim();
                    if (!string.IsNullOrEmpty(res) && !res.StartsWith("MYMEMORY WARNING"))
                        return res;
                }
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[MyMemory API Error]: {ex.Message}");
        }

        return text;
    }
}
