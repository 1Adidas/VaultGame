using GameVault.Application.Common;
using GameVault.Application.DTOs;

namespace GameVault.Application.Interfaces;

public interface IAuthService
{
    Task SendRegisterOtpAsync(SendRegisterOtpRequest request, CancellationToken ct = default);
    Task<AuthResponse> RegisterAsync(RegisterRequest request, CancellationToken ct = default);
    Task<AuthResponse> LoginAsync(LoginRequest request, CancellationToken ct = default);
    Task<AuthResponse> RefreshAsync(RefreshTokenRequest request, CancellationToken ct = default);
    Task LogoutAsync(Guid userId, Guid? sessionId = null, CancellationToken ct = default);
    Task<AuthResponse> CreateHandoffSessionAsync(Guid userId, string clientType = "Launcher", CancellationToken ct = default);
    Task<AuthResponse> ChangePasswordAsync(Guid userId, ChangePasswordRequest request, CancellationToken ct = default);
    Task ForgotPasswordAsync(ForgotPasswordRequest request, CancellationToken ct = default);
    Task ResetPasswordAsync(ResetPasswordRequest request, CancellationToken ct = default);
    Task<AuthResponse> LoginWithGoogleAsync(GoogleLoginRequest request, CancellationToken ct = default);
    Task ResendVerificationEmailAsync(ResendVerificationRequest request, CancellationToken ct = default);
    Task<AuthResponse> VerifyEmailAsync(VerifyEmailRequest request, CancellationToken ct = default);
    Task<bool> VerifyResetCodeAsync(string email, string code, CancellationToken ct = default);
}

public interface IGameService
{
    Task<PagedResult<GameListDto>> GetGamesAsync(GameFilterRequest filter, string locale = "vi", CancellationToken ct = default);
    Task<GameDetailDto?> GetBySlugAsync(string slug, Guid? userId, string locale = "vi", CancellationToken ct = default);
    Task<DemoPlaySessionDto> IncrementDemoPlayAsync(string slug, Guid? userId, CancellationToken ct = default);
    Task UpdateDemoPlayDurationAsync(Guid historyId, UpdateDemoDurationRequest request, Guid? userId, CancellationToken ct = default);
    Task<IReadOnlyList<CategoryDto>> GetCategoriesAsync(CancellationToken ct = default);
    Task<IReadOnlyList<TagDto>> GetTagsAsync(CancellationToken ct = default);
}

public interface IReviewService
{
    Task<IReadOnlyList<ReviewDto>> GetByGameSlugAsync(string slug, CancellationToken ct = default);
    Task<(IReadOnlyList<ReviewDto> Items, int TotalRootReviews)> GetByGameSlugPagedAsync(string slug, int? page, int? pageSize, CancellationToken ct = default);
    Task<ReviewDto> CreateAsync(Guid gameId, Guid userId, CreateReviewRequest request, CancellationToken ct = default);
    Task<ReviewDto> UpdateAsync(Guid reviewId, Guid userId, UpdateReviewRequest request, CancellationToken ct = default);
    Task DeleteAsync(Guid reviewId, Guid userId, bool isAdmin, CancellationToken ct = default);
}

public interface IWishlistService
{
    Task<IReadOnlyList<GameListDto>> GetAsync(Guid userId, CancellationToken ct = default);
    Task AddAsync(Guid userId, Guid gameId, CancellationToken ct = default);
    Task RemoveAsync(Guid userId, Guid gameId, CancellationToken ct = default);
}

public interface IOrderService
{
    Task<OrderDto> CreateAsync(Guid userId, CreateOrderRequest request, CancellationToken ct = default);
    Task<IReadOnlyList<OrderDto>> GetByUserAsync(Guid userId, CancellationToken ct = default);
    Task<OrderDto?> GetByIdAsync(Guid userId, Guid orderId, CancellationToken ct = default);
    Task ResendReceiptEmailAsync(Guid userId, Guid orderId, CancellationToken ct = default);
    Task RequestCancellationAsync(Guid userId, Guid orderId, RequestCancellationRequest request, CancellationToken ct = default);
    Task SubmitRefundBankInfoAsync(Guid userId, Guid orderId, SubmitRefundBankInfoRequest request, CancellationToken ct = default);
    Task CancelPendingOrderAsync(Guid userId, Guid orderId, CancellationToken ct = default);
}

public interface IPaymentService
{
    Task<PaymentDto> InitiatePaymentAsync(Guid userId, Guid orderId, CancellationToken ct = default);
    Task<PaymentStatusDto> GetStatusAsync(Guid userId, Guid paymentId, CancellationToken ct = default);
    Task HandleWebhookAsync(SePayWebhookPayload payload, CancellationToken ct = default);
    Task SimulatePaymentAsync(Guid paymentId, Guid? userId = null, bool isAdmin = false, CancellationToken ct = default);
}

public interface ILibraryService
{
    Task<IReadOnlyList<LibraryGameDto>> GetLibraryAsync(Guid userId, bool includeHidden = false, bool isPublicView = false, CancellationToken ct = default);
    Task<DownloadLinkDto> GetDownloadLinkAsync(Guid userId, Guid gameId, CancellationToken ct = default);
    Task<(Stream Stream, string FileName, string ContentType, long FileSizeBytes)> OpenInstallerStreamAsync(Guid userId, Guid gameId, Guid requestId, CancellationToken ct = default);
    Task UpdateDownloadStatusAsync(Guid userId, Guid gameId, Guid requestId, string status, CancellationToken ct = default);
    Task<LaunchAuthorizeDto> AuthorizeLaunchAsync(Guid userId, Guid gameId, CancellationToken ct = default);
    Task<int> RecordPlayTimeAsync(Guid userId, Guid gameId, int seconds, CancellationToken ct = default);
    Task HideGameAsync(Guid userId, Guid gameId, CancellationToken ct = default);
    Task RestoreGameAsync(Guid userId, Guid gameId, CancellationToken ct = default);
    Task RemoveFromLibraryAsync(Guid userId, Guid gameId, CancellationToken ct = default);
}

public interface IAiService
{
    Task<AiChatResponse> ChatAsync(Guid? userId, AiChatRequest request, CancellationToken ct = default);
    Task<IReadOnlyList<object>> GetHistoryAsync(Guid? userId, Guid? sessionId, CancellationToken ct = default);
    Task DeleteSessionAsync(Guid? userId, Guid sessionId, CancellationToken ct = default);
}

public interface IAdminService
{
    Task<GameDetailDto> CreateGameAsync(CreateGameRequest request, CancellationToken ct = default);
    Task<GameDetailDto> UpdateGameAsync(Guid id, UpdateGameRequest request, CancellationToken ct = default);
    Task DeleteGameAsync(Guid id, CancellationToken ct = default);
    Task PublishGameAsync(Guid id, CancellationToken ct = default);
    Task<RevokeImpactPreviewDto> GetRevokeImpactPreviewAsync(Guid id, CancellationToken ct = default);
    Task<RevokeGameResultDto> SetGameDistributionRevokedAsync(Guid id, RevokeGameDistributionRequest request, CancellationToken ct = default);
    Task<AdminStatsDto> GetStatsAsync(CancellationToken ct = default);
    Task<IReadOnlyList<AdminOrderDto>> GetAdminOrdersAsync(CancellationToken ct = default);
    Task<(IReadOnlyList<AdminOrderDto> Items, int Total)> GetAdminOrdersPagedAsync(int? page, int? pageSize, string? q = null, string? status = null, string? source = null, CancellationToken ct = default);
    Task<IReadOnlyList<AdminUserDto>> GetAdminUsersAsync(CancellationToken ct = default);
    Task<(IReadOnlyList<AdminUserDto> Items, int Total)> GetAdminUsersPagedAsync(int? page, int? pageSize, string? q = null, CancellationToken ct = default);
    Task ToggleUserActiveAsync(Guid userId, string? reason = null, CancellationToken ct = default);
    Task<AdminRevenueDto> GetRevenueDetailsAsync(DateTime? from = null, DateTime? to = null, CancellationToken ct = default);
    Task<IReadOnlyList<AdminGameListDto>> GetAdminGamesAsync(CancellationToken ct = default);
    Task<(IReadOnlyList<AdminGameListDto> Items, int Total)> GetAdminGamesPagedAsync(int? page, int? pageSize, string? q = null, string? status = null, CancellationToken ct = default);
    Task CancelOrderAsync(Guid orderId, string? reason, CancellationToken ct = default);
    Task DeleteUserAsync(Guid userId, CancellationToken ct = default);
    Task<AdminAnalyticsDto> GetAnalyticsAsync(string? range, DateTime? startDate, DateTime? endDate, CancellationToken ct = default);
    Task ApproveCancellationAsync(Guid orderId, ApproveCancellationRequest request, CancellationToken ct = default);
    Task RejectCancellationAsync(Guid orderId, RejectCancellationRequest request, CancellationToken ct = default);
    Task CompleteRefundAsync(Guid orderId, CompleteRefundRequest request, CancellationToken ct = default);
    Task<IReadOnlyList<LatePaymentDto>> GetLatePaymentsAsync(CancellationToken ct = default);
    Task ReconcileLatePaymentAsync(Guid latePaymentId, ReconcileLatePaymentRequest request, CancellationToken ct = default);
    Task<IReadOnlyList<AdminAuditLogDto>> GetAuditLogsAsync(int limit = 100, CancellationToken ct = default);
    Task<TranslateGameTextResponse> TranslateGameTextAsync(TranslateGameTextRequest request, CancellationToken ct = default);
}

public interface IAuditLogService
{
    Task LogAsync(Guid? adminUserId, string adminEmail, string action, string targetEntityType, string? targetEntityId = null, string? details = null, string? ipAddress = null, CancellationToken ct = default);
}

public interface ICurrentUserContext
{
    Guid? UserId { get; }
    string? Email { get; }
    string? IpAddress { get; }
    string ClientType => "Web";
}

public interface IGoogleDriveService
{
    Task<(string FileId, string Url)> UploadAsync(Stream stream, string fileName, string mimeType, string folder, CancellationToken ct = default, bool makePublic = true);
    Task<string> GetDownloadUrlAsync(string fileId, CancellationToken ct = default);
    Task<(Stream Stream, long? ContentLength, string? ContentType)> OpenDownloadStreamAsync(string fileId, string? fallbackLocalOrUrl = null, CancellationToken ct = default);
    Task DeleteAsync(string fileId, CancellationToken ct = default);
    /// <summary>Downloads a file from Google Drive to the local wwwroot/uploads folder. Returns the local relative URL path.</summary>
    Task<string?> DownloadFileToLocalAsync(string driveFileId, string localRelativePath, CancellationToken ct = default);
    Task<string?> DownloadFileToPrivateAsync(string driveFileId, string privateRelativePath, CancellationToken ct = default);
}

public interface INotificationService
{
    Task<IReadOnlyList<NotificationDto>> GetAsync(Guid userId, CancellationToken ct = default);
    Task MarkReadAsync(Guid userId, Guid notificationId, CancellationToken ct = default);
    Task CreateAsync(Guid userId, string type, string title, string message, Guid? relatedId = null, string? relatedType = null, string? metadata = null, CancellationToken ct = default);
    Task ClearAllAsync(Guid userId, CancellationToken ct = default);
}

public interface IJwtTokenService
{
    string GenerateAccessToken(UserDto user, int tokenVersion = 1, Guid? sessionId = null);
    string GenerateRefreshToken();
    (string Hash, DateTime ExpiresAt) HashRefreshToken(string token);
}
