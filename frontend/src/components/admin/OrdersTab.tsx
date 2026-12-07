"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { useSearchParams } from "next/navigation";
import { api, type ApiResponse } from "@/lib/api/client";
import { formatPrice, formatDateTime, resolveImageUrl } from "@/lib/utils";
import { Button, Card } from "@/components/ui/button";
import { useToastStore } from "@/lib/toast/store";
import { useAdminStats } from "@/hooks/useGames";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, XCircle, AlertTriangle, CreditCard, Search, X, Eye, Loader2, Copy, Check, ImagePlus, ChevronDown } from "lucide-react";

const REFUND_METHOD_OPTIONS = [
  { value: "Chuyển Khoản", label: "Chuyển khoản ngân hàng" },
  { value: "Manual", label: "Thủ công" },
];

type RefundModalOrder = {
  id: string;
  code: string;
  buyerFullName: string;
  buyerEmail: string;
  totalAmount: number;
  refundAmount?: number;
  source?: string;
  latestReqStatus?: string;
  createdAt: string;
  items: { gameTitle: string; lineTotal?: number }[];
  refundMethod?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountHolder?: string;
};

function OrderSummaryBlock({ order }: { order: RefundModalOrder }) {
  return (
    <div className="rounded-xl bg-[#0A0D14] px-3.5 py-3 space-y-1.5 text-xs">
      <div className="flex items-start justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Khách hàng</span>
        <span className="text-zinc-100 text-right truncate">
          {order.buyerFullName} <span className="text-zinc-400">({order.buyerEmail})</span>
        </span>
      </div>
      <div className="flex items-start justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Trò chơi</span>
        <span className="text-zinc-100 text-right truncate">
          {order.items.map((i) => i.gameTitle).join(", ") || "—"}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Ngày mua</span>
        <span className="font-mono tabular-nums text-zinc-200">{formatDateTime(order.createdAt)}</span>
      </div>
      <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-white/[0.06]">
        <span className="text-zinc-300 font-medium">Số tiền hoàn</span>
        <span className="font-mono tabular-nums text-sm font-bold text-white">
          {formatPrice(order.refundAmount ?? order.totalAmount)}
        </span>
      </div>
    </div>
  );
}

function RefundBankCard({
  bankName,
  accountNumber,
  accountHolder,
}: {
  bankName?: string;
  accountNumber?: string;
  accountHolder?: string;
}) {
  const [copied, setCopied] = useState(false);
  if (!bankName && !accountNumber && !accountHolder) return null;

  return (
    <div className="rounded-xl bg-[#0A0D14] px-3.5 py-3 space-y-1.5 text-xs">
      <div className="flex items-center justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Ngân hàng</span>
        <span className="text-zinc-100 font-medium text-right">{bankName || "—"}</span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Số tài khoản</span>
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono tabular-nums text-white font-semibold truncate">
            {accountNumber || "—"}
          </span>
          {accountNumber && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(accountNumber);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1800);
              }}
              title="Sao chép số tài khoản"
              aria-label="Sao chép số tài khoản"
              className="size-6 inline-flex items-center justify-center rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 transition cursor-pointer shrink-0"
            >
              {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
            </button>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Chủ tài khoản</span>
        <span className="text-zinc-100 font-medium text-right whitespace-nowrap truncate">
          {accountHolder || "—"}
        </span>
      </div>
    </div>
  );
}

function DarkSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        className="w-full h-9 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0A0D14] px-3 text-xs text-white hover:border-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/20 transition cursor-pointer"
      >
        <span className="truncate">{current?.label}</span>
        <ChevronDown className={`size-3.5 text-zinc-400 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full rounded-lg border border-white/10 bg-[#121826] py-1 shadow-2xl">
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition cursor-pointer ${
                  active ? "bg-white/[0.08] text-white font-medium" : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <span>{opt.label}</span>
                {active && <Check className="size-3.5 text-emerald-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
import { matchesOrderTab, type OrderFilterTab } from "@/lib/storeRules";

type OrderFilter = OrderFilterTab;

const VALID_FILTERS: OrderFilter[] = ["all", "normal", "cancelled", "refund", "late"];

export default function OrdersTab() {
  const locale = useLocale();
  const searchParams = useSearchParams();
  const isVi = locale === "vi";
  const isZh = locale === "zh";

  const initialFilterParam = searchParams.get("filter") as OrderFilter | null;
  const initialSourceParam = searchParams.get("source") ?? "all";
  const initialQueryParam = searchParams.get("q")?.trim() ?? "";

  const [statusFilter, setStatusFilter] = useState<OrderFilter>(
    initialFilterParam && VALID_FILTERS.includes(initialFilterParam) ? initialFilterParam : "all"
  );
  const [sourceFilter, setSourceFilter] = useState<string>(
    initialSourceParam === "Customer" || initialSourceParam === "GameRevoked" ? initialSourceParam : "all"
  );
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState(initialQueryParam);
  const [searchQuery, setSearchQuery] = useState(initialQueryParam);
  const pageSize = 20;

  useEffect(() => {
    const filterParam = searchParams.get("filter") as OrderFilter | null;
    if (filterParam && VALID_FILTERS.includes(filterParam)) {
      setStatusFilter(filterParam);
      setPage(1);
    }
    const srcParam = searchParams.get("source");
    if (srcParam === "Customer" || srcParam === "GameRevoked" || srcParam === "all") {
      setSourceFilter(srcParam);
      setPage(1);
    }
    const qParam = searchParams.get("q")?.trim();
    if (typeof qParam === "string" && qParam.length > 0) {
      setSearchInput(qParam);
      setSearchQuery(qParam);
      setPage(1);
    }
  }, [searchParams]);

  const { data: adminStats, refetch: refetchAdminStats } = useAdminStats();

  const { data: ordersResponse, isLoading, refetch: refetchOrders } = useQuery({
    queryKey: ["admin-orders-list", page, searchQuery, statusFilter, sourceFilter],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<any[]>>("/admin/orders", {
        params: {
          page,
          pageSize,
          q: searchQuery || undefined,
          status: statusFilter !== "late" && statusFilter !== "all" ? statusFilter : undefined,
          source: sourceFilter !== "all" ? sourceFilter : undefined,
        },
      });
      return { items: data.data ?? [], meta: data.meta };
    }
  });

  const { data: latePaymentsList, isLoading: loadingLate, refetch: refetchLatePayments } = useQuery({
    queryKey: ["admin-late-payments"],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<any[]>>("/admin/late-payments");
      return data.data;
    }
  });

  // Direct cancel (Pending / Expired only)
  const [cancelingOrder, setCancelingOrder] = useState<{ id: string; code: string } | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [submittingCancel, setSubmittingCancel] = useState(false);

  // Step 1 Refund Approval
  const [approvingOrder, setApprovingOrder] = useState<RefundModalOrder | null>(null);
  const [adminNote, setAdminNote] = useState("");
  const [submittingApprove, setSubmittingApprove] = useState(false);

  // Reject Cancellation
  const [rejectingOrder, setRejectingOrder] = useState<{ id: string; code: string } | null>(null);
  const [submittingReject, setSubmittingReject] = useState(false);

  // Step 2 Complete Refund -> Refunded
  const [completingRefundOrder, setCompletingRefundOrder] = useState<RefundModalOrder | null>(null);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);

  const buildRefundModalOrder = (o: any): RefundModalOrder => {
    const latestReq = (o.cancellationRequests ?? [])[0];
    const bankReq = (o.cancellationRequests ?? []).find(
      (r: any) => r.refundAccountNumber || r.refundBankName || r.refundAccountHolder
    );
    return {
      id: o.id,
      code: o.orderCode,
      buyerFullName: o.buyerFullName || "Khách hàng",
      buyerEmail: o.buyerEmail || "",
      totalAmount: Number(o.totalAmount ?? 0),
      refundAmount: latestReq?.refundAmount ?? undefined,
      source: latestReq?.source ?? "Customer",
      latestReqStatus: latestReq?.status,
      createdAt: o.createdAt,
      items: Array.isArray(o.items) ? o.items : [],
      refundMethod: o.refundMethod,
      bankName: bankReq?.refundBankName,
      bankAccountNumber: bankReq?.refundAccountNumber,
      bankAccountHolder: bankReq?.refundAccountHolder,
    };
  };
  const [completeRefundRef, setCompleteRefundRef] = useState("");
  const [completeRefundMethod, setCompleteRefundMethod] = useState("Chuyển Khoản");
  const [completeRefundNote, setCompleteRefundNote] = useState("");
  const [submittingCompleteRefund, setSubmittingCompleteRefund] = useState(false);

  // Late Payment Reconciliation
  const [reconcilingLate, setReconcilingLate] = useState<any | null>(null);
  const [reconcileAction, setReconcileAction] = useState<"ApprovedToPaid" | "MarkedForRefund" | "Ignored">("ApprovedToPaid");
  const [reconcileNote, setReconcileNote] = useState("");
  const [reconcileRef, setReconcileRef] = useState("");
  const [submittingReconcile, setSubmittingReconcile] = useState(false);

  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (cancelingOrder && !submittingCancel) setCancelingOrder(null);
      else if (approvingOrder && !submittingApprove) setApprovingOrder(null);
      else if (rejectingOrder && !submittingReject) setRejectingOrder(null);
      else if (completingRefundOrder && !submittingCompleteRefund) setCompletingRefundOrder(null);
      else if (reconcilingLate && !submittingReconcile) setReconcilingLate(null);
      else if (selectedOrder) setSelectedOrder(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    cancelingOrder, submittingCancel,
    approvingOrder, submittingApprove,
    rejectingOrder, submittingReject,
    completingRefundOrder, submittingCompleteRefund,
    reconcilingLate, submittingReconcile,
    selectedOrder,
  ]);

  const formatRefundMethodLabel = (method?: string | null) => {
    if (!method) return "Chuyển khoản ngân hàng";
    const m = method.trim().toLowerCase();
    if (m === "banktransfer" || m === "bank_transfer" || m === "chuyển khoản") return "Chuyển khoản ngân hàng";
    if (m === "manual") return "Thủ công";
    if (m === "sepay") return "SePay";
    return method;
  };

  const formatRequestStatusLabel = (status?: string | null) => {
    const s = (status || "").trim();
    if (s === "Pending") return "Chờ duyệt";
    if (s === "Approved") return "Đã duyệt";
    if (s === "Rejected") return "Từ chối";
    if (s === "Refunded") return "Đã hoàn tiền";
    return s;
  };

  const extractErr = (err: any, fallback: string) =>
    err?.response?.data?.error?.message || err?.response?.data?.message || fallback;

  const { success: toastSuccess, error: toastError } = useToastStore();

  const submitCancelOrder = async () => {
    if (!cancelingOrder) return;
    setSubmittingCancel(true);
    try {
      await api.post(`/admin/orders/${cancelingOrder.id}/cancel`, null, {
        params: { reason: cancelReason.trim() || undefined }
      });
      toastSuccess(isVi ? "Đã hủy đơn hàng!" : "Order cancelled successfully!");
      setCancelingOrder(null);
      setCancelReason("");
      refetchOrders();
      refetchAdminStats();
    } catch (err: any) {
      toastError(extractErr(err, isVi ? "Hủy đơn hàng thất bại." : "Failed to cancel order."));
    } finally {
      setSubmittingCancel(false);
    }
  };

  const submitApproveCancellation = async () => {
    if (!approvingOrder) return;
    if (!adminNote.trim()) {
      toastError(isVi ? "Ghi chú đối soát (AdminNote) là bắt buộc khi duyệt hủy." : "Admin note is required to approve cancellation.");
      return;
    }
    setSubmittingApprove(true);
    try {
      await api.post(`/admin/orders/${approvingOrder.id}/approve-cancellation`, {
        adminNote: adminNote.trim(),
      });
      toastSuccess(isVi ? "Đã duyệt hoàn tiền và thu hồi quyền sở hữu game. Vui lòng chuyển khoản rồi xác nhận Hoàn tất." : "Refund approved. Complete transfer then confirm.");
      setApprovingOrder(null);
      setAdminNote("");
      refetchOrders();
      refetchAdminStats();
    } catch (err: any) {
      toastError(extractErr(err, isVi ? "Duyệt yêu cầu hủy thất bại." : "Failed to approve cancellation."));
    } finally {
      setSubmittingApprove(false);
    }
  };

  const submitRejectCancellation = async () => {
    if (!rejectingOrder) return;
    if (!adminNote.trim()) {
      toastError(isVi ? "Vui lòng nhập lý do từ chối gửi khách hàng." : "Rejection note is required.");
      return;
    }
    setSubmittingReject(true);
    try {
      await api.post(`/admin/orders/${rejectingOrder.id}/reject-cancellation`, {
        adminNote: adminNote.trim(),
      });
      toastSuccess(isVi ? "Đã từ chối yêu cầu hoàn tiền. Khách có thể gửi lại nếu bổ sung lý do." : "Request rejected.");
      setRejectingOrder(null);
      setAdminNote("");
      refetchOrders();
      refetchAdminStats();
    } catch (err: any) {
      toastError(extractErr(err, isVi ? "Từ chối yêu cầu hủy thất bại." : "Failed to reject request."));
    } finally {
      setSubmittingReject(false);
    }
  };

  const submitCompleteRefund = async () => {
    if (!completingRefundOrder) return;
    if (!completeRefundRef.trim()) {
      toastError(isVi ? "Mã tham chiếu hoàn tiền (RefundReference) là bắt buộc." : "Refund reference is required.");
      return;
    }
    setSubmittingCompleteRefund(true);
    try {
      let refundReceiptImageUrl: string | undefined;
      if (receiptFile) {
        const fd = new FormData();
        fd.append("file", receiptFile);
        const uploadRes = await api.post<{ data?: { url?: string } }>(
          `/admin/orders/${completingRefundOrder.id}/refund-receipt`,
          fd,
          { headers: { "Content-Type": "multipart/form-data" } }
        );
        refundReceiptImageUrl = uploadRes?.data?.data?.url;
      }

      await api.post(`/admin/orders/${completingRefundOrder.id}/complete-refund`, {
        refundReference: completeRefundRef.trim(),
        refundMethod: completeRefundMethod || "Chuyển Khoản",
        adminNote: completeRefundNote.trim() || undefined,
        refundReceiptImageUrl,
      });
      toastSuccess(isVi ? "Đã xác nhận hoàn tiền thành công! Đơn hàng chuyển sang Đã hoàn tiền." : "Order marked as Refunded.");
      setCompletingRefundOrder(null);
      setCompleteRefundRef("");
      setCompleteRefundNote("");
      if (receiptPreview) URL.revokeObjectURL(receiptPreview);
      setReceiptFile(null);
      setReceiptPreview(null);
      refetchOrders();
      refetchAdminStats();
    } catch (err: any) {
      toastError(extractErr(err, isVi ? "Không thể hoàn tất hoàn tiền." : "Failed to complete refund."));
    } finally {
      setSubmittingCompleteRefund(false);
    }
  };

  const submitReconcileLatePayment = async () => {
    if (!reconcilingLate) return;
    if (!reconcileNote.trim()) {
      toastError(isVi ? "Vui lòng nhập ghi chú đối soát bắt buộc." : "Admin reconciliation note is required.");
      return;
    }
    setSubmittingReconcile(true);
    try {
      await api.post(`/admin/late-payments/${reconcilingLate.id}/reconcile`, {
        action: reconcileAction,
        adminNote: reconcileNote.trim(),
        refundReference: reconcileRef.trim() || undefined,
      });
      toastSuccess(isVi ? "Đã đối soát giao dịch trễ thành công!" : "Late payment reconciled!");
      setReconcilingLate(null);
      setReconcileNote("");
      setReconcileRef("");
      refetchLatePayments();
      refetchOrders();
      refetchAdminStats();
    } catch (err: any) {
      toastError(extractErr(err, isVi ? "Đối soát thất bại." : "Reconciliation failed."));
    } finally {
      setSubmittingReconcile(false);
    }
  };

  if (isLoading) return <p className="text-zinc-500">{isVi ? "Đang tải danh sách đơn hàng..." : isZh ? "正在加载订单列表..." : "Loading orders..."}</p>;

  const orders = ordersResponse?.items ?? [];
  const totalFilteredOrders = ordersResponse?.meta?.total ?? orders.length;
  const totalPages = Math.max(1, Math.ceil(totalFilteredOrders / pageSize));
  const latePayments = latePaymentsList ?? [];
  const pendingLateCount = typeof adminStats?.pendingLatePayments === "number"
    ? adminStats.pendingLatePayments
    : latePayments.filter((lp: any) => lp.status === "PendingReview").length;
  const globalPendingRefunds = typeof adminStats?.pendingRefunds === "number"
    ? adminStats.pendingRefunds
    : orders.filter((o: any) => o.status === "CancellationPending" || o.status === "CancellationApproved").length;

  const filteredOrders = orders.filter((o: any) => matchesOrderTab(o.status, statusFilter));

  const getStatusStyle = (status: string) => {
    switch (status) {
      case "Paid": return "bg-green-500/10 text-green-400 border-green-500/20";
      case "Pending": return "bg-yellow-500/10 text-yellow-400 border-yellow-500/20";
      case "Expired": return "bg-zinc-500/15 text-zinc-300 border-zinc-500/30";
      case "Failed": return "bg-rose-500/10 text-rose-400 border-rose-500/20";
      case "Cancelled": return "bg-red-500/10 text-red-400 border-red-500/20";
      case "CancellationPending": return "bg-amber-500/10 text-amber-400 border-amber-500/20";
      case "CancellationApproved": return "bg-teal-500/10 text-teal-400 border-teal-500/20";
      case "Refunded": return "bg-emerald-500/10 text-emerald-300 border-emerald-500/25";
      default: return "bg-zinc-500/10 text-zinc-400 border-zinc-500/20";
    }
  };

  const getStatusLabel = (status: string) => {
    if (isVi) {
      switch (status) {
        case "Paid": return "Đã thanh toán";
        case "Pending": return "Chờ thanh toán";
        case "Expired": return "Hết hạn QR";
        case "Failed": return "Thất bại";
        case "Cancelled": return "Đã hủy";
        case "CancellationPending": return "Chờ duyệt hủy";
        case "CancellationApproved": return "Chờ hoàn tiền";
        case "Refunded": return "Đã hoàn tiền";
        default: return status;
      }
    }
    return status;
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white">Quản Lý Đơn Hàng & Đối Soát</h1>
          <p className="text-sm text-zinc-400 mt-1">Theo dõi giao dịch, quy trình hoàn tiền 2 bước và đối soát thanh toán QR quá hạn.</p>
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setSearchQuery(searchInput.trim());
            }}
            className="relative mr-1"
          >
            <Search className="size-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={isVi ? "Tìm mã đơn, email, game..." : isZh ? "搜索订单号/邮箱/游戏..." : "Search code, email, game..."}
              className="rounded-xl border border-white/10 bg-zinc-900/60 pl-8 pr-7 py-1.5 text-xs text-white placeholder:text-zinc-500 outline-none focus:border-white/30 w-56"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  setSearchQuery("");
                  setPage(1);
                }}
                aria-label="Xóa tìm kiếm"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            )}
          </form>
          <button
            onClick={() => { setStatusFilter("all"); setPage(1); }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border transition cursor-pointer ${statusFilter === "all"
              ? "bg-zinc-100 border-zinc-100 text-zinc-950"
              : "bg-zinc-900/50 border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/20"
              }`}
          >
            {isVi ? "Tất cả" : isZh ? "全部" : "All"}{statusFilter === "all" ? ` (${totalFilteredOrders})` : ""}
          </button>
          <button
            onClick={() => { setStatusFilter("normal"); setPage(1); }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border transition cursor-pointer ${statusFilter === "normal"
              ? "bg-zinc-100 border-zinc-100 text-zinc-950"
              : "bg-zinc-900/50 border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/20"
              }`}
          >
            {isVi ? "Đơn thường" : isZh ? "普通订单" : "Standard"}{statusFilter === "normal" ? ` (${totalFilteredOrders})` : ""}
          </button>
          <button
            onClick={() => { setStatusFilter("cancelled"); setPage(1); }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border transition flex items-center gap-2 cursor-pointer ${statusFilter === "cancelled"
              ? "bg-zinc-100 border-zinc-100 text-zinc-950"
              : "bg-zinc-900/50 border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/20"
              }`}
          >
            {isVi ? "Đã hủy / Lỗi" : isZh ? "已取消/失败" : "Cancelled"}{statusFilter === "cancelled" ? ` (${totalFilteredOrders})` : ""}
          </button>
          <button
            onClick={() => { setStatusFilter("refund"); setPage(1); }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border transition flex items-center gap-2 cursor-pointer ${statusFilter === "refund"
              ? "bg-zinc-100 border-zinc-100 text-zinc-950"
              : "bg-zinc-900/50 border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/20"
              }`}
          >
            {isVi ? "Hoàn tiền" : isZh ? "退款处理" : "Refunds"}{statusFilter === "refund" ? ` (${totalFilteredOrders})` : ""}
            {globalPendingRefunds > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] bg-amber-500 text-zinc-950 font-bold rounded-full tabular-nums">
                {globalPendingRefunds}
              </span>
            )}
          </button>
          <button
            onClick={() => { setStatusFilter("late"); setPage(1); }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border transition flex items-center gap-2 cursor-pointer ${statusFilter === "late"
              ? "bg-zinc-100 border-zinc-100 text-zinc-950"
              : "bg-zinc-900/50 border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/20"
              }`}
          >
            Giao dịch trễ
            {pendingLateCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] bg-rose-500 text-white font-bold rounded-full tabular-nums">
                {pendingLateCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Refund Source Filter Bar */}
      {(statusFilter === "refund" || sourceFilter !== "all") && statusFilter !== "late" && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-zinc-400 font-medium mr-1">Nguồn hoàn tiền:</span>
          {[
            { id: "all", label: "Tất cả nguồn" },
            { id: "Customer", label: "Khách yêu cầu" },
            { id: "GameRevoked", label: "Thu hồi game" },
          ].map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => {
                setSourceFilter(src.id);
                setPage(1);
              }}
              className={`px-3 py-1 rounded-lg border font-medium transition cursor-pointer ${
                sourceFilter === src.id
                  ? src.id === "GameRevoked"
                    ? "bg-rose-500/15 border-rose-500/35 text-rose-300"
                    : "bg-white/[0.1] border-white/[0.2] text-white"
                  : "bg-zinc-900/50 border-white/[0.08] text-zinc-400 hover:text-white"
              }`}
            >
              {src.label}
            </button>
          ))}
        </div>
      )}

      {statusFilter === "late" ? (
        loadingLate ? (
          <Card
            role="status"
            className="px-6 py-4 bg-zinc-900/40 border-white/5 backdrop-blur flex items-center justify-between gap-4"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-sm font-semibold text-white">Giao dịch QR quá hạn</h3>
              <p className="text-[13px] text-zinc-400">Đang tải dữ liệu đối soát...</p>
            </div>
          </Card>
        ) : latePayments.length === 0 ? (
          <Card
            role="status"
            className="px-6 py-4 bg-zinc-900/40 border-white/5 backdrop-blur flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-sm font-semibold text-white">Giao dịch QR quá hạn</h3>
              <span className="text-[13px] text-zinc-400">
                Không có giao dịch nào cần đối soát.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void refetchLatePayments()}
              className="text-[13px] font-medium text-zinc-300 hover:text-white px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-white/[0.08] hover:border-white/20 transition cursor-pointer"
            >
              Làm mới
            </button>
          </Card>
        ) : (
          <Card className="p-6 bg-zinc-900/40 border-white/5 backdrop-blur overflow-hidden">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h3 className="text-base font-semibold text-white">
                Giao dịch QR quá hạn ({latePayments.length})
              </h3>
              <button
                type="button"
                onClick={() => void refetchLatePayments()}
                className="text-[13px] font-medium text-zinc-300 hover:text-white px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-white/[0.08] hover:border-white/20 transition cursor-pointer"
              >
                Làm mới
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-zinc-400">
                <thead>
                  <tr className="border-b border-white/5 text-zinc-500 font-semibold">
                    <th className="py-3 px-2">Mã Đơn</th>
                    <th className="py-3 px-2">Khách Hàng</th>
                    <th className="py-3 px-2">Mã GD Ngân Hàng</th>
                    <th className="py-3 px-2">Thực Nhận / Giá Trị Đơn</th>
                    <th className="py-3 px-2">Thời Điểm GD / Nhận Webhook</th>
                    <th className="py-3 px-2">Trạng Thái</th>
                    <th className="py-3 px-2 text-right">Thao Tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {latePayments.map((lp: any) => (
                    <tr key={lp.id} className="hover:text-white transition">
                      <td className="py-4 px-2 font-mono font-semibold text-zinc-200">{lp.orderCode}</td>
                      <td className="py-4 px-2">
                        <div className="flex flex-col">
                          <span className="text-zinc-200 font-medium">{lp.buyerFullName}</span>
                          <span className="text-xs text-zinc-500">{lp.buyerEmail}</span>
                        </div>
                      </td>
                      <td className="py-4 px-2 font-mono text-xs text-zinc-300">{lp.transactionId}</td>
                      <td className="py-4 px-2">
                        <div className="text-xs">
                          <span className="font-bold text-emerald-400">{formatPrice(lp.amount)}</span>
                          <span className="text-zinc-500"> / {formatPrice(lp.orderAmount)}</span>
                        </div>
                      </td>
                      <td className="py-4 px-2 text-xs text-zinc-400">
                        <div>Trả: {formatDateTime(lp.providerPaidAt)}</div>
                        <div className="text-zinc-500">Nhận: {formatDateTime(lp.receivedAt)}</div>
                      </td>
                      <td className="py-4 px-2">
                        <div className="flex flex-col gap-1 items-start">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${lp.status === "PendingReview" ? "bg-amber-500/15 text-amber-300 border-amber-500/30" :
                            lp.status === "ApprovedToPaid" ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" :
                              lp.status === "MarkedForRefund" ? "bg-rose-500/15 text-rose-300 border-rose-500/30" :
                                "bg-zinc-500/15 text-zinc-300 border-zinc-500/30"
                            }`}>
                            {lp.status}
                          </span>
                          <span className="text-[11px] text-zinc-400 max-w-[220px]">{lp.reason}</span>
                          {lp.adminNote && <span className="text-[10px] text-zinc-500">Note: {lp.adminNote}</span>}
                        </div>
                      </td>
                      <td className="py-4 px-2 text-right">
                        {lp.status === "PendingReview" ? (
                          <button
                            onClick={() => {
                              setReconcilingLate(lp);
                              setReconcileAction("ApprovedToPaid");
                              setReconcileNote("");
                              setReconcileRef("");
                            }}
                            className="rounded bg-violet-600/20 text-violet-300 hover:bg-violet-600 hover:text-white px-2.5 py-1 text-xs font-semibold border border-violet-500/25 cursor-pointer"
                          >
                            Đối soát
                          </button>
                        ) : (
                          <span className="text-xs text-zinc-500">
                            {lp.reviewedAt ? formatDateTime(lp.reviewedAt) : "Đã xử lý"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : (
        <Card className="p-6 bg-zinc-900/40 border-white/5 backdrop-blur overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-zinc-400">
              <thead>
                <tr className="border-b border-white/[0.06] text-zinc-500 text-xs uppercase tracking-wider font-semibold">
                  <th className="py-3 px-3">Mã Đơn Hàng</th>
                  <th className="py-3 px-3">Khách Hàng</th>
                  <th className="py-3 px-3">Trò Chơi</th>
                  <th className="py-3 px-3 text-right">Tổng Thanh Toán</th>
                  <th className="py-3 px-3">Trạng Thái</th>
                  <th className="py-3 px-3">Thời Gian Tạo</th>
                  <th className="py-3 px-3 text-right">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filteredOrders.map((o: any) => {
                  const historyCount = o.cancellationRequests?.length ?? 0;
                  return (
                    <tr
                      key={o.id}
                      onClick={() => setSelectedOrder(o)}
                      className="hover:bg-white/[0.025] transition cursor-pointer"
                    >
                      <td className="py-3.5 px-3 font-mono tabular-nums font-semibold text-zinc-200 whitespace-nowrap">
                        {o.orderCode}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="flex flex-col max-w-[200px]">
                          <span className="font-medium text-zinc-200 truncate">{o.buyerFullName}</span>
                          <span className="text-xs text-zinc-500 truncate">{o.buyerEmail}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 max-w-[220px]">
                        <div className="flex flex-col gap-0.5">
                          {o.items?.slice(0, 2).map((item: any, i: number) => (
                            <span key={i} className="text-xs text-zinc-300 truncate" title={item.gameTitle}>
                              {item.gameTitle}
                            </span>
                          ))}
                          {(o.items?.length ?? 0) > 2 && (
                            <span className="text-[11px] text-zinc-500">+{o.items.length - 2} game khác</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-semibold font-mono tabular-nums text-zinc-100 whitespace-nowrap">
                        {formatPrice(o.totalAmount)}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getStatusStyle(o.status)}`}>
                            {getStatusLabel(o.status)}
                          </span>
                          {o.cancellationRequests?.[0]?.source === "GameRevoked" && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-rose-500/15 text-rose-300 border-rose-500/30">
                              Thu hồi game
                            </span>
                          )}
                          {o.cancellationRequests?.[0]?.source === "Customer" && (o.status === "CancellationPending" || o.status === "CancellationApproved" || o.status === "Refunded") && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium border bg-white/[0.05] text-zinc-300 border-white/[0.1]">
                              Khách yêu cầu
                            </span>
                          )}
                          {o.cancellationRequests?.[0]?.status === "AwaitingBankInfo" && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-amber-500/15 text-amber-300 border-amber-500/30">
                              Chờ thông tin TK
                            </span>
                          )}
                          {o.isOverdueRefund && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-rose-500/15 text-rose-400 border-rose-500/30">
                              Quá hạn &gt;24h
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-xs font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                        {formatDateTime(o.createdAt)}
                      </td>
                      <td className="py-3.5 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          {o.status === "CancellationPending" && (
                            <>
                              <button
                                onClick={() => {
                                  setApprovingOrder(buildRefundModalOrder(o));
                                  setAdminNote("");
                                }}
                                className="rounded-lg bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600 hover:text-white px-2.5 py-1 text-xs transition border border-emerald-500/25 font-semibold cursor-pointer"
                              >
                                {isVi ? "Duyệt hoàn" : "Approve"}
                              </button>
                              <button
                                onClick={() => {
                                  setRejectingOrder({ id: o.id, code: o.orderCode });
                                  setAdminNote("");
                                }}
                                className="rounded-lg bg-rose-600/20 text-rose-400 hover:bg-rose-600 hover:text-white px-2.5 py-1 text-xs transition border border-rose-500/25 font-semibold cursor-pointer"
                              >
                                {isVi ? "Từ chối" : "Reject"}
                              </button>
                            </>
                          )}
                          {o.status === "CancellationApproved" && (
                            <button
                              onClick={() => {
                                setCompletingRefundOrder(buildRefundModalOrder(o));
                                setCompleteRefundMethod(o.refundMethod || "Chuyển Khoản");
                                setCompleteRefundRef("");
                                setCompleteRefundNote("");
                              }}
                              className="rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white px-2.5 py-1 text-xs transition font-semibold cursor-pointer inline-flex items-center gap-1"
                            >
                              <CreditCard className="size-3.5" />
                              Hoàn tất
                            </button>
                          )}
                          {(o.status === "Pending" || o.status === "Expired") && (
                            <button
                              onClick={() => {
                                setCancelingOrder({ id: o.id, code: o.orderCode });
                                setCancelReason("");
                              }}
                              className="rounded-lg bg-red-600/15 text-red-400 hover:bg-red-600 hover:text-white px-2.5 py-1 text-xs transition border border-red-500/25 font-semibold cursor-pointer"
                            >
                              {isVi ? "Hủy đơn" : "Cancel"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(o)}
                            className="rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-zinc-300 hover:text-white px-2.5 py-1 text-xs transition font-medium cursor-pointer inline-flex items-center gap-1"
                            title="Xem chi tiết đơn hàng"
                          >
                            <Eye className="size-3.5" />
                            <span>Chi tiết{historyCount > 0 ? ` (${historyCount})` : ""}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="mt-4 pt-4 border-t border-white/5 flex items-center justify-between text-xs text-zinc-400">
              <span>
                {isVi ? `Trang ${page}/${totalPages} (${totalFilteredOrders} đơn hàng)` : isZh ? `第 ${page}/${totalPages} 页（共 ${totalFilteredOrders} 笔订单）` : `Page ${page}/${totalPages} (${totalFilteredOrders} orders)`}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="border-white/10 text-zinc-300 text-xs"
                >
                  {isVi ? "Trước" : isZh ? "上一页" : "Prev"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="border-white/10 text-zinc-300 text-xs"
                >
                  {isVi ? "Sau" : isZh ? "下一页" : "Next"}
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Order Details Side Drawer */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[2px]"
          onClick={() => setSelectedOrder(null)}
        >
          <aside
            className="h-full w-full max-w-md bg-[#0B0F17] border-l border-white/[0.08] shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-3 px-6 py-5 border-b border-white/[0.06] bg-[#080B11]">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono tabular-nums text-base font-bold text-white">
                    {selectedOrder.orderCode}
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getStatusStyle(selectedOrder.status)}`}>
                    {getStatusLabel(selectedOrder.status)}
                  </span>
                  {selectedOrder.isOverdueRefund && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-rose-500/15 text-rose-400 border-rose-500/30">
                      Quá hạn &gt;24h
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400">
                  {selectedOrder.buyerFullName} · <span className="text-zinc-500">{selectedOrder.buyerEmail}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Đóng chi tiết"
                className="rounded-lg p-1.5 text-zinc-400 hover:text-white hover:bg-white/[0.06] transition cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-xs">
              {/* Items */}
              <div className="space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Sản phẩm trong đơn ({selectedOrder.items?.length ?? 0})
                </h4>
                <div className="rounded-xl bg-[#111723] divide-y divide-white/[0.04]">
                  {selectedOrder.items?.map((it: any, idx: number) => (
                    <div key={idx} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <span className="text-zinc-200 font-medium truncate">{it.gameTitle}</span>
                      <span className="font-mono tabular-nums text-zinc-200 shrink-0">
                        {formatPrice(it.lineTotal)}
                      </span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white/[0.02]">
                    <span className="text-zinc-400 font-semibold">Tổng thanh toán</span>
                    <span className="font-mono tabular-nums text-sm font-bold text-white">
                      {formatPrice(selectedOrder.totalAmount)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Usage & Timestamps */}
              <div className="space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Mốc thời gian &amp; Sử dụng
                </h4>
                <div className="rounded-xl bg-[#111723] px-3.5 py-3 space-y-2 text-zinc-300">
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Tạo đơn:</span>
                    <span className="font-mono tabular-nums text-zinc-300">{formatDateTime(selectedOrder.createdAt)}</span>
                  </div>
                  {selectedOrder.completedAt && (
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Thanh toán xong:</span>
                      <span className="font-mono tabular-nums text-zinc-300">{formatDateTime(selectedOrder.completedAt)}</span>
                    </div>
                  )}
                  {selectedOrder.refundedAt && (
                    <div className="flex justify-between gap-2">
                      <span className="text-zinc-500">Hoàn tiền:</span>
                      <span className="font-mono tabular-nums text-zinc-200">{formatDateTime(selectedOrder.refundedAt)}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 pt-1.5 border-t border-white/[0.05]">
                    <span className="text-zinc-500">Trạng thái tải / chơi:</span>
                    <span className="text-zinc-200">
                      {selectedOrder.downloadUsageSummary || "Chưa tải"} ·{" "}
                      <span className="font-mono tabular-nums">{selectedOrder.playTimeMinutes ?? 0} phút</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Refund Summary (shown once, no duplicate) */}
              {(selectedOrder.refundReference || selectedOrder.refundMethod || ((selectedOrder.cancellationRequests?.length ?? 0) === 0 && (selectedOrder.cancelReason || selectedOrder.adminNote))) && (
                <div className="space-y-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Thông tin đối soát / hoàn tiền
                  </h4>
                  <div className="rounded-xl bg-[#111723] px-3.5 py-3 space-y-1.5 text-zinc-300">
                    {selectedOrder.refundMethod && (
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-500">Phương thức:</span>
                        <span className="text-zinc-200 font-medium">{formatRefundMethodLabel(selectedOrder.refundMethod)}</span>
                      </div>
                    )}
                    {selectedOrder.refundReference && (
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-500">Mã tham chiếu:</span>
                        <span className="font-mono tabular-nums text-zinc-100">{selectedOrder.refundReference}</span>
                      </div>
                    )}
                    {(selectedOrder.cancellationRequests?.length ?? 0) === 0 && selectedOrder.cancelReason && (
                      <p className="text-zinc-400 pt-1">
                        Lý do: <span className="text-zinc-200">{selectedOrder.cancelReason}</span>
                      </p>
                    )}
                    {(selectedOrder.cancellationRequests?.length ?? 0) === 0 && selectedOrder.adminNote && (
                      <p className="text-zinc-400">
                        Ghi chú Admin: <span className="text-zinc-200">{selectedOrder.adminNote}</span>
                      </p>
                    )}
                    {selectedOrder.refundReceiptImageUrl && (
                      <div className="pt-1.5 space-y-1">
                        <span className="text-zinc-500 block">Biên lai chuyển khoản hoàn tiền:</span>
                        <a
                          href={resolveImageUrl(selectedOrder.refundReceiptImageUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block rounded-lg overflow-hidden border border-white/10 hover:border-white/30 transition"
                        >
                          <img
                            src={resolveImageUrl(selectedOrder.refundReceiptImageUrl)}
                            alt="Biên lai hoàn tiền"
                            className="max-h-36 w-auto object-contain bg-[#0A0D14]"
                          />
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Cancellation / Refund Request History */}
              {(selectedOrder.cancellationRequests?.length ?? 0) > 0 && (
                <div className="space-y-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Lịch sử yêu cầu hoàn tiền ({selectedOrder.cancellationRequests.length})
                  </h4>
                  <div className="space-y-2">
                    {selectedOrder.cancellationRequests.map((req: any, idx: number) => {
                      const attemptNum = selectedOrder.cancellationRequests.length - idx;
                      return (
                        <div key={req.id || idx} className="rounded-xl bg-[#111723] px-3.5 py-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-zinc-100">
                              Lần {attemptNum} · {formatRequestStatusLabel(req.status)}
                            </span>
                            <span className="font-mono tabular-nums text-[11px] text-zinc-400">
                              {formatDateTime(req.createdAt)}
                            </span>
                          </div>
                          <p className="text-zinc-400">
                            Lý do từ khách: <span className="text-zinc-200">{req.reason}</span>
                          </p>
                          {(req.refundBankName || req.refundAccountNumber || req.refundAccountHolder) && (
                            <p className="text-zinc-400">
                              TK nhận hoàn:{" "}
                              <span className="font-mono tabular-nums text-zinc-200">
                                {[req.refundBankName, req.refundAccountNumber, req.refundAccountHolder].filter(Boolean).join(" · ")}
                              </span>
                            </p>
                          )}
                          {req.adminNote && (
                            <p className="text-zinc-400">
                              Phản hồi Admin: <span className="text-zinc-200">{req.adminNote}</span>
                            </p>
                          )}
                          {(req.evidenceImageUrl || req.refundReceiptImageUrl) && (
                            <div className="flex flex-wrap gap-3 pt-1.5">
                              {req.evidenceImageUrl && (
                                <a
                                  href={resolveImageUrl(req.evidenceImageUrl)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="space-y-1 group"
                                >
                                  <span className="text-[10px] text-zinc-400 group-hover:text-zinc-200 block">
                                    Ảnh lỗi khách gửi
                                  </span>
                                  <img
                                    src={resolveImageUrl(req.evidenceImageUrl)}
                                    alt="Ảnh lỗi khách gửi"
                                    className="h-20 w-28 rounded-lg object-cover border border-white/10 group-hover:border-white/30 transition"
                                  />
                                </a>
                              )}
                              {req.refundReceiptImageUrl && (
                                <a
                                  href={resolveImageUrl(req.refundReceiptImageUrl)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="space-y-1 group"
                                >
                                  <span className="text-[10px] text-zinc-400 group-hover:text-zinc-200 block">
                                    Biên lai hoàn tiền
                                  </span>
                                  <img
                                    src={resolveImageUrl(req.refundReceiptImageUrl)}
                                    alt="Biên lai hoàn tiền"
                                    className="h-20 w-28 rounded-lg object-cover border border-white/10 group-hover:border-white/30 transition"
                                  />
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer Actions */}
            {(selectedOrder.status === "CancellationPending" ||
              selectedOrder.status === "CancellationApproved" ||
              selectedOrder.status === "Pending" ||
              selectedOrder.status === "Expired") && (
              <div className="px-6 py-4 border-t border-white/[0.06] bg-[#080B11] flex flex-wrap justify-end gap-2">
                {selectedOrder.status === "CancellationPending" && (
                  <>
                    <button
                      onClick={() => {
                        setApprovingOrder(buildRefundModalOrder(selectedOrder));
                        setAdminNote("");
                        setSelectedOrder(null);
                      }}
                      className="rounded-lg bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600 hover:text-white px-3 py-1.5 text-xs transition border border-emerald-500/25 font-semibold cursor-pointer"
                    >
                      Duyệt hoàn tiền
                    </button>
                    <button
                      onClick={() => {
                        setRejectingOrder({ id: selectedOrder.id, code: selectedOrder.orderCode });
                        setAdminNote("");
                        setSelectedOrder(null);
                      }}
                      className="rounded-lg bg-rose-600/20 text-rose-400 hover:bg-rose-600 hover:text-white px-3 py-1.5 text-xs transition border border-rose-500/25 font-semibold cursor-pointer"
                    >
                      Từ chối
                    </button>
                  </>
                )}
                {selectedOrder.status === "CancellationApproved" && (
                  <button
                    onClick={() => {
                      setCompletingRefundOrder(buildRefundModalOrder(selectedOrder));
                      setCompleteRefundMethod(selectedOrder.refundMethod || "Chuyển Khoản");
                      setCompleteRefundRef("");
                      setCompleteRefundNote("");
                      setSelectedOrder(null);
                    }}
                    className="rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white px-3 py-1.5 text-xs transition font-semibold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <CreditCard className="size-3.5" />
                    Hoàn tất hoàn tiền
                  </button>
                )}
                {(selectedOrder.status === "Pending" || selectedOrder.status === "Expired") && (
                  <button
                    onClick={() => {
                      setCancelingOrder({ id: selectedOrder.id, code: selectedOrder.orderCode });
                      setCancelReason("");
                      setSelectedOrder(null);
                    }}
                    className="rounded-lg bg-red-600/15 text-red-400 hover:bg-red-600 hover:text-white px-3 py-1.5 text-xs transition border border-red-500/25 font-semibold cursor-pointer"
                  >
                    Hủy đơn
                  </button>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Cancel Pending/Expired Order Modal */}
      {cancelingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => { if (!submittingCancel) setCancelingOrder(null); }}
        >
          <Card
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-order-modal-title"
            className="w-full max-w-[440px] rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h3 id="cancel-order-modal-title" className="text-base font-semibold text-white tracking-normal">
                    Hủy đơn chưa thanh toán
                  </h3>
                  <span className="font-mono tabular-nums text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-zinc-200">
                    {cancelingOrder.code}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={submittingCancel}
                  onClick={() => setCancelingOrder(null)}
                  aria-label="Đóng"
                  className="shrink-0 size-8 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <X className="size-4" />
                </button>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed pr-6">
                Chỉ áp dụng cho đơn chờ thanh toán hoặc đã hết hạn. Đơn đã thanh toán cần xử lý qua quy trình hoàn tiền.
              </p>
            </div>

            <div className="space-y-1.5 pt-0.5">
              <label htmlFor="cancel-order-reason" className="text-xs font-medium text-zinc-300 block">
                Lý do hủy đơn (tùy chọn)
              </label>
              <textarea
                id="cancel-order-reason"
                autoFocus
                disabled={submittingCancel}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Ví dụ: Khách báo chuyển nhầm, hết hạn QR..."
                rows={3}
                className="w-full rounded-xl border border-white/10 bg-[#0A0D14] px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed text-white placeholder:text-zinc-500 outline-none focus:border-white/30 focus:ring-2 focus:ring-white/10 transition disabled:opacity-50 resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setCancelingOrder(null)}
                disabled={submittingCancel}
                className="h-9 px-4 rounded-xl border border-white/10 bg-transparent text-xs font-medium text-zinc-200 hover:text-white hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 active:scale-[0.98] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={submitCancelOrder}
                disabled={submittingCancel}
                className="h-9 px-4 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60 active:scale-[0.98] transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submittingCancel && <Loader2 className="size-3.5 animate-spin" />}
                <span>{submittingCancel ? "Đang xử lý..." : "Xác nhận hủy đơn"}</span>
              </button>
            </div>
          </Card>
        </div>
      )}

      {/* Approve Refund Modal (Step 1) */}
      {approvingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => { if (!submittingApprove) setApprovingOrder(null); }}
        >
          <Card
            role="dialog"
            aria-modal="true"
            className="w-full max-w-[480px] rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 sm:p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h3 className="text-base font-semibold text-white">
                  Duyệt yêu cầu hoàn tiền
                </h3>
                <span className="font-mono tabular-nums text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white/[0.07] text-zinc-200">
                  {approvingOrder.code}
                </span>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white/[0.05] text-zinc-300">
                  Bước 1/2
                </span>
              </div>
              <button
                type="button"
                disabled={submittingApprove}
                onClick={() => setApprovingOrder(null)}
                aria-label="Đóng"
                className="shrink-0 size-8 inline-flex items-center justify-center rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] transition cursor-pointer disabled:opacity-40"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="rounded-lg border-l-2 border-amber-400 bg-amber-500/[0.08] px-3 py-2 text-xs text-amber-200 leading-relaxed">
              <strong className="font-semibold text-amber-100">Lưu ý:</strong> Khi duyệt, hệ thống sẽ{" "}
              <strong className="font-semibold text-amber-100">thu hồi ngay quyền sở hữu game</strong> của khách và chuyển đơn sang trạng thái <strong className="font-semibold text-amber-100">Chờ hoàn tiền</strong>. Việc chuyển khoản thực hiện ở Bước 2.
            </div>

            <div className="space-y-2.5">
              <OrderSummaryBlock order={approvingOrder} />
              <RefundBankCard
                bankName={approvingOrder.bankName}
                accountNumber={approvingOrder.bankAccountNumber}
                accountHolder={approvingOrder.bankAccountHolder}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-200 block">
                Ghi chú đối soát (bắt buộc)
              </label>
              <textarea
                autoFocus
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder="Ví dụ: Đã kiểm tra khách chưa tải game, đủ điều kiện hoàn 100%..."
                rows={3}
                className="w-full rounded-lg border border-white/15 bg-[#0A0D14] px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder:text-zinc-400 outline-none focus:border-white/40 resize-none"
              />
              {!adminNote.trim() && (
                <p className="text-[11px] text-zinc-400">
                  Nhập ghi chú đối soát để kích hoạt nút duyệt hoàn tiền.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setApprovingOrder(null)}
                disabled={submittingApprove}
                className="h-9 px-4 rounded-xl border border-white/10 bg-transparent text-xs font-medium text-zinc-200 hover:text-white hover:bg-white/[0.06] transition cursor-pointer disabled:opacity-40"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={submitApproveCancellation}
                disabled={submittingApprove || !adminNote.trim()}
                className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 !shadow-none transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                {submittingApprove && <Loader2 className="size-3.5 animate-spin" />}
                <span>{submittingApprove ? "Đang xử lý..." : "Xác nhận duyệt hoàn tiền"}</span>
              </button>
            </div>
          </Card>
        </div>
      )}

      {/* Reject Cancellation Modal */}
      {rejectingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => { if (!submittingReject) setRejectingOrder(null); }}
        >
          <Card
            role="dialog"
            aria-modal="true"
            className="w-full max-w-[440px] rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h3 className="text-base font-semibold text-white">
                    Từ chối yêu cầu hoàn tiền
                  </h3>
                  <span className="font-mono tabular-nums text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-zinc-200">
                    {rejectingOrder.code}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={submittingReject}
                  onClick={() => setRejectingOrder(null)}
                  aria-label="Đóng"
                  className="shrink-0 size-8 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.07] transition cursor-pointer disabled:opacity-40"
                >
                  <X className="size-4" />
                </button>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed pr-6">
                Đơn hàng sẽ quay về trạng thái Đã thanh toán. Khách hàng vẫn có thể gửi lại yêu cầu mới nếu còn lượt theo chính sách.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">
                Lý do từ chối (bắt buộc)
              </label>
              <textarea
                autoFocus
                disabled={submittingReject}
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder="Ví dụ: Tài khoản đã tải/chơi game, không đủ điều kiện hoàn tiền..."
                rows={3}
                className="w-full rounded-xl border border-white/10 bg-[#0A0D14] px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed text-white placeholder:text-zinc-500 outline-none focus:border-white/30 focus:ring-2 focus:ring-white/10 transition disabled:opacity-50 resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setRejectingOrder(null)}
                disabled={submittingReject}
                className="h-9 px-4 rounded-xl border border-white/10 bg-transparent text-xs font-medium text-zinc-200 hover:text-white hover:bg-white/[0.06] transition cursor-pointer disabled:opacity-40"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={submitRejectCancellation}
                disabled={submittingReject || !adminNote.trim()}
                className="h-9 px-4 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 !shadow-none transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {submittingReject && <Loader2 className="size-3.5 animate-spin" />}
                <span>{submittingReject ? "Đang xử lý..." : "Xác nhận từ chối"}</span>
              </button>
            </div>
          </Card>
        </div>
      )}

      {/* Step 2 Complete Refund Modal */}
      {completingRefundOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => { if (!submittingCompleteRefund) setCompletingRefundOrder(null); }}
        >
          <Card
            role="dialog"
            aria-modal="true"
            className="w-full max-w-[480px] rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 sm:p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h3 className="text-base font-semibold text-white">
                    {completingRefundOrder.source === "GameRevoked"
                      ? "Hoàn tiền do thu hồi game"
                      : "Hoàn tất hoàn tiền"}
                  </h3>
                  <span className="font-mono tabular-nums text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white/[0.07] text-zinc-200">
                    {completingRefundOrder.code}
                  </span>
                  {completingRefundOrder.source !== "GameRevoked" && (
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white/[0.05] text-zinc-300">
                      Bước 2/2
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={submittingCompleteRefund}
                  onClick={() => setCompletingRefundOrder(null)}
                  aria-label="Đóng"
                  className="shrink-0 size-8 inline-flex items-center justify-center rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] transition cursor-pointer disabled:opacity-40"
                >
                  <X className="size-4" />
                </button>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed pr-6">
                Chỉ xác nhận sau khi đã chuyển tiền thành công cho khách. Đơn hàng sẽ chuyển sang trạng thái Đã hoàn tiền vĩnh viễn.
              </p>
            </div>

            <div className="space-y-2.5">
              <OrderSummaryBlock order={completingRefundOrder} />
              {completingRefundOrder.latestReqStatus === "AwaitingBankInfo" && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                  Khách hàng chưa cung cấp tài khoản ngân hàng nhận hoàn tiền (trạng thái: Chờ thông tin tài khoản).
                </div>
              )}
              <RefundBankCard
                bankName={completingRefundOrder.bankName}
                accountNumber={completingRefundOrder.bankAccountNumber}
                accountHolder={completingRefundOrder.bankAccountHolder}
              />
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-200 block">
                  Mã giao dịch hoàn tiền (bắt buộc)
                </label>
                <input
                  type="text"
                  autoFocus
                  value={completeRefundRef}
                  onChange={(e) => setCompleteRefundRef(e.target.value)}
                  placeholder="VD: FT2612029988123"
                  className="w-full rounded-lg border border-white/15 bg-[#0A0D14] px-3.5 py-2 text-sm font-mono text-white placeholder:text-zinc-400 outline-none focus:border-white/40"
                />
                {!completeRefundRef.trim() && (
                  <p className="text-[11px] text-zinc-400">
                    Nhập mã giao dịch từ app ngân hàng để kích hoạt nút xác nhận.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-200 block">
                  Phương thức hoàn tiền
                </label>
                <DarkSelect
                  value={completeRefundMethod}
                  onChange={setCompleteRefundMethod}
                  options={REFUND_METHOD_OPTIONS}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-200 block">
                  Ghi chú bổ sung (tùy chọn)
                </label>
                <textarea
                  value={completeRefundNote}
                  onChange={(e) => setCompleteRefundNote(e.target.value)}
                  placeholder="Thời điểm chuyển khoản, tên người nhận..."
                  rows={2}
                  className="w-full rounded-lg border border-white/15 bg-[#0A0D14] px-3.5 py-2 text-xs text-white placeholder:text-zinc-400 outline-none focus:border-white/40 resize-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-200 block">
                  Ảnh biên lai chuyển khoản (tùy chọn, tối đa 5MB)
                </label>
                {receiptPreview ? (
                  <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-[#0A0D14] p-2.5">
                    <img
                      src={receiptPreview}
                      alt="Biên lai chuyển khoản"
                      className="h-14 w-20 rounded object-cover border border-white/10 shrink-0"
                    />
                    <div className="min-w-0 flex-1 text-[11px]">
                      <p className="text-zinc-200 font-medium truncate">{receiptFile?.name}</p>
                      <p className="text-zinc-400 font-mono tabular-nums">
                        {receiptFile ? `${(receiptFile.size / 1024).toFixed(1)} KB` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (receiptPreview) URL.revokeObjectURL(receiptPreview);
                        setReceiptFile(null);
                        setReceiptPreview(null);
                      }}
                      className="size-7 inline-flex items-center justify-center rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                      title="Gỡ ảnh"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center gap-2.5 rounded-lg border border-dashed border-white/15 bg-[#0A0D14] px-3.5 py-2.5 text-xs text-zinc-300 hover:text-white hover:border-white/30 transition cursor-pointer">
                    <ImagePlus className="size-4 shrink-0 text-zinc-300" />
                    <span>Chọn ảnh chụp màn hình chuyển khoản thành công...</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        if (f.size > 5 * 1024 * 1024) {
                          toastError("Ảnh biên lai vượt quá giới hạn 5MB.");
                          return;
                        }
                        if (receiptPreview) URL.revokeObjectURL(receiptPreview);
                        setReceiptFile(f);
                        setReceiptPreview(URL.createObjectURL(f));
                      }}
                    />
                  </label>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setCompletingRefundOrder(null)}
                disabled={submittingCompleteRefund}
                className="h-9 px-4 rounded-xl border border-white/10 bg-transparent text-xs font-medium text-zinc-200 hover:text-white hover:bg-white/[0.06] transition cursor-pointer disabled:opacity-40"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={submitCompleteRefund}
                disabled={submittingCompleteRefund || !completeRefundRef.trim()}
                className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 !shadow-none transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                {submittingCompleteRefund && <Loader2 className="size-3.5 animate-spin" />}
                <span>{submittingCompleteRefund ? "Đang xử lý..." : "Xác nhận hoàn tiền"}</span>
              </button>
            </div>
          </Card>
        </div>
      )}

      {/* Reconcile Late Payment Modal */}
      {reconcilingLate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <Card className="w-full max-w-md bg-zinc-900 border-zinc-800 p-6 shadow-2xl space-y-5">
            <div>
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <AlertTriangle className="size-5 text-amber-400" />
                Đối soát giao dịch trễ — {reconcilingLate.orderCode}
              </h3>
              <p className="text-xs text-zinc-400 mt-1">
                Mã GD: <span className="font-mono text-zinc-200">{reconcilingLate.transactionId}</span> • Thực nhận: <span className="text-emerald-400 font-semibold">{formatPrice(reconcilingLate.amount)}</span> / Đơn: {formatPrice(reconcilingLate.orderAmount)}
              </p>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Phương án xử lý</label>
                <select
                  value={reconcileAction}
                  onChange={(e) => setReconcileAction(e.target.value as any)}
                  className="w-full rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="ApprovedToPaid">Kích hoạt đơn sang Paid & cấp quyền game</option>
                  <option value="MarkedForRefund">Đánh dấu cần hoàn trả tiền cho khách</option>
                  <option value="Ignored">Bỏ qua / Lưu vết ngoại lệ</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Ghi chú đối soát (Bắt buộc)</label>
                <textarea
                  value={reconcileNote}
                  onChange={(e) => setReconcileNote(e.target.value)}
                  placeholder="Ghi rõ kiểm tra sao kê, số tiền, lý do xử lý..."
                  className="w-full h-20 rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-sm text-white outline-none resize-none"
                />
              </div>
              {reconcileAction === "MarkedForRefund" && (
                <div>
                  <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Mã tham chiếu hoàn tiền (nếu có)</label>
                  <input
                    type="text"
                    value={reconcileRef}
                    onChange={(e) => setReconcileRef(e.target.value)}
                    placeholder="VD: REF-LATE-001"
                    className="w-full rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
              )}
            </div>
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setReconcilingLate(null)} disabled={submittingReconcile} className="text-xs border-zinc-800 text-zinc-400">
                Đóng
              </Button>
              <Button
                onClick={submitReconcileLatePayment}
                disabled={submittingReconcile || !reconcileNote.trim()}
                className="text-xs bg-violet-600 hover:bg-violet-500 text-white font-semibold"
              >
                {submittingReconcile ? "Đang lưu..." : "Xác nhận đối soát"}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
