"use client";

import { useOrders, useLibrary } from "@/hooks/useGames";
import { getApiErrorMessage } from "@/lib/api/client";
import { formatPrice, formatDateTimeShort, resolveImageUrl } from "@/lib/utils";

interface OrderItemView {
  id?: string;
  gameId: string;
  gameTitle: string;
  gameSlug: string;
  gameCoverUrl?: string | null;
  unitPrice: number;
  lineTotal: number;
}

interface CancelRequestView {
  id: string;
  source?: string;
  status: string;
  reason: string;
  adminNote?: string | null;
  refundAmount?: number | null;
  refundMethod?: string | null;
  refundBankName?: string | null;
  refundAccountNumber?: string | null;
  refundAccountHolder?: string | null;
  refundReceiptImageUrl?: string | null;
  evidenceImageUrl?: string | null;
  createdAt: string;
}

interface OrderView {
  id: string;
  orderCode: string;
  status: string;
  totalAmount: number;
  currency?: string;
  createdAt: string;
  completedAt?: string | null;
  cancelReason?: string | null;
  adminNote?: string | null;
  canRequestCancel?: boolean;
  cancelIneligibleReason?: string | null;
  maxCancellationAttempts?: number;
  isRefundEligible?: boolean;
  refundIneligibleReason?: string | null;
  refundMethod?: string | null;
  refundReference?: string | null;
  refundedAt?: string | null;
  refundReceiptImageUrl?: string | null;
  items?: OrderItemView[];
  cancellationRequests?: CancelRequestView[];
}

interface LibraryItemView {
  gameId: string;
  lastDownloadAt?: string | null;
  playTimeMinutes?: number;
}
import { useLocale } from "next-intl";
import {
  Gamepad2,
  ShoppingBag,
  Mail,
  AlertOctagon,
  XCircle,
  Clock,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Zap,
  ChevronDown,
  ImagePlus,
  X
} from "lucide-react";

const POPULAR_VN_BANKS = [
  { code: "VCB", name: "Vietcombank" },
  { code: "MB", name: "MB Bank" },
  { code: "VPB", name: "VPBank" },
  { code: "TCB", name: "Techcombank" },
  { code: "BIDV", name: "BIDV" },
  { code: "CTG", name: "VietinBank" },
  { code: "ACB", name: "ACB" },
  { code: "TPB", name: "TPBank" },
  { code: "STB", name: "Sacombank" },
  { code: "VIB", name: "VIB" },
  { code: "HDB", name: "HDBank" },
  { code: "OCB", name: "OCB" },
  { code: "MSB", name: "MSB" },
  { code: "SHB", name: "SHB" },
  { code: "VBA", name: "Agribank" },
  { code: "EIB", name: "Eximbank" },
  { code: "LPB", name: "LPBank" },
  { code: "SSB", name: "SeABank" },
  { code: "CAKE", name: "Cake by VPBank" },
  { code: "TIMO", name: "Timo" },
];
import Link from "next/link";
import { useAuthStore } from "@/lib/auth/store";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api/client";
import { QRPaymentModal } from "@/components/payment/QRPaymentModal";
import { useToastStore } from "@/lib/toast/store";
import { confirmAction } from "@/lib/confirm/store";

export default function OrdersPage() {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";
  const router = useRouter();
  const { user, isHydrated } = useAuthStore();
  const { data, isLoading, refetch } = useOrders();
  const { data: libraryData } = useLibrary(true);

  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [bankFormOrderId, setBankFormOrderId] = useState<string | null>(null);
  const [submittingBankInfo, setSubmittingBankInfo] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [refundBankName, setRefundBankName] = useState("");
  const [bankDropdownOpen, setBankDropdownOpen] = useState(false);
  const [refundAccountNumber, setRefundAccountNumber] = useState("");
  const [refundAccountHolder, setRefundAccountHolder] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidencePreview, setEvidencePreview] = useState<string | null>(null);
  const [resendingEmailId, setResendingEmailId] = useState<string | null>(null);
  const [submittingCancel, setSubmittingCancel] = useState(false);
  const [activePayOrderId, setActivePayOrderId] = useState<string | null>(null);
  const [expandedRefunds, setExpandedRefunds] = useState<Record<string, boolean>>({});
  const { success: toastSuccess, error: toastError } = useToastStore();

  const formatRefundMethodLabel = (method?: string | null) => {
    if (!method) return isVi ? "Chuyển khoản ngân hàng" : isZh ? "银行转账" : "Bank Transfer";
    const m = method.trim().toLowerCase();
    if (m === "banktransfer" || m === "bank_transfer") {
      return isVi ? "Chuyển khoản ngân hàng" : isZh ? "银行转账" : "Bank Transfer";
    }
    if (m === "manual") return isVi ? "Thủ công" : isZh ? "手动退款" : "Manual";
    if (m === "sepay") return "SePay";
    return method;
  };

  const formatRequestStatusLabel = (status?: string | null) => {
    const s = (status || "").trim();
    if (s === "Pending") return isVi ? "Chờ duyệt" : isZh ? "待审核" : "Pending";
    if (s === "Approved") return isVi ? "Đã duyệt" : isZh ? "已批准" : "Approved";
    if (s === "Rejected") return isVi ? "Từ chối" : isZh ? "已拒绝" : "Rejected";
    if (s === "Refunded") return isVi ? "Đã hoàn tiền" : isZh ? "已退款" : "Refunded";
    return s;
  };

  const handleSubmitBankInfo = async (orderId: string) => {
    const matchedBank = POPULAR_VN_BANKS.find(
      (b) =>
        b.name.toLowerCase() === refundBankName.trim().toLowerCase() ||
        b.code.toLowerCase() === refundBankName.trim().toLowerCase()
    );
    if (!matchedBank) {
      toastError(isVi ? "Vui lòng chọn ngân hàng hợp lệ từ danh sách gợi ý." : "Please select a valid bank.");
      return;
    }
    const cleanAccNum = refundAccountNumber.trim();
    if (!/^\d{6,20}$/.test(cleanAccNum)) {
      toastError(isVi ? "Số tài khoản ngân hàng phải gồm 6–20 chữ số." : "Bank account number must be 6–20 digits.");
      return;
    }
    const cleanHolder = refundAccountHolder.trim();
    if (cleanHolder.length < 4 || /\d/.test(cleanHolder)) {
      toastError(isVi ? "Tên chủ tài khoản không hợp lệ (tối thiểu 4 ký tự, không chứa số)." : "Invalid account holder name.");
      return;
    }
    setSubmittingBankInfo(true);
    try {
      await api.post(`/orders/${orderId}/refund-bank-info`, {
        bankName: matchedBank.name,
        accountNumber: cleanAccNum,
        accountHolder: cleanHolder.toUpperCase(),
      });
      await refetch();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("gv:refresh-notifications"));
      }
      setBankFormOrderId(null);
      setRefundBankName("");
      setRefundAccountNumber("");
      setRefundAccountHolder("");
      toastSuccess(isVi ? "Đã gửi thông tin tài khoản nhận hoàn tiền!" : "Refund bank details submitted!");
    } catch (err: unknown) {
      toastError(getApiErrorMessage(err, "Không thể lưu thông tin tài khoản."));
    } finally {
      setSubmittingBankInfo(false);
    }
  };

  const handleCancelPending = async (orderId: string) => {
    const ok = await confirmAction({
      title: isVi ? "Hủy đơn hàng" : isZh ? "取消订单" : "Cancel Order",
      message: isVi ? "Bạn có chắc chắn muốn hủy đơn hàng này?" : isZh ? "您确定要取消此订单吗？" : "Are you sure you want to cancel this order?",
      danger: true,
    });
    if (!ok) {
      return;
    }
    setSubmittingCancel(true);
    try {
      await api.post(`/orders/${orderId}/cancel`);
      toastSuccess(isVi ? "Đã hủy đơn hàng thành công!" : isZh ? "订单已成功取消！" : "Order cancelled successfully!");
      refetch();
    } catch (e) {
      console.error(e);
      toastError(isVi ? "Hủy đơn hàng thất bại. Vui lòng thử lại!" : isZh ? "取消订单失败，请稍后重试！" : "Failed to cancel order. Please try again!");
    } finally {
      setSubmittingCancel(false);
    }
  };

  const handleResendReceipt = async (orderId: string) => {
    setResendingEmailId(orderId);
    try {
      await api.post(`/orders/${orderId}/resend`);
      toastSuccess(isVi ? "Đã gửi lại email hóa đơn thành công!" : isZh ? "收据邮件已成功重新发送！" : "Receipt email resent successfully!");
    } catch (e: unknown) {
      console.error(e);
      const errMsg = getApiErrorMessage(e);
      toastError(errMsg || (isVi ? "Gửi lại hóa đơn thất bại. Vui lòng thử lại!" : isZh ? "重新发送收据失败，请稍后重试！" : "Failed to resend receipt. Please try again!"));
    } finally {
      setResendingEmailId(null);
    }
  };

  const handleCancelRequest = async (orderId: string) => {
    const trimmedReason = cancelReason.trim();
    if (trimmedReason.length < 10) {
      toastError(
        isVi
          ? "Vui lòng nhập lý do hoàn tiền rõ ràng (tối thiểu 10 ký tự)."
          : isZh
            ? "请详细说明退款原因（至少 10 个字符）。"
            : "Please provide a clear refund reason (at least 10 characters)."
      );
      return;
    }
    const matchedBank = POPULAR_VN_BANKS.find(
      (b) =>
        b.name.toLowerCase() === refundBankName.trim().toLowerCase() ||
        b.code.toLowerCase() === refundBankName.trim().toLowerCase()
    );
    if (!matchedBank) {
      toastError(
        isVi
          ? "Vui lòng chọn ngân hàng hợp lệ từ danh sách gợi ý."
          : "Please select a valid bank from the list."
      );
      return;
    }
    const cleanAccNum = refundAccountNumber.trim();
    if (!/^\d{6,20}$/.test(cleanAccNum)) {
      toastError(
        isVi
          ? "Số tài khoản ngân hàng phải gồm 6–20 chữ số."
          : "Bank account number must be 6–20 digits."
      );
      return;
    }
    const cleanHolder = refundAccountHolder.trim();
    if (cleanHolder.length < 4 || /\d/.test(cleanHolder)) {
      toastError(
        isVi
          ? "Tên chủ tài khoản không hợp lệ (tối thiểu 4 ký tự, không chứa số)."
          : "Invalid account holder name (min 4 characters, no digits)."
      );
      return;
    }
    setSubmittingCancel(true);
    try {
      let evidenceImageUrl: string | undefined;
      if (evidenceFile) {
        const fd = new FormData();
        fd.append("file", evidenceFile);
        const uploadRes = await api.post<{ data?: { url?: string } }>(
          `/orders/${orderId}/cancel-evidence`,
          fd,
          { headers: { "Content-Type": "multipart/form-data" } }
        );
        evidenceImageUrl = uploadRes?.data?.data?.url;
      }

      await api.post(`/orders/${orderId}/cancel-request`, {
        reason: trimmedReason,
        bankName: matchedBank.name,
        bankAccountNumber: cleanAccNum,
        bankAccountHolder: cleanHolder.toUpperCase(),
        evidenceImageUrl,
      });
      await refetch();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("gv:refresh-notifications"));
      }
      toastSuccess(
        isVi
          ? "Đã gửi yêu cầu hủy đơn hàng & hoàn tiền thành công! Admin sẽ kiểm tra và hỗ trợ bạn."
          : isZh
            ? "已成功提交退款申请！管理员将审核并联系处理。"
            : "Cancellation & refund request submitted successfully! Admin will review and contact you."
      );
      setCancellingOrderId(null);
      setCancelReason("");
      setRefundBankName("");
      setRefundAccountNumber("");
      setRefundAccountHolder("");
      if (evidencePreview) URL.revokeObjectURL(evidencePreview);
      setEvidenceFile(null);
      setEvidencePreview(null);
    } catch (e: unknown) {
      console.error(e);
      const errMsg = getApiErrorMessage(e, isVi ? "Gửi yêu cầu thất bại. Vui lòng thử lại!" : isZh ? "提交请求失败，请稍后重试！" : "Failed to submit request. Please try again!");
      toastError(errMsg);
    } finally {
      setSubmittingCancel(false);
    }
  };

  useEffect(() => {
    if (!isHydrated) return;
    if (!user) {
      router.replace(`/${locale}/login`);
    } else if (user.roles.includes("Admin")) {
      router.replace(`/${locale}/admin`);
    }
  }, [user, isHydrated, locale, router]);

  if (!isHydrated || !user || isLoading || user?.roles.includes("Admin")) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 space-y-6 animate-pulse">
        <div className="h-10 w-64 rounded-xl bg-[#0E131E]" />
        {[1, 2].map((i) => (
          <div key={i} className="h-56 rounded-2xl bg-[#0E131E] border border-white/5" />
        ))}
      </div>
    );
  }

  const orders = data ?? [];

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 space-y-8">

      {/* ─── Header ─── */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-normal">
            {isVi ? "Lịch Sử Đơn Hàng" : isZh ? "订单记录" : "Order History"}
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400">
            {isVi
              ? `Xem lại tất cả hóa đơn thanh toán và quản lý các tựa game đã kích hoạt.`
              : isZh
                ? `查看所有付款账单并管理已激活入库的数字游戏授权。`
                : `Review all purchase invoices and manage activated digital licenses.`}
          </p>
        </div>
      </div>

      {/* ─── Orders List or Empty ─── */}
      {orders.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0E131E] p-16 text-center space-y-4 shadow-xl">
          <div className="size-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto text-zinc-400">
            <ShoppingBag className="size-8" />
          </div>
          <div className="space-y-1">
            <h3 className="text-lg font-bold text-white">
              {isVi ? "Bạn chưa có đơn hàng nào" : isZh ? "您尚无任何订单" : "You have no orders yet"}
            </h3>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto">
              {isVi
                ? "Các giao dịch mua game bản quyền của bạn sẽ xuất hiện tại đây cùng hóa đơn chi tiết."
                : isZh
                  ? "您购买的正版游戏交易与电子发票收据将展示在此处。"
                  : "Your purchased games and payment receipts will appear here."}
            </p>
          </div>
          <Link href={`/${locale}/games`} className="inline-block pt-2">
            <button className="btn-primary flex items-center gap-2">
              <span>{isVi ? "Khám Phá Cửa Hàng" : isZh ? "探索游戏商城" : "Browse Games Store"}</span>
              <ArrowRight className="size-4" />
            </button>
          </Link>
        </div>
      ) : (
        <div className="space-y-6">
          {orders.map((item) => {
            const o = item as unknown as OrderView;
            const dateStr = formatDateTimeShort(o.createdAt);

            const statusConfig = (() => {
              if (o.status === "Paid") {
                return {
                  label: isVi ? "Đã Thanh Toán" : isZh ? "已付款" : "Paid",
                  badge: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                };
              }
              if (o.status === "Pending") {
                return {
                  label: isVi ? "Chờ Thanh Toán" : isZh ? "待付款" : "Pending",
                  badge: "bg-amber-500/10 text-amber-400 border-amber-500/20"
                };
              }
              if (o.status === "Expired") {
                return {
                  label: isVi ? "Hết Hạn QR" : isZh ? "二维码已过期" : "QR Expired",
                  badge: "bg-amber-500/10 text-amber-400 border-amber-500/20"
                };
              }
              if (o.status === "CancellationPending") {
                return {
                  label: isVi ? "Chờ Duyệt Hoàn Tiền" : isZh ? "退款审核中" : "Cancellation Pending",
                  badge: "bg-purple-500/10 text-purple-400 border-purple-500/20"
                };
              }
              if (o.status === "CancellationApproved") {
                return {
                  label: isVi ? "Đã Duyệt — Chờ Chuyển Tiền" : isZh ? "已批退款 — 待转账" : "Approved (Awaiting Transfer)",
                  badge: "bg-sky-500/10 text-sky-400 border-sky-500/20"
                };
              }
              if (o.status === "Refunded") {
                return {
                  label: isVi ? "Đã Hoàn Tiền" : isZh ? "已退款" : "Refunded",
                  badge: "bg-cyan-500/10 text-cyan-400 border-cyan-500/20"
                };
              }
              if (o.status === "Failed") {
                return {
                  label: isVi ? "Thanh Toán Thất Bại" : isZh ? "支付失败" : "Payment Failed",
                  badge: "bg-rose-500/10 text-rose-400 border-rose-500/20"
                };
              }
              return {
                label: isVi ? "Đã Hủy" : isZh ? "已取消" : "Cancelled",
                badge: "bg-rose-500/10 text-rose-400 border-rose-500/20"
              };
            })();

            const totalOriginal = o.items?.reduce((acc: number, g: OrderItemView) => acc + (g.unitPrice ?? 0), 0) ?? 0;
            const totalPaid = o.totalAmount ?? 0;
            const savings = totalOriginal - totalPaid;

            const cancelRequests = Array.isArray(o.cancellationRequests) ? o.cancellationRequests : [];
            const latestReq = cancelRequests[0];
            const maxAttempts = typeof o.maxCancellationAttempts === "number" ? o.maxCancellationAttempts : 3;
            const remainingAttempts = Math.max(0, maxAttempts - cancelRequests.length);

            const isEligibleForRefund = typeof o.isRefundEligible === "boolean"
              ? o.isRefundEligible
              : (() => {
                if (o.status === "Pending") return true;
                if (o.status !== "Paid") return false;
                if ((o.totalAmount ?? 0) <= 0) return false;
                if (cancelRequests.length >= maxAttempts) return false;

                const paidAt = o.completedAt || o.createdAt;
                const diffTime = Date.now() - new Date(paidAt).getTime();
                const isUnder14Days = diffTime <= 14 * 24 * 60 * 60 * 1000;
                if (!isUnder14Days) return false;

                const hasDownloaded = o.items?.some((it: OrderItemView) => {
                  const libGame = (libraryData as LibraryItemView[] | undefined)?.find((lg) => lg.gameId === it.gameId);
                  return libGame && (libGame.lastDownloadAt !== null || Number(libGame.playTimeMinutes ?? 0) > 0);
                });
                if (hasDownloaded) return false;

                return true;
              })();

            return (
              <div
                key={o.id}
                className="rounded-2xl border border-white/[0.07] bg-[#0E131E] shadow-xl"
              >
                {/* Order Top Bar */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-t-2xl bg-[#0A0E17] px-6 py-4">
                  <div className="flex items-center gap-3">
                    <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.04] text-zinc-300">
                      <ShoppingBag className="size-4" />
                    </div>
                    <div>
                      <p className="text-[10px] text-zinc-500 font-semibold uppercase tracking-wider">
                        {isVi ? "MÃ ĐƠN HÀNG" : isZh ? "订单编号" : "ORDER CODE"}
                      </p>
                      <span className="font-mono tabular-nums text-xs sm:text-sm font-semibold text-white select-all">
                        {o.orderCode}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 sm:gap-6">
                    <div className="hidden sm:block text-right">
                      <p className="text-[10px] text-zinc-500 font-semibold uppercase tracking-wider">
                        {isVi ? "THỜI GIAN" : isZh ? "交易时间" : "DATE"}
                      </p>
                      <span className="font-mono tabular-nums text-xs text-zinc-400">{dateStr}</span>
                    </div>
                    <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${statusConfig.badge}`}>
                      {statusConfig.label}
                    </span>
                  </div>
                </div>

                {/* Items in this order */}
                <div className="divide-y divide-white/[0.04] px-6">
                  {o.items?.map((g: OrderItemView, index: number) => {
                    const coverUrl = resolveImageUrl(g.gameCoverUrl);
                    const isDiscounted = g.lineTotal < g.unitPrice;

                    return (
                      <div key={index} className="flex flex-wrap items-center justify-between gap-4 py-4">
                        <div className="flex items-center gap-4 flex-1 min-w-[240px]">
                          <div className="h-14 w-24 overflow-hidden rounded-xl bg-[#080B11] border border-white/5 flex-shrink-0">
                            {coverUrl ? (
                              <img
                                src={coverUrl}
                                referrerPolicy="no-referrer"
                                alt={g.gameTitle}
                                className="size-full object-cover"
                              />
                            ) : (
                              <div className="flex size-full items-center justify-center text-zinc-700">
                                <Gamepad2 className="size-6" />
                              </div>
                            )}
                          </div>
                          <div>
                            <Link
                              href={`/${locale}/game/${g.gameSlug}`}
                              className="font-bold text-white hover:underline text-sm truncate block"
                            >
                              {g.gameTitle}
                            </Link>
                            <span className="text-[11px] text-zinc-500">
                              {isVi ? "Bản quyền kỹ thuật số • Số lượng: 1" : isZh ? "数字游戏授权 • 数量: 1" : "Digital License • Qty: 1"}
                            </span>
                          </div>
                        </div>

                        {/* Price */}
                        <div className="text-right font-mono tabular-nums">
                          {isDiscounted ? (
                            <div className="flex flex-col items-end">
                              <span className="text-[11px] text-zinc-500 line-through">
                                {formatPrice(g.unitPrice, o.currency)}
                              </span>
                              <span className="font-semibold text-emerald-400 text-sm">
                                {formatPrice(g.lineTotal, o.currency)}
                              </span>
                            </div>
                          ) : (
                            <span className="font-semibold text-zinc-100 text-sm">
                              {formatPrice(g.unitPrice, o.currency)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Bottom Total & Actions */}
                <div className="flex flex-wrap justify-between items-center gap-4 bg-[#0A0E17]/75 px-6 py-4">
                  <div className="flex flex-wrap gap-2 items-center">
                    {o.status === "Paid" && (
                      <button
                        onClick={() => handleResendReceipt(o.id)}
                        disabled={resendingEmailId === o.id}
                        className="btn-secondary text-xs flex items-center gap-1.5 py-1.5 px-3"
                      >
                        <Mail className="size-3.5" />
                        <span>
                          {resendingEmailId === o.id
                            ? (isVi ? "Đang gửi..." : isZh ? "正在发送..." : "Sending...")
                            : (isVi ? "Gửi Lại Hóa Đơn" : isZh ? "重发电子收据" : "Resend Receipt")}
                        </span>
                      </button>
                    )}

                    {o.status === "Paid" && isEligibleForRefund && (
                      <button
                        onClick={() => {
                          const isClosing = cancellingOrderId === o.id;
                          setCancellingOrderId(isClosing ? null : o.id);
                          setCancelReason("");
                          setBankDropdownOpen(false);
                        }}
                        className={`text-xs flex items-center gap-1.5 py-1.5 px-3 rounded-lg border font-medium transition cursor-pointer ${
                          cancellingOrderId === o.id
                            ? "bg-rose-500/20 border-rose-500/45 text-rose-200"
                            : "bg-white/[0.04] border-rose-500/25 text-rose-300 hover:bg-rose-500/10 hover:border-rose-500/40"
                        }`}
                      >
                        <AlertOctagon className="size-3.5" />
                        <span>
                          {cancellingOrderId === o.id
                            ? (isVi ? "Đóng yêu cầu" : isZh ? "收起申请" : "Close request")
                            : cancelRequests.length > 0
                              ? (isVi ? `Gửi Lại Yêu Cầu Hoàn Tiền (còn ${remainingAttempts})` : `Resubmit Refund (${remainingAttempts} left)`)
                              : (isVi ? "Yêu Cầu Hoàn Tiền" : isZh ? "申请退款" : "Request Refund")}
                        </span>
                      </button>
                    )}

                    {o.status === "Pending" && (
                      <>
                        <button
                          onClick={() => setActivePayOrderId(o.id)}
                          className="btn-primary text-xs flex items-center gap-1.5 py-1 px-3"
                        >
                          <Zap className="size-3.5" />
                          <span>{isVi ? "Thanh Toán Ngay" : isZh ? "立即支付" : "Pay Now"}</span>
                        </button>
                        <button
                          onClick={() => handleCancelPending(o.id)}
                          disabled={submittingCancel}
                          className="btn-secondary text-xs flex items-center gap-1.5 py-1 px-3 text-rose-400 border-rose-500/20 hover:bg-rose-500/10"
                        >
                          <span>{isVi ? "Hủy Đơn" : isZh ? "取消" : "Cancel"}</span>
                        </button>
                      </>
                    )}

                    {(o.status === "Expired" || o.status === "Failed") && o.items?.[0]?.gameSlug && (
                      <Link
                        href={`/${locale}/game/${o.items[0].gameSlug}`}
                        className="btn-secondary text-xs flex items-center gap-1.5 py-1 px-3"
                      >
                        <ArrowRight className="size-3.5" />
                        <span>{isVi ? "Đặt Mua Lại" : isZh ? "重新下单" : "Buy Again"}</span>
                      </Link>
                    )}

                    {o.status === "CancellationApproved" && latestReq?.status === "AwaitingBankInfo" && (
                      <button
                        type="button"
                        onClick={() => {
                          setBankFormOrderId(bankFormOrderId === o.id ? null : o.id);
                          setRefundBankName("");
                          setRefundAccountNumber("");
                          setRefundAccountHolder("");
                          setBankDropdownOpen(false);
                        }}
                        className="text-xs flex items-center gap-1.5 py-1.5 px-3 rounded-lg border font-semibold bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/25 transition cursor-pointer"
                      >
                        <span>
                          {bankFormOrderId === o.id
                            ? "Đóng biểu mẫu"
                            : latestReq?.source === "GameRevoked"
                              ? "Nhập TK nhận hoàn tiền (Thu hồi game)"
                              : "Nhập TK nhận hoàn tiền"}
                        </span>
                      </button>
                    )}

                    {o.status === "Paid" && !isEligibleForRefund && (o.totalAmount ?? 0) > 0 && (
                      <span className="text-[11px] text-zinc-500">
                        {o.refundIneligibleReason === "REFUND_GAME_DOWNLOADED"
                          ? (isVi ? "Không thể hoàn tiền (đã tải/chơi game)" : isZh ? "无法退款（已下载或游玩）" : "Refund unavailable (already downloaded/played)")
                          : o.refundIneligibleReason === "REFUND_TIME_EXCEEDED"
                            ? (isVi ? "Quá hạn hoàn tiền 14 ngày" : isZh ? "已超过 14 天退款期限" : "14-day refund window expired")
                            : o.refundIneligibleReason === "CANCELLATION_LIMIT_EXCEEDED"
                              ? (isVi ? "Đã đạt giới hạn 3 lần yêu cầu hoàn tiền" : isZh ? "已达 3 次退款申请上限" : "Refund request limit (3) reached")
                              : null}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col items-end gap-1">
                    <div className="flex items-center gap-3">
                      <span className="text-zinc-400 text-xs font-semibold uppercase tracking-wider">
                        {isVi ? "Tổng tiền:" : isZh ? "总金额:" : "Total:"}
                      </span>
                      <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-white">
                        {formatPrice(o.totalAmount, o.currency)}
                      </span>
                    </div>
                    {savings > 0 && (
                      <span className="text-[11px] font-medium font-mono tabular-nums text-emerald-400">
                        {isVi ? `Tiết kiệm ${formatPrice(savings, o.currency)}` : isZh ? `节省 ${formatPrice(savings, o.currency)}` : `Saved ${formatPrice(savings, o.currency)}`}
                      </span>
                    )}
                  </div>
                </div>

                {/* Inline Bank Info Box when AwaitingBankInfo */}
                {bankFormOrderId === o.id && (
                  <div className="border-t border-white/[0.08] bg-[#080B11] p-6 space-y-4">
                    <p className="text-xs text-amber-200">
                      {latestReq?.source === "GameRevoked"
                        ? `Trò chơi trong đơn này đã bị thu hồi phân phối. Vui lòng nhập tài khoản ngân hàng để nhận hoàn tiền ${formatPrice(latestReq?.refundAmount ?? o.totalAmount, o.currency)}.`
                        : "Vui lòng cung cấp tài khoản ngân hàng để quản trị viên chuyển khoản hoàn tiền."}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1 relative">
                        <label className="text-[11px] font-semibold text-zinc-300 block">Ngân hàng nhận tiền hoàn *</label>
                        <input
                          type="text"
                          value={refundBankName}
                          onFocus={() => setBankDropdownOpen(true)}
                          onBlur={() => window.setTimeout(() => setBankDropdownOpen(false), 150)}
                          onChange={(e) => {
                            setRefundBankName(e.target.value);
                            setBankDropdownOpen(true);
                          }}
                          placeholder="Chọn hoặc gõ tên NH (MB, VCB...)"
                          className="w-full rounded-lg border border-white/10 bg-[#0E131E] px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-white/30"
                        />
                        {bankDropdownOpen && (() => {
                          const q = refundBankName.trim().toLowerCase();
                          const matched = POPULAR_VN_BANKS.filter(
                            (b) => !q || b.name.toLowerCase().includes(q) || b.code.toLowerCase().includes(q)
                          );
                          if (matched.length === 0) return null;
                          return (
                            <div className="absolute left-0 right-0 top-full mt-1 z-30 max-h-48 overflow-y-auto rounded-lg border border-white/15 bg-[#0E131E] shadow-2xl divide-y divide-white/[0.05]">
                              {matched.map((b) => (
                                <button
                                  key={b.code}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setRefundBankName(b.name);
                                    setBankDropdownOpen(false);
                                  }}
                                  className="w-full px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <span>{b.name}</span>
                                  <span className="text-[10px] font-mono text-zinc-400">{b.code}</span>
                                </button>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-zinc-300 block">Số tài khoản *</label>
                        <input
                          type="text"
                          value={refundAccountNumber}
                          onChange={(e) => setRefundAccountNumber(e.target.value)}
                          placeholder="Nhập số tài khoản..."
                          className="w-full rounded-lg border border-white/10 bg-[#0E131E] px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-white/30"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-zinc-300 block">Chủ tài khoản *</label>
                        <input
                          type="text"
                          value={refundAccountHolder}
                          onChange={(e) => setRefundAccountHolder(e.target.value)}
                          placeholder="NGUYEN VAN A"
                          className="w-full rounded-lg border border-white/10 bg-[#0E131E] px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-white/30 uppercase"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setBankFormOrderId(null)}
                        className="px-4 py-2 rounded-lg border border-white/10 text-xs text-zinc-300 hover:text-white cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={submittingBankInfo}
                        onClick={() => handleSubmitBankInfo(o.id)}
                        className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                      >
                        {submittingBankInfo ? "Đang lưu..." : "Gửi thông tin tài khoản"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Cancel Reason Box */}
                {cancellingOrderId === o.id && (
                  <div className="border-t border-white/[0.08] bg-[#080B11] p-6 space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-zinc-200 block">
                        {isVi ? "Lý do gửi yêu cầu hủy đơn & hoàn tiền" : isZh ? "申请退款及取消订单理由" : "Reason for refund request"}
                      </label>
                      <textarea
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder={isVi ? "Ví dụ: Game không khởi chạy được, mua nhầm phiên bản..." : isZh ? "请详细说明退款原因..." : "Please specify why..."}
                        rows={3}
                        className="w-full rounded-lg border border-white/10 bg-[#0E131E] p-3 text-xs sm:text-sm text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-white/30"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1 relative">
                        <label className="text-[11px] font-semibold text-zinc-300 block">
                          {isVi ? "Ngân hàng nhận tiền hoàn *" : "Refund Bank *"}
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            value={refundBankName}
                            onFocus={() => setBankDropdownOpen(true)}
                            onBlur={() => window.setTimeout(() => setBankDropdownOpen(false), 150)}
                            onChange={(e) => {
                              setRefundBankName(e.target.value);
                              setBankDropdownOpen(true);
                            }}
                            placeholder="Chọn hoặc gõ tên NH (MB, VCB...)"
                            className="w-full rounded-lg border border-white/10 bg-[#0E131E] pl-3 pr-8 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-white/30"
                          />
                          <ChevronDown className="size-3.5 text-zinc-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        </div>
                        {bankDropdownOpen && (() => {
                          const q = refundBankName.trim().toLowerCase();
                          const matched = POPULAR_VN_BANKS.filter(
                            (b) =>
                              !q ||
                              b.name.toLowerCase().includes(q) ||
                              b.code.toLowerCase().includes(q)
                          );
                          if (matched.length === 0) return null;
                          return (
                            <div className="absolute z-30 mt-1 w-full max-h-48 overflow-y-auto rounded-lg border border-white/10 bg-[#121826] py-1 shadow-xl">
                              {matched.map((b) => (
                                <button
                                  key={b.code}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setRefundBankName(b.name);
                                    setBankDropdownOpen(false);
                                  }}
                                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                                >
                                  <span>{b.name}</span>
                                  <span className="font-mono text-[10px] text-zinc-500">{b.code}</span>
                                </button>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-zinc-300 block">
                          {isVi ? "Số tài khoản *" : "Account Number *"}
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={20}
                          value={refundAccountNumber}
                          onChange={(e) => setRefundAccountNumber(e.target.value.replace(/\D/g, ""))}
                          placeholder="VD: 0123456789"
                          className="w-full rounded-lg border border-white/10 bg-[#0E131E] px-3 py-2 text-xs font-mono tabular-nums text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-white/30"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-zinc-300 block">
                          {isVi ? "Tên chủ tài khoản *" : "Account Holder *"}
                        </label>
                        <input
                          type="text"
                          maxLength={80}
                          value={refundAccountHolder}
                          onChange={(e) => setRefundAccountHolder(e.target.value.replace(/[0-9]/g, ""))}
                          placeholder="VD: NGUYEN VAN A"
                          className="w-full rounded-lg border border-white/10 bg-[#0E131E] px-3 py-2 text-xs uppercase text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-white/30"
                        />
                      </div>
                    </div>

                    {/* Optional Bug Screenshot Upload */}
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold text-zinc-300 block">
                        {isVi ? "Ảnh chụp lỗi game (tùy chọn, tối đa 5MB)" : "Game bug screenshot (optional, max 5MB)"}
                      </label>
                      {evidencePreview ? (
                        <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-[#0E131E] p-2.5">
                          <img
                            src={evidencePreview}
                            alt="Ảnh lỗi đính kèm"
                            className="h-14 w-20 rounded object-cover border border-white/10 shrink-0"
                          />
                          <div className="min-w-0 flex-1 text-[11px]">
                            <p className="text-zinc-200 font-medium truncate">{evidenceFile?.name}</p>
                            <p className="text-zinc-500 font-mono tabular-nums">
                              {evidenceFile ? `${(evidenceFile.size / 1024).toFixed(1)} KB` : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (evidencePreview) URL.revokeObjectURL(evidencePreview);
                              setEvidenceFile(null);
                              setEvidencePreview(null);
                            }}
                            className="size-7 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                            title="Gỡ ảnh"
                          >
                            <X className="size-4" />
                          </button>
                        </div>
                      ) : (
                        <label className="flex items-center gap-2.5 rounded-lg border border-dashed border-white/15 bg-[#0E131E] px-3.5 py-2.5 text-xs text-zinc-400 hover:text-zinc-200 hover:border-white/30 transition cursor-pointer">
                          <ImagePlus className="size-4 shrink-0 text-zinc-400" />
                          <span>{isVi ? "Chọn ảnh minh họa lỗi (PNG, JPG, WEBP)..." : "Choose bug screenshot (PNG, JPG, WEBP)..."}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              if (f.size > 5 * 1024 * 1024) {
                                toastError(isVi ? "Ảnh vượt quá giới hạn 5MB." : "Image exceeds 5MB limit.");
                                return;
                              }
                              if (evidencePreview) URL.revokeObjectURL(evidencePreview);
                              setEvidenceFile(f);
                              setEvidencePreview(URL.createObjectURL(f));
                            }}
                          />
                        </label>
                      )}
                    </div>

                    <div className="flex justify-end gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setCancellingOrderId(null);
                          setCancelReason("");
                          setRefundBankName("");
                          setRefundAccountNumber("");
                          setRefundAccountHolder("");
                          setBankDropdownOpen(false);
                          if (evidencePreview) URL.revokeObjectURL(evidencePreview);
                          setEvidenceFile(null);
                          setEvidencePreview(null);
                        }}
                        className="h-9 px-4 rounded-lg border border-white/10 bg-transparent text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.05] transition cursor-pointer"
                      >
                        {isVi ? "Hủy Bỏ" : isZh ? "取消" : "Cancel"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCancelRequest(o.id)}
                        disabled={submittingCancel}
                        className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold !shadow-none transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {submittingCancel
                          ? (isVi ? "Đang gửi..." : isZh ? "正在发送..." : "Submitting...")
                          : (isVi ? "Gửi Yêu Cầu" : isZh ? "提交申请" : "Submit Request")}
                      </button>
                    </div>
                  </div>
                )}

                {(cancelRequests.length > 0 || o.status === "Refunded" || o.status === "CancellationApproved") && (
                  <div className="bg-[#090D16] px-6 py-3.5 space-y-2.5 text-xs">
                    {o.status === "Refunded" && (o.refundMethod || o.refundReference) && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-300">
                        <span className="text-zinc-400">
                          {isVi ? "Thông tin hoàn tiền:" : isZh ? "退款详情:" : "Refund details:"}
                        </span>
                        <span className="font-semibold text-zinc-100">
                          {formatRefundMethodLabel(o.refundMethod)}
                        </span>
                        {o.refundReference && (
                          <span className="font-mono tabular-nums text-zinc-300">
                            · {isVi ? "Mã GD:" : "Ref:"} {o.refundReference}
                          </span>
                        )}
                        {o.refundedAt && (
                          <span className="font-mono tabular-nums text-zinc-400">
                            · {formatDateTimeShort(o.refundedAt)}
                          </span>
                        )}
                        {o.refundReceiptImageUrl && (
                          <a
                            href={resolveImageUrl(o.refundReceiptImageUrl)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition ml-1"
                          >
                            {isVi ? "Xem ảnh biên lai CK" : "View receipt"}
                          </a>
                        )}
                      </div>
                    )}
                    {o.status === "CancellationApproved" && (
                      <div className="text-zinc-300">
                        {isVi ? "Yêu cầu đã được duyệt, tiền hoàn đang chờ bộ phận tài chính chuyển khoản xác nhận." : "Refund approved and awaiting transfer confirmation."}
                      </div>
                    )}
                    {cancelRequests.length > 0 && (
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedRefunds((prev) => ({
                              ...prev,
                              [o.id]: !prev[o.id],
                            }))
                          }
                          className="w-full flex items-center justify-between gap-2 py-1 text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                        >
                          <span>
                            {isVi
                              ? `Lịch sử yêu cầu hoàn tiền (${cancelRequests.length}/${maxAttempts})`
                              : isZh
                                ? `退款申请记录 (${cancelRequests.length}/${maxAttempts})`
                                : `Refund history (${cancelRequests.length}/${maxAttempts})`}
                          </span>
                          <ChevronDown
                            className={`size-4 transition-transform duration-200 ${expandedRefunds[o.id] ? "rotate-180 text-zinc-200" : "text-zinc-500"
                              }`}
                          />
                        </button>

                        {expandedRefunds[o.id] && (
                          <div className="space-y-2 pt-0.5">
                            {cancelRequests.map((req: CancelRequestView) => (
                              <div
                                key={req.id}
                                className="rounded-xl bg-[#121826] px-3.5 py-2.5 text-[11px] text-zinc-300 space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-zinc-100">
                                    {formatRequestStatusLabel(req.status)}
                                  </span>
                                  <span className="font-mono tabular-nums text-zinc-400">
                                    {formatDateTimeShort(req.createdAt)}
                                  </span>
                                </div>
                                <p className="text-zinc-400">
                                  {isVi ? "Lý do từ bạn:" : "Reason from you:"} <span className="text-zinc-200">{req.reason}</span>
                                </p>
                                {(req.refundBankName || req.refundAccountNumber || req.refundAccountHolder) && (
                                  <p className="text-zinc-400">
                                    {isVi ? "TK nhận hoàn tiền:" : "Refund account:"}{" "}
                                    <span className="font-mono tabular-nums text-zinc-200">
                                      {[req.refundBankName, req.refundAccountNumber, req.refundAccountHolder].filter(Boolean).join(" · ")}
                                    </span>
                                  </p>
                                )}
                                {req.adminNote && (
                                  <p className="text-zinc-400">
                                    {isVi ? "Phản hồi Admin:" : "Admin note:"} <span className="text-zinc-200">{req.adminNote}</span>
                                  </p>
                                )}
                                {(req.evidenceImageUrl || req.refundReceiptImageUrl) && (
                                  <div className="flex flex-wrap gap-2 pt-1">
                                    {req.evidenceImageUrl && (
                                      <a
                                        href={resolveImageUrl(req.evidenceImageUrl)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] px-2.5 py-1 text-[11px] text-zinc-200 transition"
                                      >
                                        <span>{isVi ? "Ảnh lỗi đã gửi" : "Bug screenshot"}</span>
                                      </a>
                                    )}
                                    {req.refundReceiptImageUrl && (
                                      <a
                                        href={resolveImageUrl(req.refundReceiptImageUrl)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] px-2.5 py-1 text-[11px] text-zinc-200 transition"
                                      >
                                        <span>{isVi ? "Ảnh biên lai hoàn tiền" : "Refund receipt"}</span>
                                      </a>
                                    )}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {activePayOrderId && (
        <QRPaymentModal
          orderId={activePayOrderId}
          onClose={() => setActivePayOrderId(null)}
          onSuccess={() => {
            setActivePayOrderId(null);
            refetch();
          }}
        />
      )}

    </div>
  );
}
