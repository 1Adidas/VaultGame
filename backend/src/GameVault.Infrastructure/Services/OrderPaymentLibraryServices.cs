using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using GameVault.Application.Common;
using GameVault.Application.DTOs;
using GameVault.Application.Interfaces;
using GameVault.Domain.Entities;
using GameVault.Domain.Enums;
using GameVault.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using QRCoder;

namespace GameVault.Infrastructure.Services;

internal static class OrderLockRegistry
{
    private static readonly ConcurrentDictionary<Guid, SemaphoreSlim> Locks = new();
    public static SemaphoreSlim GetLock(Guid orderId) => Locks.GetOrAdd(orderId, _ => new SemaphoreSlim(1, 1));
}

public class OrderService(AppDbContext db, IEmailService email, INotificationService notificationService, IConfiguration? config = null, ILogger<OrderService>? logger = null) : IOrderService
{
    public async Task<OrderDto> CreateAsync(Guid userId, CreateOrderRequest request, CancellationToken ct = default)
    {
        var distinctIds = request.GameIds.Distinct().ToList();
        if (distinctIds.Count == 0) throw new AppException("ORDER_EMPTY", "No games selected", 400);

        var games = await db.Games
            .Where(g => distinctIds.Contains(g.Id) && g.Status == GameStatus.Published && !g.IsDistributionRevoked)
            .ToListAsync(ct);
        if (games.Count != distinctIds.Count)
            throw new AppException("GAME_NOT_FOUND", "Một hoặc nhiều trò chơi không tồn tại hoặc đã ngừng phát hành.", 404);

        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("UNAUTHORIZED", "User not found", 401);
        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa.", 403);

        var maxRequiredAge = games.Max(g => g.MinAge);
        if (maxRequiredAge > 0)
        {
            if (!user.DateOfBirth.HasValue)
            {
                throw new AppException(
                    "AGE_VERIFICATION_REQUIRED",
                    $"Trò chơi yêu cầu độ tuổi tối thiểu {maxRequiredAge}+. Vui lòng cập nhật ngày sinh trong Hồ sơ trước khi đặt hàng.",
                    400);
            }

            var today = DateOnly.FromDateTime(DateTime.UtcNow);
            var dob = user.DateOfBirth.Value;
            var age = today.Year - dob.Year;
            if (dob > today.AddYears(-age)) age--;
            if (age < maxRequiredAge)
            {
                throw new AppException(
                    "AGE_RESTRICTION",
                    $"Tài khoản của bạn ({age} tuổi) chưa đủ độ tuổi tối thiểu ({maxRequiredAge}+) để sở hữu trò chơi này.",
                    403);
            }
        }

        foreach (var gid in distinctIds)
            if (await db.UserGames.AnyAsync(ug => ug.UserId == userId && ug.GameId == gid, ct))
                throw new AppException("ALREADY_OWNED", "You already own one of these games", 409);

        decimal expectedTotal = games.Sum(g => g.DiscountPrice ?? g.Price);

        var pendingOrders = await db.Orders
            .Include(o => o.Items)
            .Include(o => o.Payment)
            .Include(o => o.CancellationRequests)
            .Where(o => o.UserId == userId && o.Status == OrderStatus.Pending)
            .OrderByDescending(o => o.CreatedAt)
            .ToListAsync(ct);

        var requestedSet = distinctIds.ToHashSet();
        var matchingPending = pendingOrders.FirstOrDefault(o =>
            o.Items.Count == requestedSet.Count &&
            o.Items.All(i => requestedSet.Contains(i.GameId)));

        var orderExpiryMinutes = int.TryParse(config?["SePay:PaymentExpiryMinutes"], out var parsedOrderExp) && parsedOrderExp > 0 ? parsedOrderExp : 15;
        if (matchingPending is not null)
        {
            var isPaymentExpired = (matchingPending.Payment is not null &&
                (matchingPending.Payment.Status == PaymentStatus.Expired ||
                 (matchingPending.Payment.ExpiresAt.HasValue && matchingPending.Payment.ExpiresAt.Value <= DateTime.UtcNow)))
                || (matchingPending.Payment is null && matchingPending.CreatedAt.AddMinutes(orderExpiryMinutes) <= DateTime.UtcNow);

            if (isPaymentExpired)
            {
                matchingPending.Status = OrderStatus.Expired;
                if (matchingPending.Payment is not null)
                {
                    matchingPending.Payment.Status = PaymentStatus.Expired;
                }
                matchingPending.UpdatedAt = DateTime.UtcNow;
            }
            else if (matchingPending.TotalAmount == expectedTotal)
            {
                return MapOrder(matchingPending, games);
            }
            else
            {
                matchingPending.Status = OrderStatus.Cancelled;
                matchingPending.CancelReason = "Giá sản phẩm đã thay đổi, tự động tạo đơn hàng mới.";
                matchingPending.UpdatedAt = DateTime.UtcNow;
            }
        }

        var order = new Order
        {
            UserId = userId,
            OrderCode = "GV" + Guid.NewGuid().ToString("n")[..8].ToUpper(),
            Status = OrderStatus.Pending,
            Currency = "VND"
        };
        decimal sub = 0;
        foreach (var game in games)
        {
            var price = game.DiscountPrice ?? game.Price;
            order.Items.Add(new OrderItem { GameId = game.Id, UnitPrice = game.Price, DiscountPrice = game.DiscountPrice, Quantity = 1, LineTotal = price });
            sub += price;
        }
        order.SubTotal = sub;
        order.TotalAmount = sub - order.DiscountAmount;

        if (order.TotalAmount == 0)
        {
            order.Status = OrderStatus.Paid;
            order.CompletedAt = DateTime.UtcNow;

            var previouslyClaimedGameIds = await db.OrderItems.AsNoTracking()
                .Where(oi => distinctIds.Contains(oi.GameId)
                             && oi.Order.UserId == userId
                             && oi.Order.Status == OrderStatus.Paid)
                .Select(oi => oi.GameId)
                .Distinct()
                .ToHashSetAsync(ct);

            foreach (var item in order.Items)
            {
                if (!await db.UserGames.AnyAsync(ug => ug.UserId == userId && ug.GameId == item.GameId, ct))
                {
                    db.UserGames.Add(new UserGame { UserId = userId, GameId = item.GameId, OrderId = order.Id });
                }
                var claimedGame = games.FirstOrDefault(g => g.Id == item.GameId);
                if (claimedGame != null && !previouslyClaimedGameIds.Contains(item.GameId))
                {
                    claimedGame.FreeClaimCount++;
                }
            }

            await CancelConflictingPendingOrdersAsync(db, userId, order.Id, order.OrderCode, distinctIds, ct);
        }

        db.Orders.Add(order);
        await db.SaveChangesAsync(ct);

        if (order.Status == OrderStatus.Paid && order.TotalAmount == 0)
        {
            await notificationService.CreateAsync(
                userId,
                NotificationType.OrderPaid,
                "Nhận game thành công / Game claimed",
                $"Đơn hàng #{order.OrderCode} (0đ) đã được kích hoạt thành công. Trò chơi đã có sẵn trong Thư viện của bạn.",
                order.Id,
                "Order",
                null,
                ct);

            try
            {
                var receiptItems = order.Items.Select(i => (
                    Title: games.FirstOrDefault(g => g.Id == i.GameId)?.Title ?? "Trò chơi",
                    LineTotal: i.LineTotal));

                var receiptBody = EmailTemplateBuilder.BuildReceiptEmail(
                    categoryLabel: "XÁC NHẬN NHẬN GAME MIỄN PHÍ",
                    fullName: user.FullName,
                    introParagraph: $"Cảm ơn bạn đã nhận trò chơi miễn phí tại GameVault. Đơn hàng #{order.OrderCode} đã được kích hoạt vào Thư viện của bạn.",
                    orderCode: order.OrderCode,
                    issuedAtUtc: order.CompletedAt ?? DateTime.UtcNow,
                    items: receiptItems,
                    totalAmount: order.TotalAmount,
                    currency: order.Currency,
                    closingParagraph: "Trò chơi đã có sẵn trong Thư viện của bạn. Hãy mở GameVault Launcher để cài đặt và trải nghiệm.");

                _ = email.TrySendAsync(user.Email, $"GameVault - Xác nhận nhận trò chơi miễn phí #{order.OrderCode}", receiptBody, CancellationToken.None);
            }
            catch (Exception ex)
            {
                logger?.LogWarning(ex, "Failed to send free-game receipt email for order {OrderCode}", order.OrderCode);
            }
        }

        var (eligible, reason) = EvaluateRefundEligibility(order, [], []);
        return MapOrder(order, games, eligible, reason);
    }

    public async Task<IReadOnlyList<OrderDto>> GetByUserAsync(Guid userId, CancellationToken ct = default)
    {
        var orders = await db.Orders.AsNoTracking()
            .Include(o => o.Items).ThenInclude(i => i.Game).ThenInclude(g => g.Images)
            .Include(o => o.CancellationRequests)
            .Where(o => o.UserId == userId)
            .OrderByDescending(o => o.CreatedAt)
            .ToListAsync(ct);

        var usedOwnerships = await db.UserGames.AsNoTracking()
            .Where(ug => ug.UserId == userId && (ug.LastDownloadAt != null || ug.LastPlayedAt != null || ug.PlayTimeMinutes > 0))
            .Select(ug => new { ug.OrderId, ug.GameId })
            .ToListAsync(ct);

        var activeDownloadCutoff = DateTime.UtcNow.AddMinutes(-30);
        var completedDownloads = await db.DownloadHistories.AsNoTracking()
            .Where(dh => dh.UserId == userId && (dh.DownloadStatus == DownloadHistoryStatus.Completed || (dh.DownloadStatus == DownloadHistoryStatus.Downloading && dh.DownloadedAt >= activeDownloadCutoff)))
            .Select(dh => new { dh.GameId, dh.DownloadedAt })
            .ToListAsync(ct);

        return orders.Select(o =>
        {
            var (eligible, reason) = EvaluateRefundEligibility(o, usedOwnerships.Select(u => (u.OrderId, u.GameId)), completedDownloads.Select(d => (d.GameId, d.DownloadedAt)));
            return MapOrder(o, o.Items.Select(i => i.Game).ToList(), eligible, reason);
        }).ToList();
    }

    public async Task<OrderDto?> GetByIdAsync(Guid userId, Guid orderId, CancellationToken ct = default)
    {
        var order = await db.Orders.AsNoTracking()
            .Include(o => o.Items).ThenInclude(i => i.Game).ThenInclude(g => g.Images)
            .Include(o => o.CancellationRequests)
            .FirstOrDefaultAsync(o => o.Id == orderId && o.UserId == userId, ct);
        if (order is null) return null;

        var usedOwnerships = await db.UserGames.AsNoTracking()
            .Where(ug => ug.UserId == userId && (ug.LastDownloadAt != null || ug.LastPlayedAt != null || ug.PlayTimeMinutes > 0))
            .Select(ug => new { ug.OrderId, ug.GameId })
            .ToListAsync(ct);

        var activeDownloadCutoff = DateTime.UtcNow.AddMinutes(-30);
        var completedDownloads = await db.DownloadHistories.AsNoTracking()
            .Where(dh => dh.UserId == userId && (dh.DownloadStatus == DownloadHistoryStatus.Completed || (dh.DownloadStatus == DownloadHistoryStatus.Downloading && dh.DownloadedAt >= activeDownloadCutoff)))
            .Select(dh => new { dh.GameId, dh.DownloadedAt })
            .ToListAsync(ct);

        var (eligible, reason) = EvaluateRefundEligibility(order, usedOwnerships.Select(u => (u.OrderId, u.GameId)), completedDownloads.Select(d => (d.GameId, d.DownloadedAt)));
        return MapOrder(order, order.Items.Select(i => i.Game).ToList(), eligible, reason);
    }

    public async Task ResendReceiptEmailAsync(Guid userId, Guid orderId, CancellationToken ct = default)
    {
        var order = await db.Orders
            .Include(o => o.Items).ThenInclude(i => i.Game)
            .FirstOrDefaultAsync(o => o.Id == orderId && o.UserId == userId && o.Status == OrderStatus.Paid, ct)
            ?? throw new AppException("ORDER_NOT_FOUND", "Paid order not found", 404);

        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("USER_NOT_FOUND", "User not found", 404);

        var receiptBody = EmailTemplateBuilder.BuildReceiptEmail(
            categoryLabel: "HÓA ĐƠN ĐIỆN TỬ",
            fullName: user.FullName,
            introParagraph: $"Đây là bản sao hóa đơn điện tử cho đơn hàng #{order.OrderCode} của bạn.",
            orderCode: order.OrderCode,
            issuedAtUtc: order.CompletedAt ?? order.CreatedAt,
            items: order.Items.Select(i => (i.Game?.Title ?? "Trò chơi", i.LineTotal)),
            totalAmount: order.TotalAmount,
            currency: order.Currency,
            closingParagraph: "Bản quyền trò chơi đã có sẵn trong Thư viện của bạn. Bạn có thể cài đặt và khởi chạy qua GameVault Launcher.");

        var (sent, sendError) = await email.TrySendAsync(user.Email, $"GameVault - Hóa đơn điện tử đơn hàng #{order.OrderCode}", receiptBody, ct);
        if (!sent)
        {
            throw new AppException("EMAIL_SEND_FAILED", sendError ?? "Không thể gửi email hóa đơn lúc này.", 502);
        }
    }

    public async Task RequestCancellationAsync(Guid userId, Guid orderId, RequestCancellationRequest request, CancellationToken ct = default)
    {
        const int maxAttempts = 3;
        var reason = (request.Reason ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(reason))
            throw new AppException("REASON_REQUIRED", "Vui lòng nhập lý do yêu cầu hoàn tiền.", 400);
        if (reason.Length < 10)
            throw new AppException("REASON_TOO_SHORT", "Vui lòng nhập lý do hoàn tiền rõ ràng (tối thiểu 10 ký tự).", 400);

        var bankName = string.IsNullOrWhiteSpace(request.BankName) ? null : request.BankName.Trim();
        var bankAccountNumber = string.IsNullOrWhiteSpace(request.BankAccountNumber) ? null : request.BankAccountNumber.Trim();
        var bankAccountHolder = string.IsNullOrWhiteSpace(request.BankAccountHolder) ? null : request.BankAccountHolder.Trim();

        if (bankName is not null && bankName.Length < 2)
            throw new AppException("INVALID_BANK_NAME", "Tên ngân hàng nhận tiền hoàn không hợp lệ.", 400);
        if (bankAccountNumber is not null && !System.Text.RegularExpressions.Regex.IsMatch(bankAccountNumber, @"^\d{6,20}$"))
            throw new AppException("INVALID_BANK_ACCOUNT", "Số tài khoản ngân hàng phải gồm 6–20 chữ số.", 400);
        if (bankAccountHolder is not null && (bankAccountHolder.Length < 4 || bankAccountHolder.Any(char.IsDigit)))
            throw new AppException("INVALID_BANK_HOLDER", "Tên chủ tài khoản không hợp lệ (tối thiểu 4 ký tự, không chứa số).", 400);

        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
            var order = await db.Orders
                .Include(o => o.Items).ThenInclude(i => i.Game)
                .FirstOrDefaultAsync(o => o.Id == orderId && o.UserId == userId, ct)
                ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

            if (order.TotalAmount <= 0)
                throw new AppException("FREE_ORDER_NOT_REFUNDABLE", "Đơn hàng miễn phí 0đ không hỗ trợ yêu cầu hoàn tiền.", 400);

            if (order.Status == OrderStatus.CancellationPending)
                throw new AppException("CANCELLATION_ALREADY_PENDING", "Đơn hàng đang có yêu cầu hoàn tiền chờ xử lý.", 400);

            if (order.Status is OrderStatus.CancellationApproved or OrderStatus.Refunded)
                throw new AppException("ORDER_ALREADY_APPROVED_FOR_REFUND", "Đơn hàng này đã được duyệt hoặc hoàn tiền trước đó.", 400);

            if (order.Status == OrderStatus.Pending)
                throw new AppException("ORDER_USE_DIRECT_CANCEL", "Đơn hàng chưa thanh toán, vui lòng hủy đơn trực tiếp.", 400);

            if (order.Status != OrderStatus.Paid)
                throw new AppException("ORDER_NOT_REFUNDABLE", "Trạng thái đơn hàng hiện tại không thể gửi yêu cầu hoàn tiền.", 400);

            var existingAttempts = await db.OrderCancellationRequests.CountAsync(r => r.OrderId == orderId, ct);
            if (existingAttempts >= maxAttempts)
                throw new AppException("CANCELLATION_LIMIT_EXCEEDED", $"Đơn hàng này đã đạt giới hạn tối đa {maxAttempts} lần gửi yêu cầu hoàn tiền.", 400);

            var paidBaseline = order.CompletedAt ?? order.CreatedAt;
            if ((DateTime.UtcNow - paidBaseline).TotalDays > 14)
            {
                throw new AppException("REFUND_TIME_EXCEEDED", "Yêu cầu hoàn tiền thất bại vì đã quá thời hạn 14 ngày kể từ khi thanh toán.", 400);
            }

            var itemGameIds = order.Items.Select(oi => oi.GameId).ToList();
            var hasUsedViaOwnership = await db.UserGames.AnyAsync(ug =>
                ug.UserId == userId &&
                itemGameIds.Contains(ug.GameId) &&
                ug.OrderId == orderId &&
                (ug.LastDownloadAt != null || ug.LastPlayedAt != null || ug.PlayTimeMinutes > 0),
                ct);

            var activeDownloadCutoff = DateTime.UtcNow.AddMinutes(-30);
            var hasCompletedDownloadViaHistory = await db.DownloadHistories.AnyAsync(dh =>
                dh.UserId == userId &&
                itemGameIds.Contains(dh.GameId) &&
                dh.DownloadedAt >= paidBaseline &&
                (dh.DownloadStatus == DownloadHistoryStatus.Completed ||
                 (dh.DownloadStatus == DownloadHistoryStatus.Downloading && dh.DownloadedAt >= activeDownloadCutoff)),
                ct);

            if (hasUsedViaOwnership || hasCompletedDownloadViaHistory)
            {
                throw new AppException("REFUND_GAME_DOWNLOADED", "Yêu cầu hoàn tiền thất bại vì bạn đã tải xuống hoặc khởi chạy trò chơi trong đơn hàng này.", 400);
            }

            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, ct)
                ?? throw new AppException("USER_NOT_FOUND", "User not found", 404);

            var evidenceUrl = string.IsNullOrWhiteSpace(request.EvidenceImageUrl) ? null : request.EvidenceImageUrl.Trim();
            if (evidenceUrl is not null && evidenceUrl.Length > 500)
                evidenceUrl = evidenceUrl[..500];

            db.OrderCancellationRequests.Add(new OrderCancellationRequest
            {
                OrderId = order.Id,
                UserId = userId,
                Reason = reason,
                RefundBankName = bankName,
                RefundAccountNumber = bankAccountNumber,
                RefundAccountHolder = bankAccountHolder,
                EvidenceImageUrl = evidenceUrl,
                Status = CancellationRequestStatus.Pending,
                CreatedAt = DateTime.UtcNow
            });

            order.Status = OrderStatus.CancellationPending;
            order.CancelReason = reason;
            order.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);

            var gameList = string.Join(", ", order.Items.Select(i => i.Game?.Title ?? "Game"));
            var adminUserIds = await db.Users
                .Where(u => u.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
                .Select(u => u.Id)
                .ToListAsync(ct);

            var bankSummary = !string.IsNullOrWhiteSpace(bankAccountNumber)
                ? $"\nTài khoản nhận hoàn: {bankName ?? "Ngân hàng"} - {bankAccountNumber} ({bankAccountHolder ?? user.FullName})"
                : string.Empty;

            var adminTitle = $"Yêu cầu hoàn tiền #{order.OrderCode} (Lần {existingAttempts + 1}/{maxAttempts})";
            var adminMessage = $"Khách hàng {user.FullName} ({user.Email}) yêu cầu hoàn tiền đơn hàng #{order.OrderCode}.\n" +
                               $"Tổng tiền: {order.TotalAmount:N0} {order.Currency}\n" +
                               $"Game: {gameList}\n" +
                               $"Lý do: {reason}{bankSummary}";

            foreach (var adminId in adminUserIds)
            {
                await notificationService.CreateAsync(
                    adminId,
                    NotificationType.CancellationRequest,
                    adminTitle,
                    adminMessage,
                    order.Id,
                    "Order",
                    null,
                    ct);
            }

            await notificationService.CreateAsync(
                userId,
                NotificationType.System,
                $"Đã gửi yêu cầu hoàn tiền #{order.OrderCode}",
                $"Yêu cầu hoàn tiền đơn hàng #{order.OrderCode} của bạn (lần {existingAttempts + 1}/{maxAttempts}) đang được Admin xem xét.",
                order.Id,
                "Order",
                null,
                ct);
        }
        finally
        {
            orderLock.Release();
        }
    }

    public async Task SubmitRefundBankInfoAsync(Guid userId, Guid orderId, SubmitRefundBankInfoRequest request, CancellationToken ct = default)
    {
        var bankName = request.BankName?.Trim();
        var accNumber = request.AccountNumber?.Trim();
        var accHolder = request.AccountHolder?.Trim();

        if (string.IsNullOrWhiteSpace(bankName) || string.IsNullOrWhiteSpace(accNumber) || string.IsNullOrWhiteSpace(accHolder))
            throw new AppException("BANK_INFO_REQUIRED", "Vui lòng nhập đầy đủ ngân hàng, số tài khoản và tên chủ tài khoản.", 400);

        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
            var order = await db.Orders
                .Include(o => o.CancellationRequests)
                .FirstOrDefaultAsync(o => o.Id == orderId && o.UserId == userId, ct)
                ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

            if (order.Status != OrderStatus.CancellationApproved)
                throw new AppException("ORDER_NOT_AWAITING_BANK", "Đơn hàng không ở trạng thái chờ hoàn tiền.", 400);

            var req = order.CancellationRequests
                .Where(r => r.Status == CancellationRequestStatus.AwaitingBankInfo || r.Status == CancellationRequestStatus.Approved)
                .OrderByDescending(r => r.CreatedAt)
                .FirstOrDefault()
                ?? throw new AppException("REFUND_REQUEST_NOT_FOUND", "Không tìm thấy yêu cầu hoàn tiền.", 404);

            req.RefundBankName = bankName;
            req.RefundAccountNumber = accNumber;
            req.RefundAccountHolder = accHolder.ToUpperInvariant();
            if (req.Status == CancellationRequestStatus.AwaitingBankInfo)
            {
                req.Status = CancellationRequestStatus.Approved;
            }
            order.UpdatedAt = DateTime.UtcNow;

            await db.SaveChangesAsync(ct);

            var adminIds = await db.Users
                .Where(u => u.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
                .Select(u => u.Id)
                .ToListAsync(ct);

            foreach (var adminId in adminIds)
            {
                await notificationService.CreateAsync(
                    adminId,
                    NotificationType.CancellationApproved,
                    $"Khách đã bổ sung TK hoàn tiền #{order.OrderCode}",
                    $"Khách hàng đã cập nhật thông tin tài khoản ({bankName} - {accNumber}) cho đơn hàng #{order.OrderCode}. Sẵn sàng chuyển khoản hoàn tiền.",
                    order.Id,
                    "Order",
                    null,
                    ct);
            }
        }
        finally
        {
            orderLock.Release();
        }
    }

    public async Task CancelPendingOrderAsync(Guid userId, Guid orderId, CancellationToken ct = default)
    {
        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
            var order = await db.Orders.Include(o => o.Payment).FirstOrDefaultAsync(o => o.Id == orderId && o.UserId == userId, ct)
                ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

            if (order.Status != OrderStatus.Pending)
                throw new AppException("ORDER_NOT_PENDING", "Only pending orders can be cancelled directly", 400);

            order.Status = OrderStatus.Cancelled;
            order.UpdatedAt = DateTime.UtcNow;
            if (order.Payment is not null && order.Payment.Status == PaymentStatus.Pending)
            {
                order.Payment.Status = PaymentStatus.Failed;
            }

            await db.SaveChangesAsync(ct);
        }
        finally
        {
            orderLock.Release();
        }
    }

    private static (bool Eligible, string? ReasonCode) EvaluateRefundEligibility(
        Order o,
        IEnumerable<(Guid? OrderId, Guid GameId)> usedOwnerships,
        IEnumerable<(Guid GameId, DateTime DownloadedAt)> completedDownloads)
    {
        if (o.Status != OrderStatus.Paid)
            return (false, o.Status == OrderStatus.Pending ? null : "ORDER_NOT_REFUNDABLE");
        if (o.TotalAmount <= 0)
            return (false, "FREE_ORDER_NOT_REFUNDABLE");
        if ((o.CancellationRequests?.Count ?? 0) >= 3)
            return (false, "CANCELLATION_LIMIT_EXCEEDED");

        var paidBaseline = o.CompletedAt ?? o.CreatedAt;
        if ((DateTime.UtcNow - paidBaseline).TotalDays > 14)
            return (false, "REFUND_TIME_EXCEEDED");

        var gameIds = o.Items.Select(i => i.GameId).ToHashSet();
        var usedViaOwnership = usedOwnerships.Any(u => u.OrderId == o.Id && gameIds.Contains(u.GameId));
        var usedViaDownload = completedDownloads.Any(d => gameIds.Contains(d.GameId) && d.DownloadedAt >= paidBaseline);
        if (usedViaOwnership || usedViaDownload)
            return (false, "REFUND_GAME_DOWNLOADED");

        return (true, null);
    }

    internal static OrderDto MapOrder(Order o, List<Game> games, bool isRefundEligible = true, string? refundIneligibleReason = null) => new(
        o.Id, o.OrderCode, o.Status, o.TotalAmount, o.Currency, o.CreatedAt,
        o.Items.Select(i => {
            var g = i.Game ?? games.FirstOrDefault(x => x.Id == i.GameId);
            var coverUrl = g?.Images?.OrderBy(img => img.SortOrder).FirstOrDefault(img => img.IsPrimary)?.Url
                ?? g?.Images?.OrderBy(img => img.SortOrder).FirstOrDefault()?.Url;
            return new OrderItemDto(i.GameId, g?.Title ?? "Unknown", g?.Slug ?? "", coverUrl, i.UnitPrice, i.LineTotal);
        }).ToList(),
        o.CancelReason,
        o.AdminNote,
        o.CompletedAt,
        o.RefundMethod,
        o.RefundReference,
        o.RefundedAt,
        o.CancellationRequests?
            .OrderByDescending(r => r.CreatedAt)
            .Select(r => new OrderCancellationRequestDto(
                r.Id, r.Status, r.Reason, r.AdminNote, r.RefundMethod, r.RefundReference,
                r.CreatedAt, r.ReviewedAt, r.RefundedAt,
                r.RefundBankName, r.RefundAccountNumber, r.RefundAccountHolder,
                r.EvidenceImageUrl, r.RefundReceiptImageUrl,
                r.Source, r.GameId, r.RefundAmount))
            .ToList(),
        3,
        isRefundEligible,
        refundIneligibleReason,
        o.RefundReceiptImageUrl);

    internal static async Task CancelConflictingPendingOrdersAsync(
        AppDbContext db,
        Guid userId,
        Guid settledOrderId,
        string settledOrderCode,
        IReadOnlyCollection<Guid> acquiredGameIds,
        CancellationToken ct)
    {
        if (acquiredGameIds.Count == 0) return;

        var conflictingOrders = await db.Orders
            .Include(o => o.Payment)
            .Where(o => o.UserId == userId
                && o.Id != settledOrderId
                && o.Status == OrderStatus.Pending
                && o.Items.Any(i => acquiredGameIds.Contains(i.GameId)))
            .ToListAsync(ct);

        var now = DateTime.UtcNow;
        foreach (var stale in conflictingOrders)
        {
            stale.Status = OrderStatus.Cancelled;
            stale.CancelReason = $"Một hoặc nhiều trò chơi trong đơn đã được kích hoạt qua đơn hàng #{settledOrderCode}.";
            stale.UpdatedAt = now;
            if (stale.Payment is not null && stale.Payment.Status == PaymentStatus.Pending)
            {
                stale.Payment.Status = PaymentStatus.Failed;
            }
        }
    }
}

public class SePaySimulatorService(IConfiguration config)
{
    private string GetConfigOrFallback(string key, string fallback)
    {
        var value = config[key];
        if (string.IsNullOrWhiteSpace(value)
            || value.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase)
            || value.StartsWith("YOUR ", StringComparison.OrdinalIgnoreCase))
            return fallback;
        return value.Trim();
    }

    private string? GetConfiguredWebhookSecret()
    {
        var secret = config["SePay:WebhookSecret"];
        if (string.IsNullOrWhiteSpace(secret)
            || secret.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase)
            || secret.StartsWith("YOUR ", StringComparison.OrdinalIgnoreCase))
            return null;
        return secret.Trim();
    }

    public bool IsWebhookSecretConfigured => GetConfiguredWebhookSecret() is not null;

    public string BuildQrContent(string orderCode, decimal amount)
    {
        var bank = GetConfigOrFallback("SePay:BankCode", "970422");
        var account = GetConfigOrFallback("SePay:AccountNumber", "0123456789");
        return $"{bank}|{account}|{(long)amount}|{orderCode}";
    }

    public string BuildQrImageUrl(string orderCode, decimal amount)
    {
        var bank = GetConfigOrFallback("SePay:BankCode", "970422");
        var account = GetConfigOrFallback("SePay:AccountNumber", "0123456789");
        var accountName = GetConfigOrFallback("SePay:AccountName", "GAME VAULT");
        return $"https://img.vietqr.io/image/{bank}-{account}-qr_only.png?amount={(long)amount}&addInfo={orderCode}&accountName={Uri.EscapeDataString(accountName)}";
    }

    public string GenerateQrImageBase64(string content)
    {
        using var gen = new QRCodeGenerator();
        using var data = gen.CreateQrCode(content, QRCodeGenerator.ECCLevel.Q);
        var png = new PngByteQRCode(data);
        return $"data:image/png;base64,{Convert.ToBase64String(png.GetGraphic(10))}";
    }

    public string ComputeSignature(string transactionId, string orderCode, decimal amount, long timestamp)
    {
        var secret = GetConfiguredWebhookSecret();
        if (secret is null) return string.Empty;
        var payload = $"{transactionId}|{orderCode}|{amount}|{timestamp}";
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
        return Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload))).ToLowerInvariant();
    }

    public bool VerifySignature(SePayWebhookPayload payload)
    {
        if (!IsWebhookSecretConfigured || string.IsNullOrWhiteSpace(payload.Signature))
            return false;
        var expected = ComputeSignature(payload.TransactionId, payload.OrderCode, payload.Amount, payload.Timestamp);
        if (string.IsNullOrEmpty(expected)) return false;
        var expectedBytes = Encoding.UTF8.GetBytes(expected.ToLowerInvariant());
        var providedBytes = Encoding.UTF8.GetBytes(payload.Signature.Trim().ToLowerInvariant());
        return expectedBytes.Length == providedBytes.Length &&
               CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes);
    }

    public bool VerifyApiKey(string? authorizationHeader)
    {
        var secret = GetConfiguredWebhookSecret();
        if (secret is null || string.IsNullOrWhiteSpace(authorizationHeader))
            return false;

        var trimmed = authorizationHeader.Trim();
        string? providedKey = null;
        if (trimmed.StartsWith("Apikey ", StringComparison.OrdinalIgnoreCase))
            providedKey = trimmed.Substring(7).Trim();
        else if (trimmed.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            providedKey = trimmed.Substring(7).Trim();

        if (string.IsNullOrEmpty(providedKey))
            return false;

        var expectedBytes = Encoding.UTF8.GetBytes(secret);
        var providedBytes = Encoding.UTF8.GetBytes(providedKey);
        return expectedBytes.Length == providedBytes.Length &&
               CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes);
    }

    public bool VerifySePayWebhookSignature(string rawBody, string signatureHeader, string timestampHeader)
    {
        var secret = GetConfiguredWebhookSecret();
        if (secret is null || string.IsNullOrWhiteSpace(signatureHeader))
            return false;

        var providedHash = signatureHeader.StartsWith("sha256=", StringComparison.OrdinalIgnoreCase)
            ? signatureHeader.Substring(7).Trim()
            : signatureHeader.Trim();

        var message = string.IsNullOrWhiteSpace(timestampHeader)
            ? rawBody
            : $"{timestampHeader}.{rawBody}";

        var keyBytes = Encoding.UTF8.GetBytes(secret);
        var messageBytes = Encoding.UTF8.GetBytes(message);

        using var hmac = new HMACSHA256(keyBytes);
        var hashBytes = hmac.ComputeHash(messageBytes);
        var computedHash = Convert.ToHexString(hashBytes).ToLowerInvariant();

        var expectedBytes = Encoding.UTF8.GetBytes(computedHash);
        var providedBytes = Encoding.UTF8.GetBytes(providedHash.ToLowerInvariant());
        return expectedBytes.Length == providedBytes.Length &&
               CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes);
    }
}

public class PaymentService(AppDbContext db, SePaySimulatorService sepay, INotificationService notifications, IEmailService email, IConfiguration config, ILogger<PaymentService>? logger = null) : IPaymentService
{
    public async Task<PaymentDto> InitiatePaymentAsync(Guid userId, Guid orderId, CancellationToken ct = default)
    {
        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
            var order = await db.Orders.FirstOrDefaultAsync(o => o.Id == orderId && o.UserId == userId, ct)
                ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

            var existingPayment = await db.Payments
                .Where(p => p.OrderId == orderId)
                .OrderByDescending(p => p.Status == PaymentStatus.Success)
                .ThenByDescending(p => p.ExpiresAt)
                .FirstOrDefaultAsync(ct);

            if (order.Status == OrderStatus.Paid && existingPayment is not null)
            {
                return MapPayment(existingPayment, order.OrderCode);
            }

            if (order.Status == OrderStatus.Expired && existingPayment is not null)
            {
                if (existingPayment.Status == PaymentStatus.Pending)
                {
                    existingPayment.Status = PaymentStatus.Expired;
                    await db.SaveChangesAsync(ct);
                }
                return MapPayment(existingPayment, order.OrderCode);
            }

            if (order.Status != OrderStatus.Pending)
                throw new AppException("ORDER_INVALID", "Đơn hàng không còn ở trạng thái chờ thanh toán.", 400);

            // Enforce 1 unique QR code per order: never regenerate a new TransactionId or extend expiry on the same order.
            if (existingPayment is not null)
            {
                if (existingPayment.Status == PaymentStatus.Pending &&
                    existingPayment.ExpiresAt.HasValue &&
                    existingPayment.ExpiresAt.Value <= DateTime.UtcNow)
                {
                    existingPayment.Status = PaymentStatus.Expired;
                    order.Status = OrderStatus.Expired;
                    order.UpdatedAt = DateTime.UtcNow;
                    await db.SaveChangesAsync(ct);
                }
                return MapPayment(existingPayment, order.OrderCode);
            }

            var expiryMin = int.TryParse(config["SePay:PaymentExpiryMinutes"], out var parsedPayExp) && parsedPayExp > 0 ? parsedPayExp : 15;
            var orderDeadline = order.CreatedAt.AddMinutes(expiryMin);
            if (DateTime.UtcNow > orderDeadline)
            {
                order.Status = OrderStatus.Expired;
                order.UpdatedAt = DateTime.UtcNow;
                await db.SaveChangesAsync(ct);
                throw new AppException("ORDER_EXPIRED", $"Đơn hàng đã quá thời hạn thanh toán ({expiryMin} phút). Vui lòng tạo đơn hàng mới.", 400);
            }

            var qrContent = sepay.BuildQrContent(order.OrderCode, order.TotalAmount);
            var qrImageUrl = sepay.BuildQrImageUrl(order.OrderCode, order.TotalAmount);

            var payment = new Payment
            {
                OrderId = orderId,
                TransactionId = Guid.NewGuid().ToString("n")[..8].ToUpper(),
                Amount = order.TotalAmount,
                QrContent = qrContent,
                QrImageUrl = qrImageUrl,
                ExpiresAt = orderDeadline,
                Status = PaymentStatus.Pending
            };
            db.Payments.Add(payment);
            await db.SaveChangesAsync(ct);
            return MapPayment(payment, order.OrderCode);
        }
        finally
        {
            orderLock.Release();
        }
    }

    public async Task<PaymentStatusDto> GetStatusAsync(Guid userId, Guid paymentId, CancellationToken ct = default)
    {
        var payment = await db.Payments.Include(p => p.Order)
            .FirstOrDefaultAsync(p => p.Id == paymentId && p.Order.UserId == userId, ct)
            ?? throw new AppException("PAYMENT_NOT_FOUND", "Payment not found", 404);

        // If QR expired while still Pending, reflect Expired status proactively
        if (payment.Order.Status == OrderStatus.Pending && payment.Status == PaymentStatus.Pending &&
            payment.ExpiresAt.HasValue && DateTime.UtcNow > payment.ExpiresAt.Value)
        {
            payment.Status = PaymentStatus.Expired;
            payment.Order.Status = OrderStatus.Expired;
            payment.Order.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
        }

        var effectiveStatus = payment.Order.Status == OrderStatus.Paid
            ? PaymentStatus.Success
            : payment.Status;
        var effectivePaidAt = payment.PaidAt ?? (payment.Order.Status == OrderStatus.Paid ? payment.Order.CompletedAt : null);

        return new PaymentStatusDto(payment.Id, effectiveStatus, effectivePaidAt);
    }

    public async Task HandleWebhookAsync(SePayWebhookPayload payload, CancellationToken ct = default)
    {
        if (!sepay.VerifySignature(payload)) throw new AppException("WEBHOOK_INVALID", "Invalid signature", 401);

        if (string.Equals(payload.OrderCode, "SEPAYTEST", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        // Duplicate transaction idempotency check prior to locking
        if (!string.IsNullOrWhiteSpace(payload.TransactionId))
        {
            var alreadyProcessed = await db.Payments.AsNoTracking()
                .AnyAsync(p => p.TransactionId == payload.TransactionId && (p.Status == PaymentStatus.Success || p.Status == PaymentStatus.Refunded), ct)
                || await db.LatePaymentTransactions.AsNoTracking()
                    .AnyAsync(lp => lp.TransactionId == payload.TransactionId, ct);
            if (alreadyProcessed) return;
        }

        var orderId = await db.Orders.AsNoTracking()
            .Where(o => o.OrderCode == payload.OrderCode)
            .Select(o => (Guid?)o.Id)
            .FirstOrDefaultAsync(ct)
            ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
            if (!string.IsNullOrWhiteSpace(payload.TransactionId))
            {
                var dupInsideLock = await db.Payments.AsNoTracking()
                    .AnyAsync(p => p.TransactionId == payload.TransactionId && (p.Status == PaymentStatus.Success || p.Status == PaymentStatus.Refunded), ct)
                    || await db.LatePaymentTransactions.AsNoTracking()
                        .AnyAsync(lp => lp.TransactionId == payload.TransactionId, ct);
                if (dupInsideLock) return;
            }

            var order = await db.Orders
                .Include(o => o.Payment)
                .Include(o => o.Items).ThenInclude(i => i.Game)
                .FirstOrDefaultAsync(o => o.Id == orderId, ct)
                ?? throw new AppException("ORDER_NOT_FOUND", "Order not found", 404);

            var payment = order.Payment ?? throw new AppException("PAYMENT_NOT_FOUND", "Payment not found", 404);

            if (!payload.Status.Equals("success", StringComparison.OrdinalIgnoreCase))
            {
                if (order.Status == OrderStatus.Pending)
                {
                    payment.Status = PaymentStatus.Failed;
                    order.Status = OrderStatus.Failed;
                    order.UpdatedAt = DateTime.UtcNow;
                    await db.SaveChangesAsync(ct);
                    await notifications.CreateAsync(order.UserId, NotificationType.PaymentFailed,
                        "Thanh toán thất bại / Payment failed",
                        $"Giao dịch thanh toán cho đơn hàng {order.OrderCode} đã thất bại.", order.Id, ct: ct);
                }
                return;
            }

            var providerPaidAt = payload.PaidAt ?? (payload.Timestamp > 0
                ? DateTimeOffset.FromUnixTimeSeconds(payload.Timestamp).UtcDateTime
                : DateTime.UtcNow);

            bool isPaidAfterQrExpiry = payment.ExpiresAt.HasValue && providerPaidAt > payment.ExpiresAt.Value;
            bool isAmountSufficient = payload.Amount >= order.TotalAmount;
            bool isOrderEligible = order.Status == OrderStatus.Pending
                || (order.Status == OrderStatus.Expired && !isPaidAfterQrExpiry);

            bool anyItemAlreadyOwned = false;
            if (isOrderEligible && !isPaidAfterQrExpiry && isAmountSufficient)
            {
                var orderGameIds = order.Items.Select(i => i.GameId).ToList();
                anyItemAlreadyOwned = orderGameIds.Count > 0 &&
                    await db.UserGames.AsNoTracking().AnyAsync(ug => ug.UserId == order.UserId && orderGameIds.Contains(ug.GameId), ct);

                if (!anyItemAlreadyOwned)
                {
                    await CompletePayment(order, payment, payload.TransactionId, providerPaidAt, ct);
                    return;
                }
            }

            // Otherwise record late/discrepancy transaction for manual Admin reconciliation without auto-activating
            if (order.Status == OrderStatus.Pending && isPaidAfterQrExpiry)
            {
                order.Status = OrderStatus.Expired;
                order.UpdatedAt = DateTime.UtcNow;
                payment.Status = PaymentStatus.Expired;
            }

            var reasonParts = new List<string>();
            if (isPaidAfterQrExpiry) reasonParts.Add("Thanh toán sau khi mã QR hết hạn");
            if (!isAmountSufficient) reasonParts.Add($"Số tiền nhận ({payload.Amount:N0}) nhỏ hơn giá trị đơn hàng ({order.TotalAmount:N0})");
            if (anyItemAlreadyOwned) reasonParts.Add("Một hoặc nhiều trò chơi trong đơn đã được sở hữu từ đơn hàng khác");
            if (order.Status != OrderStatus.Pending && order.Status != OrderStatus.Expired) reasonParts.Add($"Đơn hàng đang ở trạng thái {order.Status}");
            var reasonText = reasonParts.Count > 0 ? string.Join("; ", reasonParts) : "Cần đối soát thủ công";

            var lateTx = new LatePaymentTransaction
            {
                OrderId = order.Id,
                PaymentId = payment.Id,
                TransactionId = string.IsNullOrWhiteSpace(payload.TransactionId) ? Guid.NewGuid().ToString("n")[..10].ToUpper() : payload.TransactionId,
                Amount = payload.Amount,
                OrderAmount = order.TotalAmount,
                ProviderPaidAt = providerPaidAt,
                ReceivedAt = DateTime.UtcNow,
                Status = LatePaymentStatus.PendingReview,
                Reason = reasonText,
                RawPayload = payload.RawBody
            };
            db.LatePaymentTransactions.Add(lateTx);
            await db.SaveChangesAsync(ct);

            var adminUserIds = await db.Users
                .Where(u => u.UserRoles.Any(ur => ur.Role.Name == RoleNames.Admin))
                .Select(u => u.Id)
                .ToListAsync(ct);

            foreach (var adminId in adminUserIds)
            {
                await notificationServiceSafeNotify(adminId, NotificationType.LatePayment,
                    $"Giao dịch cần đối soát #{order.OrderCode}",
                    $"Nhận được chuyển khoản {payload.Amount:N0} VND (mã GD {lateTx.TransactionId}) nhưng không thể tự động kích hoạt ({reasonText}). Vui lòng kiểm tra mục Đối soát giao dịch trễ.",
                    order.Id, ct);
            }

            await notificationServiceSafeNotify(order.UserId, NotificationType.System,
                $"Giao dịch #{order.OrderCode} đang chờ đối soát",
                $"Hệ thống đã ghi nhận giao dịch {lateTx.TransactionId} ({payload.Amount:N0} VND) cho đơn hàng #{order.OrderCode}, tuy nhiên do {reasonText} nên đơn hàng chưa tự động kích hoạt. Quản trị viên sẽ kiểm tra và xử lý sớm nhất.",
                order.Id, ct);
        }
        finally
        {
            orderLock.Release();
        }
    }

    private async Task notificationServiceSafeNotify(Guid userId, string type, string title, string message, Guid relatedId, CancellationToken ct)
    {
        try
        {
            await notifications.CreateAsync(userId, type, title, message, relatedId, "Order", null, ct);
        }
        catch (Exception ex)
        {
            logger?.LogWarning(ex, "Failed to create notification for user {UserId} on order {RelatedId}", userId, relatedId);
        }
    }

    public async Task SimulatePaymentAsync(Guid paymentId, Guid? userId = null, bool isAdmin = false, CancellationToken ct = default)
    {
        var orderId = await db.Payments.AsNoTracking()
            .Where(p => p.Id == paymentId)
            .Select(p => (Guid?)p.OrderId)
            .FirstOrDefaultAsync(ct)
            ?? throw new AppException("PAYMENT_NOT_FOUND", "Payment not found", 404);

        var orderLock = OrderLockRegistry.GetLock(orderId);
        await orderLock.WaitAsync(ct);
        try
        {
            var payment = await db.Payments.Include(p => p.Order).ThenInclude(o => o.Items).ThenInclude(i => i.Game)
                .FirstOrDefaultAsync(p => p.Id == paymentId, ct)
                ?? throw new AppException("PAYMENT_NOT_FOUND", "Payment not found", 404);
            if (!isAdmin && (!userId.HasValue || payment.Order.UserId != userId.Value))
                throw new AppException("FORBIDDEN", "You do not have permission to simulate this payment", 403);
            if (payment.Status == PaymentStatus.Success || payment.Order.Status == OrderStatus.Paid)
                return;
            if (payment.Status != PaymentStatus.Pending || payment.Order.Status != OrderStatus.Pending)
                throw new AppException("PAYMENT_INVALID", "Payment not pending", 400);

            if (payment.ExpiresAt.HasValue && DateTime.UtcNow > payment.ExpiresAt.Value)
            {
                payment.Status = PaymentStatus.Expired;
                payment.Order.Status = OrderStatus.Expired;
                payment.Order.UpdatedAt = DateTime.UtcNow;
                await db.SaveChangesAsync(ct);
                throw new AppException("PAYMENT_EXPIRED", "Mã QR thanh toán đã hết hạn. Vui lòng tạo giao dịch mới.", 400);
            }

            var simGameIds = payment.Order.Items.Select(i => i.GameId).ToList();
            if (simGameIds.Count > 0 &&
                await db.UserGames.AsNoTracking().AnyAsync(ug => ug.UserId == payment.Order.UserId && simGameIds.Contains(ug.GameId), ct))
            {
                throw new AppException("ALREADY_OWNED", "Một hoặc nhiều trò chơi trong đơn hàng này đã được sở hữu từ đơn hàng khác.", 409);
            }

            await CompletePayment(payment.Order, payment, payment.TransactionId ?? Guid.NewGuid().ToString("n")[..8].ToUpper(), DateTime.UtcNow, ct);
        }
        finally
        {
            orderLock.Release();
        }
    }

    private async Task CompletePayment(Order order, Payment payment, string transactionId, DateTime paidAt, CancellationToken ct)
    {
        if (payment.Status == PaymentStatus.Success || order.Status == OrderStatus.Paid) return;

        payment.Status = PaymentStatus.Success;
        payment.PaidAt = paidAt;
        payment.TransactionId = transactionId;
        order.Status = OrderStatus.Paid;
        order.CompletedAt = DateTime.UtcNow;
        order.UpdatedAt = DateTime.UtcNow;

        var siblingPendingPayments = await db.Payments
            .Where(p => p.OrderId == order.Id && p.Id != payment.Id && p.Status == PaymentStatus.Pending)
            .ToListAsync(ct);
        foreach (var sibling in siblingPendingPayments)
        {
            sibling.Status = PaymentStatus.Success;
            sibling.PaidAt = paidAt;
        }

        foreach (var item in order.Items)
        {
            if (!await db.UserGames.AnyAsync(ug => ug.UserId == order.UserId && ug.GameId == item.GameId, ct))
                db.UserGames.Add(new UserGame { UserId = order.UserId, GameId = item.GameId, OrderId = order.Id });

            if (item.Game != null)
            {
                if (item.LineTotal > 0) item.Game.PurchaseCount++;
                else item.Game.FreeClaimCount++;
            }
        }

        await OrderService.CancelConflictingPendingOrdersAsync(
            db,
            order.UserId,
            order.Id,
            order.OrderCode,
            order.Items.Select(i => i.GameId).ToList(),
            ct);

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is MySqlConnector.MySqlException mySqlEx && mySqlEx.Number == 1062)
        {
            foreach (var entry in db.ChangeTracker.Entries<UserGame>().Where(e => e.State == EntityState.Added).ToList())
            {
                entry.State = EntityState.Detached;
            }
            var alreadyPaid = await db.Orders.AsNoTracking().AnyAsync(o => o.Id == order.Id && o.Status == OrderStatus.Paid, ct);
            if (alreadyPaid) return;
        }

        var message = $"Đơn hàng {order.OrderCode} đã được thanh toán thành công. Trò chơi đã được thêm vào thư viện của bạn.";
        await notifications.CreateAsync(order.UserId, NotificationType.OrderPaid, "Thanh toán thành công / Payment successful", message, order.Id, ct: ct);

        try
        {
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == order.UserId, ct);
            if (user != null)
            {
                var itemGameIds = order.Items.Select(i => i.GameId).ToList();
                var gamesDict = await db.Games.AsNoTracking()
                    .Where(g => itemGameIds.Contains(g.Id))
                    .ToDictionaryAsync(g => g.Id, g => g.Title, ct);

                var receiptItems = order.Items.Select(i => (
                    Title: i.Game?.Title ?? (gamesDict.TryGetValue(i.GameId, out var t) ? t : "Trò chơi"),
                    LineTotal: i.LineTotal));

                var receiptBody = EmailTemplateBuilder.BuildReceiptEmail(
                    categoryLabel: "XÁC NHẬN THANH TOÁN",
                    fullName: user.FullName,
                    introParagraph: $"Cảm ơn bạn đã giao dịch tại GameVault. Đơn hàng #{order.OrderCode} đã được thanh toán thành công.",
                    orderCode: order.OrderCode,
                    issuedAtUtc: order.CompletedAt ?? DateTime.UtcNow,
                    items: receiptItems,
                    totalAmount: order.TotalAmount,
                    currency: order.Currency,
                    closingParagraph: "Bản quyền trò chơi đã được kích hoạt vào Thư viện của bạn. Vui lòng giữ email này để làm chứng từ giao dịch khi cần đối soát.");

                _ = email.TrySendAsync(user.Email, $"GameVault - Xác nhận thanh toán đơn hàng #{order.OrderCode}", receiptBody, CancellationToken.None);
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Failed to send order email: {ex.Message}");
        }
    }

    private static PaymentDto MapPayment(Payment p, string orderCode) => new(p.Id, p.OrderId, p.Status, p.Amount, p.QrImageUrl, p.QrContent, p.ExpiresAt, orderCode);
}

public class LibraryService(AppDbContext db, IGoogleDriveService drive, IConfiguration config) : ILibraryService
{
    public async Task<IReadOnlyList<LibraryGameDto>> GetLibraryAsync(Guid userId, bool includeHidden = false, bool isPublicView = false, CancellationToken ct = default)
    {
        var isAdmin = await db.UserRoles.AnyAsync(ur => ur.UserId == userId && ur.Role.Name == RoleNames.Admin, ct);
        if (isAdmin && !isPublicView)
        {
            var ownedDict = await db.UserGames.AsNoTracking()
                .Include(ug => ug.Order)
                .Where(ug => ug.UserId == userId)
                .ToDictionaryAsync(ug => ug.GameId, ct);

            var games = await db.Games.AsNoTracking()
                .Include(g => g.Images)
                .Include(g => g.Files)
                .Where(g => g.Status == GameStatus.Published || g.Status == GameStatus.Archived || ownedDict.Keys.Contains(g.Id))
                .OrderByDescending(g => g.CreatedAt)
                .ToListAsync(ct);

            return games
                .Select(g =>
                {
                    ownedDict.TryGetValue(g.Id, out var owned);
                    if (!includeHidden && owned?.IsHidden == true) return null;
                    var isPaid = owned?.Order != null && owned.Order.TotalAmount > 0;
                    var canRemove = owned != null && !isPaid;
                    return new LibraryGameDto(
                        g.Id,
                        g.Title,
                        g.Slug,
                        g.Images.Where(i => i.IsPrimary).Select(i => i.Url).FirstOrDefault() ?? g.Images.Select(i => i.Url).FirstOrDefault(),
                        owned?.AcquiredAt ?? g.CreatedAt,
                        g.Files.Where(f => f.IsActive).OrderByDescending(f => f.CreatedAt).Select(f => f.Version).FirstOrDefault() ?? "1.0.0",
                        owned?.LastDownloadAt,
                        owned?.IsHidden ?? false,
                        g.Status,
                        g.IsDistributionRevoked,
                        g.RevokeReason,
                        canRemove,
                        owned?.PlayTimeMinutes ?? 0
                    );
                })
                .Where(x => x != null)
                .Cast<LibraryGameDto>()
                .ToList();
        }

        var query = db.UserGames.AsNoTracking()
            .Include(ug => ug.Order)
            .Include(ug => ug.Game).ThenInclude(g => g.Images)
            .Include(ug => ug.Game).ThenInclude(g => g.Files)
            .Where(ug => ug.UserId == userId);

        if (isPublicView)
        {
            query = query.Where(ug => !ug.IsHidden && !ug.Game.IsDistributionRevoked);
        }
        else if (!includeHidden)
        {
            query = query.Where(ug => !ug.IsHidden);
        }

        var items = await query.OrderByDescending(ug => ug.AcquiredAt).ToListAsync(ct);
        return items.Select(ug =>
        {
            var isPaid = ug.Order != null && ug.Order.TotalAmount > 0;
            var canRemove = !isPaid;
            return new LibraryGameDto(
                ug.GameId,
                ug.Game.Title,
                ug.Game.Slug,
                ug.Game.Images.Where(i => i.IsPrimary).Select(i => i.Url).FirstOrDefault() ?? ug.Game.Images.Select(i => i.Url).FirstOrDefault(),
                ug.AcquiredAt,
                ug.Game.Files.Where(f => f.IsActive).OrderByDescending(f => f.CreatedAt).Select(f => f.Version).FirstOrDefault() ?? "1.0.0",
                ug.LastDownloadAt,
                ug.IsHidden,
                ug.Game.Status,
                ug.Game.IsDistributionRevoked,
                ug.Game.RevokeReason,
                canRemove,
                ug.PlayTimeMinutes);
        }).ToList();
    }

    public async Task<DownloadLinkDto> GetDownloadLinkAsync(Guid userId, Guid gameId, CancellationToken ct = default)
    {
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("UNAUTHORIZED", "User not found", 401);
        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa.", 403);

        var owned = await db.UserGames.FirstOrDefaultAsync(ug => ug.UserId == userId && ug.GameId == gameId, ct);
        var isAdmin = await db.UserRoles.AnyAsync(ur => ur.UserId == userId && ur.Role.Name == RoleNames.Admin, ct);
        if (owned == null && !isAdmin)
            throw new AppException("NOT_OWNED", "Bạn không sở hữu trò chơi này trong thư viện.", 403);

        if (!isAdmin && owned?.OrderId is Guid owningOrderId)
        {
            var owningOrderStatus = await db.Orders.AsNoTracking()
                .Where(o => o.Id == owningOrderId)
                .Select(o => o.Status)
                .FirstOrDefaultAsync(ct);
            if (owningOrderStatus == OrderStatus.CancellationPending)
            {
                throw new AppException("ORDER_CANCELLATION_PENDING", "Đơn hàng của trò chơi này đang chờ duyệt hoàn tiền nên tạm thời không thể tải xuống.", 403);
            }
        }

        var game = await db.Games.FirstOrDefaultAsync(g => g.Id == gameId, ct)
            ?? throw new AppException("GAME_NOT_FOUND", "Game not found", 404);
        if (game.Status == GameStatus.Draft && !isAdmin)
            throw new AppException("GAME_NOT_AVAILABLE", "Trò chơi hiện không khả dụng để tải xuống.", 403);

        var file = await db.GameFiles.Where(f => f.GameId == gameId && f.IsActive).OrderByDescending(f => f.CreatedAt).FirstOrDefaultAsync(ct)
            ?? throw new AppException("FILE_NOT_FOUND", "Không tìm thấy tệp cài đặt cho trò chơi này.", 404);

        var now = DateTime.UtcNow;
        var expiresAt = now.AddMinutes(15);
        var expiresUnix = new DateTimeOffset(expiresAt).ToUnixTimeSeconds();
        var requestId = Guid.NewGuid();

        db.DownloadHistories.Add(new DownloadHistory
        {
            RequestId = requestId,
            UserId = userId,
            GameId = gameId,
            UserGameId = owned?.Id,
            DownloadedAt = now,
            DownloadStatus = DownloadHistoryStatus.Initiated
        });

        await db.SaveChangesAsync(ct);

        var sig = ComputeDownloadSignature(requestId, userId, gameId, expiresUnix);
        var streamUrl = $"/api/v1/library/{gameId}/installer/stream?requestId={requestId}&expires={expiresUnix}&sig={Uri.EscapeDataString(sig)}";
        return new DownloadLinkDto(streamUrl, expiresAt, file.FileName, file.FileSizeBytes, requestId);
    }

    public async Task<(Stream Stream, string FileName, string ContentType, long FileSizeBytes)> OpenInstallerStreamAsync(Guid userId, Guid gameId, Guid requestId, CancellationToken ct = default)
    {
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("UNAUTHORIZED", "User not found", 401);
        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa.", 403);

        var owned = await db.UserGames.FirstOrDefaultAsync(ug => ug.UserId == userId && ug.GameId == gameId, ct);
        var isAdmin = await db.UserRoles.AnyAsync(ur => ur.UserId == userId && ur.Role.Name == RoleNames.Admin, ct);
        if (owned == null && !isAdmin)
            throw new AppException("NOT_OWNED", "Game not in library", 403);

        if (!isAdmin && owned?.OrderId is Guid owningOrderId)
        {
            var owningOrderStatus = await db.Orders.AsNoTracking()
                .Where(o => o.Id == owningOrderId)
                .Select(o => o.Status)
                .FirstOrDefaultAsync(ct);
            if (owningOrderStatus == OrderStatus.CancellationPending)
            {
                throw new AppException("ORDER_CANCELLATION_PENDING", "Đơn hàng của trò chơi này đang chờ duyệt hoàn tiền nên tạm thời không thể tải xuống.", 403);
            }
        }

        var game = await db.Games.AsNoTracking().FirstOrDefaultAsync(g => g.Id == gameId, ct)
            ?? throw new AppException("GAME_NOT_FOUND", "Game not found", 404);
        if (game.Status == GameStatus.Draft && !isAdmin)
            throw new AppException("GAME_NOT_AVAILABLE", "Trò chơi chưa phát hành.", 403);

        var history = await db.DownloadHistories
            .FirstOrDefaultAsync(h => h.RequestId == requestId && h.UserId == userId && h.GameId == gameId, ct);
        if (history is null)
            throw new AppException("DOWNLOAD_REQUEST_NOT_FOUND", "Yêu cầu tải xuống không hợp lệ.", 403);
        if (history.DownloadStatus == DownloadHistoryStatus.Failed || history.DownloadStatus == DownloadHistoryStatus.Cancelled)
            throw new AppException("DOWNLOAD_REQUEST_CLOSED", "Liên kết tải xuống đã bị hủy hoặc đóng.", 403);

        if (!isAdmin)
        {
            if (history.DownloadStatus == DownloadHistoryStatus.Initiated)
            {
                history.DownloadStatus = DownloadHistoryStatus.Downloading;
                await db.SaveChangesAsync(ct);
            }
        }

        var file = await db.GameFiles.AsNoTracking()
            .Where(f => f.GameId == gameId && f.IsActive)
            .OrderByDescending(f => f.CreatedAt)
            .FirstOrDefaultAsync(ct)
            ?? throw new AppException("FILE_NOT_FOUND", "No download file available", 404);

        var (stream, length, detectedMime) = await drive.OpenDownloadStreamAsync(
            file.GoogleDriveFileId ?? string.Empty,
            file.DownloadUrl,
            ct);

        var contentType = !string.IsNullOrWhiteSpace(file.MimeType)
            ? file.MimeType
            : (detectedMime ?? "application/octet-stream");
        return (stream, file.FileName, contentType, length ?? file.FileSizeBytes);
    }

    public async Task UpdateDownloadStatusAsync(Guid userId, Guid gameId, Guid requestId, string status, CancellationToken ct = default)
    {
        var normalized = status?.Trim();
        if (normalized != DownloadHistoryStatus.Completed &&
            normalized != DownloadHistoryStatus.Failed &&
            normalized != DownloadHistoryStatus.Cancelled)
        {
            throw new AppException("INVALID_DOWNLOAD_STATUS", "Trạng thái tải không hợp lệ.", 400);
        }

        var history = await db.DownloadHistories
            .FirstOrDefaultAsync(h => h.RequestId == requestId && h.UserId == userId && h.GameId == gameId, ct)
            ?? throw new AppException("DOWNLOAD_REQUEST_NOT_FOUND", "Không tìm thấy bản ghi lượt tải.", 404);

        var wasAlreadyCompleted = history.DownloadStatus == DownloadHistoryStatus.Completed;
        history.DownloadStatus = normalized;
        if (normalized == DownloadHistoryStatus.Completed && !wasAlreadyCompleted)
        {
            var now = DateTime.UtcNow;
            history.CompletedAt = now;

            var owned = await db.UserGames.FirstOrDefaultAsync(ug => ug.UserId == userId && ug.GameId == gameId, ct);
            if (owned != null)
            {
                owned.LastDownloadAt = now;
            }

            var isAdmin = await db.UserRoles.AnyAsync(ur => ur.UserId == userId && ur.Role.Name == RoleNames.Admin, ct);
            if (!isAdmin)
            {
                var game = await db.Games.FirstOrDefaultAsync(g => g.Id == gameId, ct);
                if (game != null)
                {
                    game.DownloadCount++;
                }
            }
        }
        await db.SaveChangesAsync(ct);
    }

    public async Task<LaunchAuthorizeDto> AuthorizeLaunchAsync(Guid userId, Guid gameId, CancellationToken ct = default)
    {
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId, ct)
            ?? throw new AppException("UNAUTHORIZED", "User not found", 401);
        if (!user.IsActive)
            throw new AppException("AUTH_INACTIVE", "Tài khoản của bạn đã bị khóa.", 403);

        var owned = await db.UserGames.FirstOrDefaultAsync(ug => ug.UserId == userId && ug.GameId == gameId, ct);
        var isAdmin = await db.UserRoles.AnyAsync(ur => ur.UserId == userId && ur.Role.Name == RoleNames.Admin, ct);
        if (owned == null && !isAdmin)
            throw new AppException("NOT_OWNED", "Bạn không sở hữu trò chơi này để khởi chạy.", 403);

        if (!isAdmin && owned?.OrderId is Guid owningOrderId)
        {
            var owningOrderStatus = await db.Orders.AsNoTracking()
                .Where(o => o.Id == owningOrderId)
                .Select(o => o.Status)
                .FirstOrDefaultAsync(ct);
            if (owningOrderStatus == OrderStatus.CancellationPending)
            {
                throw new AppException("ORDER_CANCELLATION_PENDING", "Đơn hàng của trò chơi này đang chờ duyệt hoàn tiền nên tạm thời không thể khởi chạy.", 403);
            }
        }

        var game = await db.Games.AsNoTracking().FirstOrDefaultAsync(g => g.Id == gameId, ct)
            ?? throw new AppException("GAME_NOT_FOUND", "Game not found", 404);
        if (game.Status == GameStatus.Draft && !isAdmin)
            throw new AppException("GAME_NOT_AVAILABLE", "Trò chơi hiện không khả dụng.", 403);

        if (owned != null)
        {
            owned.LastPlayedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
        }

        var expiresAt = DateTime.UtcNow.AddMinutes(5);
        var launchToken = GenerateLaunchToken(userId, gameId, expiresAt.Ticks);
        return new LaunchAuthorizeDto(true, launchToken, expiresAt, gameId);
    }

    public async Task<int> RecordPlayTimeAsync(Guid userId, Guid gameId, int seconds, CancellationToken ct = default)
    {
        var owned = await db.UserGames.FirstOrDefaultAsync(ug => ug.UserId == userId && ug.GameId == gameId, ct)
            ?? throw new AppException("NOT_OWNED", "Game not in library", 404);

        var clampedSeconds = Math.Clamp(seconds, 0, 86400);
        owned.LastPlayedAt = DateTime.UtcNow;
        if (clampedSeconds >= 10)
        {
            owned.PlayTimeMinutes += Math.Max(1, (int)Math.Ceiling(clampedSeconds / 60.0));
        }

        await db.SaveChangesAsync(ct);
        return owned.PlayTimeMinutes;
    }

    public async Task HideGameAsync(Guid userId, Guid gameId, CancellationToken ct = default)
    {
        var owned = await db.UserGames.FirstOrDefaultAsync(ug => ug.UserId == userId && ug.GameId == gameId, ct)
            ?? throw new AppException("NOT_OWNED", "Game not in library", 404);
        owned.IsHidden = true;
        await db.SaveChangesAsync(ct);
    }

    public async Task RestoreGameAsync(Guid userId, Guid gameId, CancellationToken ct = default)
    {
        var owned = await db.UserGames.Include(ug => ug.Game)
            .FirstOrDefaultAsync(ug => ug.UserId == userId && ug.GameId == gameId, ct)
            ?? throw new AppException("NOT_OWNED", "Game not in library", 404);

        owned.IsHidden = false;
        await db.SaveChangesAsync(ct);
    }

    public async Task RemoveFromLibraryAsync(Guid userId, Guid gameId, CancellationToken ct = default)
    {
        var owned = await db.UserGames
            .Include(ug => ug.Order)
            .Include(ug => ug.Game)
            .FirstOrDefaultAsync(ug => ug.UserId == userId && ug.GameId == gameId, ct);
        if (owned is null) return;

        if (owned.Order is not null && owned.Order.TotalAmount > 0)
        {
            throw new AppException(
                "CANNOT_REMOVE_PAID_GAME",
                "Không thể xóa vĩnh viễn trò chơi bản quyền đã thanh toán khỏi thư viện. Bạn có thể chọn Ẩn game hoặc gỡ cài đặt trên Launcher.",
                400);
        }

        db.UserGames.Remove(owned);
        await db.SaveChangesAsync(ct);
    }

    private string ComputeDownloadSignature(Guid requestId, Guid userId, Guid gameId, long expiresUnix)
    {
        var secret = Encoding.UTF8.GetBytes(config["JWT:Secret"] ?? "gamevault-download-secret");
        var payload = Encoding.UTF8.GetBytes($"{requestId}|{userId}|{gameId}|{expiresUnix}");
        using var hmac = new HMACSHA256(secret);
        return Convert.ToHexString(hmac.ComputeHash(payload)).ToLowerInvariant();
    }

    private string GenerateLaunchToken(Guid userId, Guid gameId, long ticks)
    {
        var secret = Encoding.UTF8.GetBytes(config["JWT:Secret"] ?? "gamevault-launch-secret");
        var payload = $"{userId}.{gameId}.{ticks}";
        using var hmac = new HMACSHA256(secret);
        var sig = Convert.ToBase64String(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload)))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return $"{payload}.{sig}";
    }
}
