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
        DateTime? fromUtc = from.HasValue ? VnDayStartToUtc(from.Value) : null;
        DateTime? toExclusiveUtc = to.HasValue ? VnDayEndExclusiveUtc(to.Value) : null;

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

        var gameRevenueDict = new Dictionary<Guid, (string Title, decimal Amount, int Count)>();
        foreach (var order in netPaidOrders)
        {
            foreach (var item in order.Items)
            {
                if (item.LineTotal <= 0) continue;
                var title = item.Game?.Title ?? "Unknown Game";
                var current = gameRevenueDict.TryGetValue(item.GameId, out var existing) ? existing : (title, 0m, 0);
                gameRevenueDict[item.GameId] = (title, current.Item2 + item.LineTotal, current.Item3 + 1);
            }
        }
        var gameRevenue = gameRevenueDict
            .Select(kv => new GameRevenueDto(kv.Value.Title, kv.Value.Amount, kv.Value.Count, kv.Key))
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
        var nowUtc = DateTime.UtcNow;
        var vnNow = nowUtc + VnOffset;
        var vnTodayStartUtc = VnDayStartToUtc(vnNow.Date);
        DateTime start;
        DateTime endExclusive;

        if (!string.IsNullOrEmpty(range))
        {
            switch (range.ToLowerInvariant())
            {
                case "today":
                    start = vnTodayStartUtc;
                    endExclusive = nowUtc;
                    break;
                case "week":
                    // 7 days rolling including today in VN UTC+7
                    start = vnTodayStartUtc.AddDays(-6);
                    endExclusive = nowUtc;
                    break;
                case "month":
                    start = VnDayStartToUtc(new DateTime(vnNow.Year, vnNow.Month, 1));
                    endExclusive = nowUtc;
                    break;
                case "year":
                    start = VnDayStartToUtc(new DateTime(vnNow.Year, 1, 1));
                    endExclusive = nowUtc;
                    break;
                case "all":
                    start = VnDayStartToUtc(new DateTime(2024, 1, 1));
                    endExclusive = nowUtc;
                    break;
                case "custom":
                    start = VnDayStartToUtc(startDate ?? vnNow.Date);
                    endExclusive = VnDayEndExclusiveUtc(endDate ?? startDate ?? vnNow.Date);
                    break;
                default:
                    start = VnDayStartToUtc(new DateTime(vnNow.Year, vnNow.Month, 1));
                    endExclusive = nowUtc;
                    break;
            }
        }
        else if (startDate.HasValue && endDate.HasValue)
        {
            start = VnDayStartToUtc(startDate.Value);
            endExclusive = VnDayEndExclusiveUtc(endDate.Value);
        }
        else
        {
            start = VnDayStartToUtc(new DateTime(vnNow.Year, vnNow.Month, 1));
            endExclusive = nowUtc;
        }

        var adminUserIds = await db.UserRoles.AsNoTracking()
            .Where(ur => ur.Role.Name == RoleNames.Admin)
            .Select(ur => ur.UserId)
            .ToHashSetAsync(ct);

        var duration = endExclusive - start;
        var prevStart = start - duration;
        var prevEndExclusive = start;

        var selectedPeriod = await GetSummaryForRangeAsync(start, endExclusive, adminUserIds, ct);
        var previousPeriod = await GetSummaryForRangeAsync(prevStart, prevEndExclusive, adminUserIds, ct);

        // Batched period queries (eliminates N+1 loops) using VN UTC+7 boundaries
        var periodOrders = await db.Orders.AsNoTracking()
            .Include(o => o.Items)
            .Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved || o.Status == OrderStatus.Refunded)
                && (o.CompletedAt ?? o.CreatedAt) >= start && (o.CompletedAt ?? o.CreatedAt) < endExclusive)
            .Select(o => new
            {
                o.Id,
                o.UserId,
                o.Status,
                o.TotalAmount,
                VnDate = ((o.CompletedAt ?? o.CreatedAt).AddHours(7)).Date,
                Items = o.Items.Select(i => new { i.GameId, i.LineTotal }).ToList()
            })
            .ToListAsync(ct);

        var periodDownloads = await db.DownloadHistories.AsNoTracking()
            .Where(d => !adminUserIds.Contains(d.UserId) && d.DownloadStatus != DownloadHistoryStatus.Cancelled && d.DownloadedAt >= start && d.DownloadedAt < endExclusive)
            .Select(d => new { d.GameId, d.UserId, VnDate = d.DownloadedAt.AddHours(7).Date })
            .ToListAsync(ct);

        var periodNewUsers = await db.Users.AsNoTracking()
            .Where(u => !adminUserIds.Contains(u.Id) && u.CreatedAt >= start && u.CreatedAt < endExclusive)
            .Select(u => u.CreatedAt.AddHours(7).Date)
            .ToListAsync(ct);

        var periodAllDemos = await db.DemoPlayHistories.AsNoTracking()
            .Where(d => (d.UserId == null || !adminUserIds.Contains(d.UserId.Value)) && d.PlayedAt >= start && d.PlayedAt < endExclusive)
            .Select(d => new { d.GameId, d.UserId, VnDate = d.PlayedAt.AddHours(7).Date, d.PlayDurationSeconds })
            .ToListAsync(ct);

        // Qualified Demo Plays: >= 10s or still open (null), filtering out accidental 1s-9s opens
        var periodQualifiedDemos = periodAllDemos
            .Where(d => !d.PlayDurationSeconds.HasValue || d.PlayDurationSeconds.Value >= 10)
            .ToList();

        var periodWishlists = await db.Wishlists.AsNoTracking()
            .Where(w => !adminUserIds.Contains(w.UserId) && w.AddedAt >= start && w.AddedAt < endExclusive)
            .Select(w => new { w.GameId, w.UserId })
            .ToListAsync(ct);

        var netPaidOrders = periodOrders
            .Where(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved)
            .ToList();

        var vnStartDate = (start + VnOffset).Date;
        var vnEndInclusiveDate = (endExclusive.AddTicks(-1) + VnOffset).Date;
        if (vnEndInclusiveDate < vnStartDate) vnEndInclusiveDate = vnStartDate;

        var dailyTrend = new List<AnalyticsTrendPointDto>();
        var weeklyTrend = new List<AnalyticsTrendPointDto>();
        var monthlyTrend = new List<AnalyticsTrendPointDto>();

        if (duration.TotalDays <= 31)
        {
            for (var date = vnStartDate; date <= vnEndInclusiveDate; date = date.AddDays(1))
            {
                var rev = netPaidOrders.Where(o => o.VnDate == date && o.TotalAmount > 0).Sum(o => o.TotalAmount);
                var purchases = netPaidOrders.Where(o => o.VnDate == date).SelectMany(o => o.Items).Count(x => x.LineTotal > 0);
                var dls = periodDownloads.Count(d => d.VnDate == date);
                var regs = periodNewUsers.Count(d => d == date);
                var plays = periodQualifiedDemos.Count(d => d.VnDate == date);
                dailyTrend.Add(new AnalyticsTrendPointDto(date.ToString("yyyy-MM-dd"), rev, dls, regs, plays, purchases));
            }
        }
        else if (duration.TotalDays <= 365)
        {
            var weeksCount = (int)Math.Ceiling(duration.TotalDays / 7.0);
            for (int i = weeksCount; i >= 0; i--)
            {
                var monday = vnEndInclusiveDate.AddDays(-((int)vnEndInclusiveDate.DayOfWeek - (int)DayOfWeek.Monday + 7) % 7).AddDays(-i * 7);
                if (monday < vnStartDate.AddDays(-6)) continue;
                var nextMonday = monday.AddDays(7);
                var label = $"{monday:MM-dd} to {monday.AddDays(6):MM-dd}";

                var rev = netPaidOrders.Where(o => o.VnDate >= monday && o.VnDate < nextMonday && o.TotalAmount > 0).Sum(o => o.TotalAmount);
                var purchases = netPaidOrders.Where(o => o.VnDate >= monday && o.VnDate < nextMonday).SelectMany(o => o.Items).Count(x => x.LineTotal > 0);
                var dls = periodDownloads.Count(d => d.VnDate >= monday && d.VnDate < nextMonday);
                var regs = periodNewUsers.Count(d => d >= monday && d < nextMonday);
                var plays = periodQualifiedDemos.Count(d => d.VnDate >= monday && d.VnDate < nextMonday);
                weeklyTrend.Add(new AnalyticsTrendPointDto(label, rev, dls, regs, plays, purchases));
            }
        }
        else
        {
            var monthsCount = (vnEndInclusiveDate.Year - vnStartDate.Year) * 12 + vnEndInclusiveDate.Month - vnStartDate.Month;
            for (int i = monthsCount; i >= 0; i--)
            {
                var firstOfMonth = new DateTime(vnEndInclusiveDate.Year, vnEndInclusiveDate.Month, 1).AddMonths(-i);
                if (firstOfMonth < new DateTime(vnStartDate.Year, vnStartDate.Month, 1)) continue;
                var firstOfNextMonth = firstOfMonth.AddMonths(1);
                var label = firstOfMonth.ToString("yyyy-MM");

                var rev = netPaidOrders.Where(o => o.VnDate >= firstOfMonth && o.VnDate < firstOfNextMonth && o.TotalAmount > 0).Sum(o => o.TotalAmount);
                var purchases = netPaidOrders.Where(o => o.VnDate >= firstOfMonth && o.VnDate < firstOfNextMonth).SelectMany(o => o.Items).Count(x => x.LineTotal > 0);
                var dlsCount = periodDownloads.Count(d => d.VnDate >= firstOfMonth && d.VnDate < firstOfNextMonth);
                var regs = periodNewUsers.Count(d => d >= firstOfMonth && d < firstOfNextMonth);
                var plays = periodQualifiedDemos.Count(d => d.VnDate >= firstOfMonth && d.VnDate < firstOfNextMonth);
                monthlyTrend.Add(new AnalyticsTrendPointDto(label, rev, dlsCount, regs, plays, purchases));
            }
        }

        // User Stats (batched in-memory aggregation; GamesPurchased counts paid items only)
        var nonAdminUsers = await db.Users.AsNoTracking()
            .Where(u => !adminUserIds.Contains(u.Id))
            .Select(u => new { u.Id, u.Email, u.FullName, u.CreatedAt })
            .ToListAsync(ct);

        var paidItemsCountByUser = netPaidOrders
            .GroupBy(o => o.UserId)
            .ToDictionary(g => g.Key, g => g.SelectMany(o => o.Items).Count(i => i.LineTotal > 0));
        var spentByUser = netPaidOrders
            .GroupBy(o => o.UserId)
            .ToDictionary(g => g.Key, g => g.Sum(x => x.TotalAmount));
        var demoCountByUser = periodQualifiedDemos
            .Where(d => d.UserId.HasValue)
            .GroupBy(d => d.UserId!.Value)
            .ToDictionary(g => g.Key, g => g.Count());

        var userStatsList = nonAdminUsers.Select(u =>
        {
            var purchasedCount = paidItemsCountByUser.GetValueOrDefault(u.Id, 0);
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

        // Game Stats (batched in-memory aggregation + Single-Unit Conversion Rule)
        var allGames = await db.Games.AsNoTracking().ToListAsync(ct);
        var totalOwnershipByGame = await db.UserGames.AsNoTracking()
            .Where(ug => !adminUserIds.Contains(ug.UserId))
            .GroupBy(ug => ug.GameId)
            .Select(g => new { GameId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.GameId, x => x.Count, ct);

        var paidBuyersByGame = netPaidOrders
            .SelectMany(o => o.Items.Where(i => i.LineTotal > 0).Select(i => new { i.GameId, o.UserId }))
            .GroupBy(x => x.GameId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.UserId).ToHashSet());

        var periodOrderItemsFlat = periodOrders.SelectMany(o => o.Items.Select(i => new { o.Status, i.GameId, i.LineTotal })).ToList();
        var gameStatsList = new List<DetailedGameStatDto>();
        var gameConversions = new List<GameConversionDto>();

        foreach (var g in allGames)
        {
            var wishlistCount = periodWishlists.Count(w => w.GameId == g.Id);
            var gItems = periodOrderItemsFlat.Where(i => i.GameId == g.Id).ToList();
            var grossPurchases = gItems.Count(i => i.LineTotal > 0);
            var netPurchases = gItems.Count(i => i.LineTotal > 0 && (i.Status == OrderStatus.Paid || i.Status == OrderStatus.CancellationPending || i.Status == OrderStatus.CancellationApproved));
            var freeClaims = gItems.Count(i => i.LineTotal == 0 && (i.Status == OrderStatus.Paid || i.Status == OrderStatus.CancellationPending || i.Status == OrderStatus.CancellationApproved));
            var totalRev = gItems.Where(i => i.LineTotal > 0 && (i.Status == OrderStatus.Paid || i.Status == OrderStatus.CancellationPending || i.Status == OrderStatus.CancellationApproved)).Sum(i => i.LineTotal);
            var downloadsCount = periodDownloads.Count(d => d.GameId == g.Id);
            var rawDemoPlays = periodAllDemos.Count(d => d.GameId == g.Id);
            var gameDemos = periodQualifiedDemos.Where(d => d.GameId == g.Id).ToList();
            var demoPlaysCount = gameDemos.Count;
            var ownershipCount = totalOwnershipByGame.GetValueOrDefault(g.Id, 0);

            var paidBuyersSet = paidBuyersByGame.GetValueOrDefault(g.Id) ?? [];

            var demoUserSet = gameDemos.Where(d => d.UserId.HasValue).Select(d => d.UserId!.Value).ToHashSet();
            var demoConvertedUsers = demoUserSet.Count(uid => paidBuyersSet.Contains(uid));
            double playToPurchaseRate = demoUserSet.Count > 0
                ? Math.Round(demoConvertedUsers * 100.0 / demoUserSet.Count, 1)
                : 0;

            var wishlistUserSet = periodWishlists.Where(w => w.GameId == g.Id).Select(w => w.UserId).ToHashSet();
            var wishlistConvertedUsers = wishlistUserSet.Count(uid => paidBuyersSet.Contains(uid));
            double wishlistToPurchaseRate = wishlistUserSet.Count > 0
                ? Math.Round(wishlistConvertedUsers * 100.0 / wishlistUserSet.Count, 1)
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
                ownershipCount,
                rawDemoPlays,
                demoUserSet.Count,
                demoConvertedUsers,
                wishlistUserSet.Count,
                wishlistConvertedUsers,
                wishlistToPurchaseRate));

            gameConversions.Add(new GameConversionDto(
                g.Id,
                g.Title,
                playToPurchaseRate,
                wishlistToPurchaseRate,
                demoUserSet.Count,
                demoConvertedUsers,
                wishlistUserSet.Count,
                wishlistConvertedUsers,
                demoPlaysCount));
        }

        gameStatsList = gameStatsList.OrderByDescending(gs => gs.TotalRevenue).ThenByDescending(gs => gs.Downloads).ToList();
        var topDownloadedGames = gameStatsList
            .Where(g => g.Downloads > 0)
            .OrderByDescending(g => g.Downloads)
            .Take(10)
            .Select(g => new GameDownloadStatDto(g.Id, g.Title, g.Downloads))
            .ToList();

        var topDemoPlayedGames = gameStatsList
            .Where(g => g.DemoPlays > 0)
            .OrderByDescending(g => g.DemoPlays)
            .Take(10)
            .Select(g =>
            {
                var durations = periodQualifiedDemos.Where(d => d.GameId == g.Id && d.PlayDurationSeconds.HasValue).Select(d => d.PlayDurationSeconds!.Value).ToList();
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

    private async Task<AnalyticsTimeSummaryDto> GetSummaryForRangeAsync(DateTime start, DateTime endExclusive, HashSet<Guid> adminUserIds, CancellationToken ct)
    {
        var periodOrders = await db.Orders.AsNoTracking()
            .Include(o => o.Items)
            .Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved || o.Status == OrderStatus.Refunded)
                && (o.CompletedAt ?? o.CreatedAt) >= start && (o.CompletedAt ?? o.CreatedAt) < endExclusive)
            .Select(o => new { o.Status, o.TotalAmount, Items = o.Items.Select(i => i.LineTotal).ToList() })
            .ToListAsync(ct);

        var revenue = periodOrders
            .Where(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved) && o.TotalAmount > 0)
            .Sum(o => o.TotalAmount);
        var ordersCount = periodOrders
            .Count(o => (o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved) && o.TotalAmount > 0);
        var grossPurchases = periodOrders.SelectMany(o => o.Items).Count(lt => lt > 0);
        var netPurchases = periodOrders
            .Where(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved)
            .SelectMany(o => o.Items).Count(lt => lt > 0);
        var freeClaims = periodOrders
            .Where(o => o.Status == OrderStatus.Paid || o.Status == OrderStatus.CancellationPending || o.Status == OrderStatus.CancellationApproved)
            .SelectMany(o => o.Items).Count(lt => lt == 0);

        var downloads = await db.DownloadHistories.CountAsync(
            d => !adminUserIds.Contains(d.UserId) && d.DownloadStatus != DownloadHistoryStatus.Cancelled && d.DownloadedAt >= start && d.DownloadedAt < endExclusive,
            ct);

        var registrations = await db.Users.CountAsync(
            u => !adminUserIds.Contains(u.Id) && u.CreatedAt >= start && u.CreatedAt < endExclusive,
            ct);

        var demoPlays = await db.DemoPlayHistories.CountAsync(
            d => (d.UserId == null || !adminUserIds.Contains(d.UserId.Value))
                && (!d.PlayDurationSeconds.HasValue || d.PlayDurationSeconds.Value >= 10)
                && d.PlayedAt >= start && d.PlayedAt < endExclusive,
            ct);

        return new AnalyticsTimeSummaryDto(revenue, ordersCount, downloads, registrations, demoPlays, grossPurchases, netPurchases, freeClaims);
    }
}
