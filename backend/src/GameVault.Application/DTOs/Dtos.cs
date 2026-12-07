namespace GameVault.Application.DTOs;

public record SendRegisterOtpRequest(string Email);
public record RegisterRequest(string Email, string Password, string FullName, string? OtpCode = null);
public record LoginRequest(string Email, string Password);
public record RefreshTokenRequest(string RefreshToken);
public record ForgotPasswordRequest(string Email);
public record ResetPasswordRequest(string Token, string NewPassword);
public record GoogleLoginRequest(string IdToken);
public record VerifyResetCodeRequest(string Email, string Code);
public record ChangePasswordRequest(string CurrentPassword, string NewPassword);

public record AuthResponse(
    string AccessToken,
    string RefreshToken,
    DateTime AccessTokenExpiresAt,
    UserDto User);

public record VerifyEmailRequest(string Email, string OtpCode);
public record UserDto(Guid Id, string Email, string FullName, string? AvatarUrl, IReadOnlyList<string> Roles);
public record UserProfileDto(Guid Id, string Email, string FullName, string? AvatarUrl, DateOnly? DateOfBirth, DateTime CreatedAt, IReadOnlyList<string> Roles, bool IsLibraryPublic, bool IsPurchaseHistoryPublic, bool HasPassword = true);
public record PublicUserProfileDto(Guid Id, string FullName, string? AvatarUrl, DateTime CreatedAt, bool IsLibraryPublic, bool IsPurchaseHistoryPublic);
public record UpdateProfileRequest(string FullName, DateOnly? DateOfBirth, string? AvatarUrl, bool IsLibraryPublic, bool IsPurchaseHistoryPublic);

public record GameListDto(
    Guid Id, string Title, string Slug, string ShortDescription,
    decimal Price, decimal? DiscountPrice, string Currency,
    decimal AvgRating, int ReviewCount, bool IsFeatured,
    string? PrimaryImageUrl, string CategoryName, int MinAge,
    int DownloadCount, bool HasDemo, int PurchaseCount = 0);

public record GameDetailDto(
    Guid Id, string Title, string Slug, string Description, string ShortDescription,
    string Developer, string? Publisher, DateOnly? ReleaseDate,
    decimal Price, decimal? DiscountPrice, string Currency, int MinAge,
    decimal AvgRating, int ReviewCount, int DemoPlayCount, int DownloadCount,
    string? SystemRequirements, string CategoryName,
    IReadOnlyList<string> Tags,
    IReadOnlyList<GameImageDto> Images,
    IReadOnlyList<GameVideoDto> Videos,
    UnityDemoDto? Demo,
    bool IsOwned, bool IsWishlisted,
    string? TitleEn, string? DescriptionEn, string? ShortDescriptionEn,
    string? TitleZh, string? DescriptionZh, string? ShortDescriptionZh,
    string Status, bool IsFeatured,
    bool HasFile = false, int PurchaseCount = 0, int FreeClaimCount = 0,
    bool IsDistributionRevoked = false, string? RevokeReason = null);

public record GameImageDto(Guid Id, string Url, string? Caption, bool IsPrimary);
public record GameVideoDto(Guid Id, string Url, string Title, string? ThumbnailUrl);
public record UnityDemoDto(Guid Id, string BuildUrl, string? BuildPath);

public record GameFilterRequest(
    string? Q, Guid? CategoryId, string? Tag, decimal? MinPrice, decimal? MaxPrice,
    int? MaxMinAge, decimal? MinRating, bool? Featured, bool? HasDemo, bool? Discounted, string? Sort = "newest",
    int Page = 1, int PageSize = 20, string? Status = null);

public record CreateGameRequest(
    string Title, string Slug, string Description, string ShortDescription,
    string? TitleEn, string? DescriptionEn, string? ShortDescriptionEn,
    string? TitleZh, string? DescriptionZh, string? ShortDescriptionZh,
    IReadOnlyList<Guid> CategoryIds, string Developer, string? Publisher, DateOnly? ReleaseDate,
    decimal Price, decimal? DiscountPrice, int MinAge, bool IsFeatured,
    string? SystemRequirements, IReadOnlyList<Guid>? TagIds, string Status = "Draft");

public record UpdateGameRequest(
    string Title, string Description, string ShortDescription,
    string? TitleEn, string? DescriptionEn, string? ShortDescriptionEn,
    string? TitleZh, string? DescriptionZh, string? ShortDescriptionZh,
    IReadOnlyList<Guid> CategoryIds, string Developer, string? Publisher, DateOnly? ReleaseDate,
    decimal Price, decimal? DiscountPrice, int MinAge, bool IsFeatured, string Status,
    string? SystemRequirements, IReadOnlyList<Guid>? TagIds);

public record UpdateGameStatusRequest(string Status);

public class TranslateGameTextRequest
{
    public string SourceLocale { get; set; } = "vi";
    public string? Title { get; set; }
    public string? Description { get; set; }
    public string? ShortDescription { get; set; }

    public TranslateGameTextRequest() { }
    public TranslateGameTextRequest(string sourceLocale, string? title, string? description, string? shortDescription)
    {
        SourceLocale = sourceLocale;
        Title = title;
        Description = description;
        ShortDescription = shortDescription;
    }
}

public class LocalizedGameText
{
    public string Title { get; set; } = "";
    public string Description { get; set; } = "";
    public string ShortDescription { get; set; } = "";

    public LocalizedGameText() { }
    public LocalizedGameText(string title, string description, string shortDescription)
    {
        Title = title;
        Description = description;
        ShortDescription = shortDescription;
    }
}

public class TranslateGameTextResponse
{
    public LocalizedGameText Vi { get; set; } = new();
    public LocalizedGameText En { get; set; } = new();
    public LocalizedGameText Zh { get; set; } = new();

    public TranslateGameTextResponse() { }
    public TranslateGameTextResponse(LocalizedGameText vi, LocalizedGameText en, LocalizedGameText zh)
    {
        Vi = vi;
        En = en;
        Zh = zh;
    }
}

public record CreateReviewRequest(byte? Rating, string? Title, string Comment, Guid? ParentId = null);
public record UpdateReviewRequest(byte? Rating, string Comment);
public record ReviewDto(Guid Id, Guid GameId, Guid UserId, string UserName, string? UserAvatarUrl, byte? Rating, string? Title, string Comment, bool IsVerifiedPurchase, DateTime CreatedAt, Guid? ParentId = null, string? UserRole = null);

public record OrderCancellationRequestDto(
    Guid Id, string Status, string Reason, string? AdminNote,
    string? RefundMethod, string? RefundReference,
    DateTime CreatedAt, DateTime? ReviewedAt, DateTime? RefundedAt,
    string? RefundBankName = null, string? RefundAccountNumber = null, string? RefundAccountHolder = null,
    string? EvidenceImageUrl = null, string? RefundReceiptImageUrl = null,
    string Source = "Customer", Guid? GameId = null, decimal? RefundAmount = null);

public record CreateOrderRequest(IReadOnlyList<Guid> GameIds);
public record OrderDto(
    Guid Id, string OrderCode, string Status, decimal TotalAmount, string Currency, DateTime CreatedAt,
    IReadOnlyList<OrderItemDto> Items, string? CancelReason = null, string? AdminNote = null,
    DateTime? CompletedAt = null, string? RefundMethod = null, string? RefundReference = null,
    DateTime? RefundedAt = null, IReadOnlyList<OrderCancellationRequestDto>? CancellationRequests = null,
    int MaxCancellationAttempts = 3, bool IsRefundEligible = true, string? RefundIneligibleReason = null,
    string? RefundReceiptImageUrl = null);
public record OrderItemDto(Guid GameId, string GameTitle, string GameSlug, string? GameCoverUrl, decimal UnitPrice, decimal LineTotal);

public record PaymentDto(Guid Id, Guid OrderId, string Status, decimal Amount, string? QrImageUrl, string? QrContent, DateTime? ExpiresAt, string OrderCode);
public record PaymentStatusDto(Guid Id, string Status, DateTime? PaidAt);

public record LibraryGameDto(
    Guid GameId, string Title, string Slug, string? CoverUrl, DateTime AcquiredAt, string? Version, DateTime? LastDownloadAt,
    bool IsHidden = false, string GameStatus = "Published", bool IsDistributionRevoked = false, string? RevokeReason = null,
    bool CanRemove = false, int PlayTimeMinutes = 0);
public record DownloadLinkDto(string Url, DateTime ExpiresAt, string FileName, long FileSizeBytes, Guid? RequestId = null);
public record DownloadStatusUpdateRequest(string Status);
public record RecordPlayTimeRequest(int Seconds);
public record LaunchAuthorizeDto(bool Authorized, string LaunchToken, DateTime ExpiresAt, Guid GameId);

public record AiChatRequest(string Message, string Locale = "vi", Guid? SessionId = null);
public record AiChatResponse(Guid SessionId, string Answer, IReadOnlyList<GameListDto>? Games, string Source);

public record AdminStatsDto(
    decimal TotalRevenue, int TotalOrders, int TotalUsers, int TotalGames,
    int TotalDownloads, int TotalDemoPlays, IReadOnlyList<TopGameDto> TopGames,
    IReadOnlyList<DemoPlayHistoryDto> RecentDemoPlays,
    int TotalPurchases = 0, int TotalFreeClaims = 0, int PendingLatePayments = 0, int PendingRefunds = 0,
    int OverdueRefundsCount = 0);

public record DemoPlayHistoryDto(
    Guid Id, string GameTitle, string? UserFullName, string? UserEmail, DateTime PlayedAt, int? PlayDurationSeconds);

public record TopGameDto(Guid Id, string Title, int DownloadCount, decimal Revenue, int PurchaseCount = 0);

public record CategoryDto(Guid Id, string Name, string Slug);
public record TagDto(Guid Id, string Name, string Slug);
public record NotificationDto(Guid Id, string Type, string Title, string Message, bool IsRead, DateTime CreatedAt, string? RelatedEntityType = null, Guid? RelatedEntityId = null, string? Metadata = null);

public record SePayWebhookPayload(string TransactionId, string OrderCode, decimal Amount, string Status, long Timestamp, string Signature, DateTime? PaidAt = null, string? RawBody = null);

public record SePayWebhookBody(
    long Id,
    string Gateway,
    string TransactionDate,
    string AccountNumber,
    string SubAccount,
    string? Code,
    string Content,
    string TransferType,
    string Description,
    decimal TransferAmount,
    decimal Accumulated,
    string ReferenceCode
);

public record AdminOrderDto(
    Guid Id, string OrderCode, string BuyerEmail, string BuyerFullName,
    decimal TotalAmount, string Status, DateTime CreatedAt, IReadOnlyList<AdminOrderItemDto> Items,
    string? CancelReason = null, string? AdminNote = null,
    DateTime? CompletedAt = null, string? RefundMethod = null, string? RefundReference = null,
    DateTime? RefundedAt = null, IReadOnlyList<OrderCancellationRequestDto>? CancellationRequests = null,
    string? DownloadUsageSummary = null, int PlayTimeMinutes = 0, bool IsOverdueRefund = false,
    string? RefundReceiptImageUrl = null);

public record AdminOrderItemDto(string GameTitle, decimal UnitPrice, decimal LineTotal);

public record AdminUserDto(Guid Id, string Email, string FullName, DateOnly? DateOfBirth, DateTime CreatedAt, bool IsActive, IReadOnlyList<string> Roles, bool CanHardDelete = false);

public record RevenuePointDto(string Time, decimal Amount, int OrderCount = 0);
public record GameRevenueDto(string GameTitle, decimal Amount, int OrderCount = 0);
public record PaymentMethodRevenueDto(string Method, int OrderCount, decimal Amount);

public record AdminRevenueDto(
    decimal TotalRevenue,
    IReadOnlyList<RevenuePointDto> DailyRevenue,
    IReadOnlyList<RevenuePointDto> MonthlyRevenue,
    IReadOnlyList<GameRevenueDto> GameRevenue,
    decimal GrossRevenue = 0,
    decimal RefundedAmount = 0,
    decimal PendingPaymentAmount = 0,
    int PendingPaymentCount = 0,
    decimal PendingRefundAmount = 0,
    int PendingRefundCount = 0,
    int PendingLateReviewCount = 0,
    int PaidOrderCount = 0,
    int RefundedOrderCount = 0,
    decimal AverageOrderValue = 0,
    double RefundRatePercent = 0,
    decimal? PreviousNetRevenue = null,
    IReadOnlyList<PaymentMethodRevenueDto>? PaymentMethods = null,
    DateTime? GeneratedAtUtc = null);

public record AdminGameListDto(
    Guid Id, string Title, string Slug, decimal Price, string Status,
    bool HasFile, int DownloadCount, int WishlistCount, decimal AvgRating, int ReviewCount,
    string? CategoryName, string? CoverUrl, int DemoPlayCount,
    bool HasCover, bool HasTrailer, bool HasDemo,
    int PurchaseCount = 0, int FreeClaimCount = 0, bool HasOrders = false, bool IsDistributionRevoked = false);

public record UpdateDemoDurationRequest(int DurationSeconds, string? Token = null);
public record DemoPlaySessionDto(Guid HistoryId, string Token);

public record AnalyticsTimeSummaryDto(
    decimal Revenue, int Orders, int Downloads, int Registrations, int DemoPlays,
    int GrossPurchases = 0, int NetPurchases = 0, int FreeClaims = 0);
public record AnalyticsTrendPointDto(
    string Time, decimal Revenue, int Downloads, int Registrations, int DemoPlays,
    int Purchases = 0);
public record GameDownloadStatDto(Guid GameId, string Title, int DownloadCount);
public record GameDemoStatDto(Guid GameId, string Title, int DemoPlayCount, int AveragePlayTimeSeconds);
public record GameConversionDto(Guid GameId, string Title, double PlayToPurchaseRate, double WishlistToPurchaseRate);
public record DetailedUserStatDto(
    Guid Id,
    string Email,
    string FullName,
    DateTime CreatedAt,
    int GamesPurchased,
    decimal TotalSpent,
    int DemoPlays,
    string CustomerSegment
);

public record DetailedGameStatDto(
    Guid Id,
    string Title,
    decimal Price,
    string Status,
    int Downloads,
    int DemoPlays,
    int WishlistCount,
    decimal TotalRevenue,
    double DemoToPurchaseRate,
    int GrossPurchases = 0,
    int NetPurchases = 0,
    int FreeClaims = 0,
    int OwnershipCount = 0
);

public record AdminAnalyticsDto(
    AnalyticsTimeSummaryDto SelectedPeriod,
    AnalyticsTimeSummaryDto PreviousPeriod,
    IReadOnlyList<AnalyticsTrendPointDto> DailyTrend,
    IReadOnlyList<AnalyticsTrendPointDto> WeeklyTrend,
    IReadOnlyList<AnalyticsTrendPointDto> MonthlyTrend,
    IReadOnlyList<GameDownloadStatDto> TopDownloadedGames,
    IReadOnlyList<GameDemoStatDto> TopDemoPlayedGames,
    IReadOnlyList<GameConversionDto> GameConversions,
    IReadOnlyList<DetailedUserStatDto> UserStats,
    IReadOnlyList<DetailedGameStatDto> GameStats
);

public record ResendVerificationRequest(string Email);
public record RequestCancellationRequest(string Reason, string? BankName = null, string? BankAccountNumber = null, string? BankAccountHolder = null, string? EvidenceImageUrl = null);
public record ApproveCancellationRequest(string AdminNote, string? RefundMethod = null, string? RefundReference = null);
public record RejectCancellationRequest(string AdminNote);
public record CompleteRefundRequest(string RefundReference, string? RefundMethod = null, string? AdminNote = null, string? RefundReceiptImageUrl = null);
public record RevokeGameDistributionRequest(bool Revoke, string? Reason = null);
public record RevokeImpactPreviewDto(
    int OwnerCount,
    int PaidOrderCount,
    decimal TotalRefundAmount,
    int FreeOrGiftCount,
    int PendingOrderCount);
public record RevokeGameResultDto(
    bool Success,
    int RevokedOwnersCount,
    int RefundsCreatedCount,
    int RefundsUpdatedCount,
    int PendingOrdersCancelledCount,
    decimal TotalRefundAmount,
    IReadOnlyList<string> FailedOrderCodes);
public record SubmitRefundBankInfoRequest(string BankName, string AccountNumber, string AccountHolder);

public record LatePaymentDto(
    Guid Id, Guid OrderId, string OrderCode, string BuyerEmail, string BuyerFullName,
    string TransactionId, decimal Amount, decimal OrderAmount,
    DateTime ProviderPaidAt, DateTime ReceivedAt, string Status, string Reason,
    string? AdminNote, DateTime? ReviewedAt);

public record ReconcileLatePaymentRequest(string Action, string AdminNote, string? RefundReference = null);
public record AdminAuditLogDto(
    Guid Id, string AdminEmail, string Action, string TargetEntityType, string? TargetEntityId,
    string? Details, string? IpAddress, DateTime CreatedAt);
public record ToggleUserActiveRequest(string? Reason = null);
