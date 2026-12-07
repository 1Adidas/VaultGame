using GameVault.Application.DTOs;
using GameVault.Domain.Entities;
using GameVault.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace GameVault.Infrastructure.Services;

public partial class AdminService
{
    public async Task<AdminRevenueDto> GetRevenueDetailsAsync(
        DateTime? from = null, DateTime? to = null, CancellationToken ct = default)
    {
        static DateTime ToUtc(DateTime dt) =>
            dt.Kind == DateTimeKind.Utc ? dt : DateTime.SpecifyKind(dt, DateTimeKind.Utc);

        DateTime? fromUtc = from.HasValue ? ToUtc(from.Value) : null;
        DateTime? toExclusiveUtc = to.HasValue
            ? (to.Value.TimeOfDay == TimeSpan.Zero ? ToUtc(to.Value).AddDays(1) : ToUtc(to.Value).AddTicks(1))
            : null;

        var allOrders = await db.Orders.AsNoTracking()
            .Include(o => o.Items).ThenInclude(i => i.Game)
            .Include(o => o.CancellationRequests)
            .Include(o => o.Payment)
            .Where(o => o.TotalAmount > 0)
            .ToListAsync(ct);

        static bool InRange(DateTime ts, DateTime? start, DateTime? endExclusive) =>
            (!start.HasValue || ts >= start.Value) && (!endExclusive.HasValue || ts < endExclusive.Value);

        static decimal GetRefundedForOrder(Order o)
        {
            var reqAmt = o.CancellationRequests
                .Where(r => r.Status == CancellationRequestStatus.Refunded && r.RefundAmount.HasValue)
                .Sum(r => r.RefundAmount!.Value);
            return reqAmt > 0 ? Math.Min(reqAmt, o.TotalAmount) : o.TotalAmount;
        }

        var periodOrders = allOrders
            .Where(o => InRange(o.CompletedAt ?? o.CreatedAt, fromUtc, toExclusiveUtc))
            .ToList();

        var grossStatuses = new HashSet<string>
        {
            OrderStatus.Paid,
            OrderStatus.CancellationPending,
            OrderStatus.CancellationApproved,
            OrderStatus.Refunded
        };

        var grossOrders = periodOrders.Where(o => grossStatuses.Contains(o.Status)).ToList();
        var refundedOrders = periodOrders.Where(o => o.Status == OrderStatus.Refunded).ToList();
        var netPaidOrders = periodOrders
            .Where(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved)
            .ToList();

        var grossRevenue = grossOrders.Sum(o => o.TotalAmount);
        var refundedAmount = refundedOrders.Sum(GetRefundedForOrder);
        var totalRevenue = Math.Max(0m, grossRevenue - refundedAmount);

        var pendingPaymentOrders = allOrders
            .Where(o => o.Status == OrderStatus.Pending && InRange(o.CreatedAt, fromUtc, toExclusiveUtc))
            .ToList();
        var pendingRefundOrders = netPaidOrders
            .Where(o => o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved)
            .ToList();
        var pendingLateReviewCount = await db.LatePaymentTransactions.AsNoTracking()
            .CountAsync(l => l.Status == LatePaymentStatus.PendingReview, ct);

        var paidOrderCount = netPaidOrders.Count;
        var refundedOrderCount = refundedOrders.Count;
        var totalCompletedAndRefunded = paidOrderCount + refundedOrderCount;
        var averageOrderValue = paidOrderCount > 0 ? Math.Round(totalRevenue / paidOrderCount, 0) : 0m;
        var refundRatePercent = totalCompletedAndRefunded > 0
            ? Math.Round(refundedOrderCount * 100.0 / totalCompletedAndRefunded, 1)
            : 0.0;

        decimal? previousNetRevenue = null;
        if (fromUtc.HasValue && toExclusiveUtc.HasValue && toExclusiveUtc.Value > fromUtc.Value)
        {
            var span = toExclusiveUtc.Value - fromUtc.Value;
            var prevStart = fromUtc.Value - span;
            var prevEnd = fromUtc.Value;
            var prevOrders = allOrders.Where(o => InRange(o.CompletedAt ?? o.CreatedAt, prevStart, prevEnd)).ToList();
            var prevGross = prevOrders.Where(o => grossStatuses.Contains(o.Status)).Sum(o => o.TotalAmount);
            var prevRefunded = prevOrders.Where(o => o.Status == OrderStatus.Refunded).Sum(GetRefundedForOrder);
            previousNetRevenue = Math.Max(0m, prevGross - prevRefunded);
        }

        var vnTzOffset = TimeSpan.FromHours(7);
        var dailyRevenue = netPaidOrders
            .GroupBy(o => ((o.CompletedAt ?? o.CreatedAt) + vnTzOffset).Date)
            .OrderBy(g => g.Key)
            .Select(g => new RevenuePointDto(g.Key.ToString("yyyy-MM-dd"), g.Sum(o => o.TotalAmount), g.Count()))
            .ToList();

        var monthlyRevenue = netPaidOrders
            .GroupBy(o =>
            {
                var vn = (o.CompletedAt ?? o.CreatedAt) + vnTzOffset;
                return new DateOnly(vn.Year, vn.Month, 1);
            })
            .OrderBy(g => g.Key)
            .Select(g => new RevenuePointDto(g.Key.ToString("yyyy-MM"), g.Sum(o => o.TotalAmount), g.Count()))
            .ToList();

        var gameRevenueDict = new Dictionary<string, (decimal Amount, int Count)>();
        foreach (var order in netPaidOrders)
        {
            foreach (var item in order.Items)
            {
                if (item.LineTotal <= 0) continue;
                var title = item.Game?.Title ?? "Unknown Game";
                var current = gameRevenueDict.TryGetValue(title, out var existing) ? existing : (0m, 0);
                gameRevenueDict[title] = (current.Item1 + item.LineTotal, current.Item2 + 1);
            }
        }
        var gameRevenue = gameRevenueDict
            .Select(kv => new GameRevenueDto(kv.Key, kv.Value.Amount, kv.Value.Count))
            .OrderByDescending(x => x.Amount)
            .ToList();

        var paymentMethods = netPaidOrders
            .GroupBy(o =>
            {
                var method = o.Payment?.Method;
                return string.IsNullOrWhiteSpace(method) ? "VietQR (SePay)" : method;
            })
            .Select(g => new PaymentMethodRevenueDto(g.Key, g.Count(), g.Sum(o => o.TotalAmount)))
            .OrderByDescending(x => x.Amount)
            .ToList();

        return new AdminRevenueDto(
            totalRevenue,
            dailyRevenue,
            monthlyRevenue,
            gameRevenue,
            grossRevenue,
            refundedAmount,
            pendingPaymentOrders.Sum(o => o.TotalAmount),
            pendingPaymentOrders.Count,
            pendingRefundOrders.Sum(o => o.TotalAmount),
            pendingRefundOrders.Count,
            pendingLateReviewCount,
            paidOrderCount,
            refundedOrderCount,
            averageOrderValue,
            refundRatePercent,
            previousNetRevenue,
            paymentMethods,
            DateTime.UtcNow);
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
}
