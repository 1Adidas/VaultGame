namespace GameVault.Domain.Enums;

public static class GameStatus
{
    public const string Draft = "Draft";
    public const string Published = "Published";
    public const string Archived = "Archived";
}

public static class OrderStatus
{
    public const string Pending = "Pending";
    public const string Paid = "Paid";
    public const string Failed = "Failed";
    public const string Cancelled = "Cancelled";
    public const string Expired = "Expired";
    public const string Refunded = "Refunded";
    public const string CancellationPending = "CancellationPending";
    public const string CancellationApproved = "CancellationApproved";
}

public static class PaymentStatus
{
    public const string Pending = "Pending";
    public const string Success = "Success";
    public const string Failed = "Failed";
    public const string Expired = "Expired";
    public const string Refunded = "Refunded";
}

public static class NotificationType
{
    public const string OrderPaid = "OrderPaid";
    public const string PaymentFailed = "PaymentFailed";
    public const string ReviewApproved = "ReviewApproved";
    public const string System = "System";
    public const string Promo = "Promo";
    public const string CancellationRequest = "CancellationRequest";
    public const string CancellationApproved = "CancellationApproved";
    public const string LatePayment = "LatePayment";
    public const string RefundCompleted = "RefundCompleted";
}

public static class LatePaymentStatus
{
    public const string PendingReview = "PendingReview";
    public const string ApprovedToPaid = "ApprovedToPaid";
    public const string MarkedForRefund = "MarkedForRefund";
    public const string Ignored = "Ignored";
}

public static class CancellationRequestStatus
{
    public const string Pending = "Pending";
    public const string Approved = "Approved";
    public const string AwaitingBankInfo = "AwaitingBankInfo";
    public const string Rejected = "Rejected";
    public const string Refunded = "Refunded";
}

public static class RefundSource
{
    public const string Customer = "Customer";
    public const string GameRevoked = "GameRevoked";
}

public static class DownloadHistoryStatus
{
    public const string Initiated = "Initiated";
    public const string Downloading = "Downloading";
    public const string Completed = "Completed";
    public const string Failed = "Failed";
    public const string Cancelled = "Cancelled";
}

public static class AuthTokenPurpose
{
    public const string RegisterOtp = "RegisterOtp";
    public const string PasswordReset = "PasswordReset";
    public const string EmailVerification = "EmailVerification";
}

public static class RoleNames
{
    public const string Customer = "Customer";
    public const string Admin = "Admin";
}
