export type OrderFilterTab = "all" | "normal" | "cancelled" | "refund" | "late";

/**
 * Classifies an order status into a non-overlapping admin OrdersTab filter bucket.
 */
export function matchesOrderTab(status: string, tab: OrderFilterTab): boolean {
  if (tab === "all") return true;
  if (tab === "normal") {
    return status === "Paid" || status === "Pending" || status === "Expired";
  }
  if (tab === "cancelled") {
    return status === "Cancelled" || status === "Failed";
  }
  if (tab === "refund") {
    return (
      status === "CancellationPending" ||
      status === "CancellationApproved" ||
      status === "Refunded"
    );
  }
  return true;
}

/**
 * Preserves 0 as a valid 100% promotional discount instead of coercing 0 -> null.
 */
export function normalizeDiscountPrice(discountPrice: number | null | undefined): number | null {
  return discountPrice !== undefined && discountPrice !== null ? discountPrice : null;
}

/**
 * Computes remaining QR countdown seconds and expiration flag cleanly.
 */
export function computeQrCountdown(expiresAtIso: string | undefined, nowMs = Date.now()): {
  secondsLeft: number;
  isExpired: boolean;
} {
  if (!expiresAtIso) {
    return { secondsLeft: 180, isExpired: false };
  }
  const normalizedIso =
    /^\d{4}-\d{2}-\d{2}T/.test(expiresAtIso) && !/(Z|[+-]\d{2}:\d{2})$/i.test(expiresAtIso)
      ? `${expiresAtIso}Z`
      : expiresAtIso;
  const expiresMs = new Date(normalizedIso).getTime();
  if (Number.isNaN(expiresMs)) {
    return { secondsLeft: 0, isExpired: true };
  }
  const diffSeconds = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
  return {
    secondsLeft: diffSeconds,
    isExpired: diffSeconds <= 0,
  };
}

/**
 * Computes integer discount percentage (including 100% when discounted to 0 VND).
 */
export function computeDiscountPercent(
  originalPrice: number,
  discountPrice: number | null | undefined,
): number {
  if (typeof discountPrice !== "number" || originalPrice <= 0 || discountPrice >= originalPrice || discountPrice < 0) {
    return 0;
  }
  return Math.round((1 - discountPrice / originalPrice) * 100);
}

/**
 * Computes total storefront pages with a safe minimum of 1 page.
 */
export function computeTotalPages(totalItems: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(Math.max(0, totalItems) / pageSize));
}

