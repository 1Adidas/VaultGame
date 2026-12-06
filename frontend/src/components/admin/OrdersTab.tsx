"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { useSearchParams } from "next/navigation";
import { api, type ApiResponse } from "@/lib/api/client";
import { formatPrice, formatDateTime } from "@/lib/utils";
import { Button, Card } from "@/components/ui/button";
import { useToastStore } from "@/lib/toast/store";
import { useAdminStats } from "@/hooks/useGames";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, XCircle, AlertTriangle, Clock, CreditCard, History } from "lucide-react";
import { matchesOrderTab, type OrderFilterTab } from "@/lib/storeRules";

type OrderFilter = OrderFilterTab;

const VALID_FILTERS: OrderFilter[] = ["all", "normal", "cancelled", "refund", "late"];

export default function OrdersTab() {
  const locale = useLocale();
  const searchParams = useSearchParams();
  const isVi = locale === "vi";
  const isZh = locale === "zh";

  const initialFilterParam = searchParams.get("filter") as OrderFilter | null;
  const initialQueryParam = searchParams.get("q")?.trim() ?? "";

  const [statusFilter, setStatusFilter] = useState<OrderFilter>(
    initialFilterParam && VALID_FILTERS.includes(initialFilterParam) ? initialFilterParam : "all"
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
    const qParam = searchParams.get("q")?.trim();
    if (typeof qParam === "string" && qParam.length > 0) {
      setSearchInput(qParam);
      setSearchQuery(qParam);
      setPage(1);
    }
  }, [searchParams]);

  const { data: adminStats, refetch: refetchAdminStats } = useAdminStats();

  const { data: ordersResponse, isLoading, refetch: refetchOrders } = useQuery({
    queryKey: ["admin-orders-list", page, searchQuery, statusFilter],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<any[]>>("/admin/orders", {
        params: {
          page,
          pageSize,
          q: searchQuery || undefined,
          status: statusFilter !== "late" && statusFilter !== "all" ? statusFilter : undefined,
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
  const [approvingOrder, setApprovingOrder] = useState<{ id: string; code: string; bankSummary?: string } | null>(null);
  const [adminNote, setAdminNote] = useState("");
  const [refundMethod, setRefundMethod] = useState("BankTransfer");
  const [refundReference, setRefundReference] = useState("");
  const [submittingApprove, setSubmittingApprove] = useState(false);

  // Reject Cancellation
  const [rejectingOrder, setRejectingOrder] = useState<{ id: string; code: string } | null>(null);
  const [submittingReject, setSubmittingReject] = useState(false);

  // Step 2 Complete Refund -> Refunded
  const [completingRefundOrder, setCompletingRefundOrder] = useState<{ id: string; code: string; refundMethod?: string; bankSummary?: string } | null>(null);
  const [completeRefundRef, setCompleteRefundRef] = useState("");
  const [completeRefundMethod, setCompleteRefundMethod] = useState("BankTransfer");
  const [completeRefundNote, setCompleteRefundNote] = useState("");
  const [submittingCompleteRefund, setSubmittingCompleteRefund] = useState(false);

  // Late Payment Reconciliation
  const [reconcilingLate, setReconcilingLate] = useState<any | null>(null);
  const [reconcileAction, setReconcileAction] = useState<"ApprovedToPaid" | "MarkedForRefund" | "Ignored">("ApprovedToPaid");
  const [reconcileNote, setReconcileNote] = useState("");
  const [reconcileRef, setReconcileRef] = useState("");
  const [submittingReconcile, setSubmittingReconcile] = useState(false);

  const [expandedHistoryOrderId, setExpandedHistoryOrderId] = useState<string | null>(null);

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
        refundMethod: refundMethod || "BankTransfer",
        refundReference: refundReference.trim() || undefined,
      });
      toastSuccess(isVi ? "Đã duyệt hủy và thu hồi license. Vui lòng hoàn tiền thật và xác nhận Bước 2." : "Cancellation approved. Complete transfer then confirm refund.");
      setApprovingOrder(null);
      setAdminNote("");
      setRefundReference("");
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
      await api.post(`/admin/orders/${completingRefundOrder.id}/complete-refund`, {
        refundReference: completeRefundRef.trim(),
        refundMethod: completeRefundMethod || "BankTransfer",
        adminNote: completeRefundNote.trim() || undefined,
      });
      toastSuccess(isVi ? "Đã xác nhận hoàn tiền thành công! Đơn hàng chuyển sang Refunded." : "Order marked as Refunded.");
      setCompletingRefundOrder(null);
      setCompleteRefundRef("");
      setCompleteRefundNote("");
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
  const globalTotalOrders = typeof adminStats?.totalOrders === "number" ? adminStats.totalOrders : null;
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
      <div className="flex flex-wrap items-center justify-between gap-4">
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
            className="flex items-center gap-1.5 mr-2"
          >
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={isVi ? "Tìm mã đơn / email / game..." : isZh ? "搜索订单号/邮箱/游戏..." : "Search code / email / game..."}
              className="rounded-xl border border-white/10 bg-zinc-900/60 px-3 py-1.5 text-xs text-white outline-none focus:border-violet-500 w-52"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
            >
              {isVi ? "Tìm" : isZh ? "搜索" : "Find"}
            </button>
          </form>
          <button
            onClick={() => { setStatusFilter("all"); setPage(1); }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border transition cursor-pointer ${
              statusFilter === "all"
                ? "bg-violet-600 border-violet-500 text-white"
                : "bg-zinc-900/40 border-white/5 text-zinc-400 hover:text-white"
            }`}
          >
            {isVi ? "Tất cả" : isZh ? "全部" : "All"}{globalTotalOrders !== null ? ` (${globalTotalOrders})` : statusFilter === "all" ? ` (${totalFilteredOrders})` : ""}
          </button>
          <button
            onClick={() => { setStatusFilter("normal"); setPage(1); }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border transition cursor-pointer ${
              statusFilter === "normal"
                ? "bg-violet-600 border-violet-500 text-white"
                : "bg-zinc-900/40 border-white/5 text-zinc-400 hover:text-white"
            }`}
          >
            {isVi ? "Đơn thường" : isZh ? "普通订单" : "Standard"}{statusFilter === "normal" ? ` (${totalFilteredOrders})` : ""}
          </button>
          <button
            onClick={() => { setStatusFilter("cancelled"); setPage(1); }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border transition flex items-center gap-2 cursor-pointer ${
              statusFilter === "cancelled"
                ? "bg-violet-600 border-violet-500 text-white"
                : "bg-zinc-900/40 border-white/5 text-zinc-400 hover:text-white"
            }`}
          >
            {isVi ? "Đã hủy / Lỗi" : isZh ? "已取消/失败" : "Cancelled"}{statusFilter === "cancelled" ? ` (${totalFilteredOrders})` : ""}
          </button>
          <button
            onClick={() => { setStatusFilter("refund"); setPage(1); }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border transition flex items-center gap-2 cursor-pointer ${
              statusFilter === "refund"
                ? "bg-violet-600 border-violet-500 text-white"
                : "bg-zinc-900/40 border-white/5 text-zinc-400 hover:text-white"
            }`}
          >
            {isVi ? "Hoàn tiền" : isZh ? "退款处理" : "Refunds"}{statusFilter === "refund" ? ` (${totalFilteredOrders})` : ""}
            {globalPendingRefunds > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] bg-amber-500 text-zinc-950 font-bold rounded-full">
                {globalPendingRefunds}
              </span>
            )}
          </button>
          <button
            onClick={() => { setStatusFilter("late"); setPage(1); }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl border transition flex items-center gap-2 cursor-pointer ${
              statusFilter === "late"
                ? "bg-violet-600 border-violet-500 text-white"
                : "bg-zinc-900/40 border-white/5 text-zinc-400 hover:text-white"
            }`}
          >
            Giao dịch trễ (QR hết hạn)
            {pendingLateCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] bg-rose-500 text-white font-bold rounded-full">
                {pendingLateCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {statusFilter === "late" ? (
        <Card className="p-6 bg-zinc-900/40 border-white/5 backdrop-blur overflow-hidden">
          <h3 className="text-base font-semibold text-white mb-4 flex items-center gap-2">
            <Clock className="size-4 text-amber-400" />
            Danh sách giao dịch webhook nhận sau khi QR hết hạn / bất thường
          </h3>
          {loadingLate ? (
            <p className="text-sm text-zinc-500">Đang tải dữ liệu giao dịch trễ...</p>
          ) : latePayments.length === 0 ? (
            <p className="text-sm text-zinc-500 py-6 text-center">Không có giao dịch trễ nào cần đối soát.</p>
          ) : (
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
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            lp.status === "PendingReview" ? "bg-amber-500/15 text-amber-300 border-amber-500/30" :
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
          )}
        </Card>
      ) : (
        <Card className="p-6 bg-zinc-900/40 border-white/5 backdrop-blur overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-zinc-400">
              <thead>
                <tr className="border-b border-white/5 text-zinc-500 font-semibold">
                  <th className="py-3 px-2">Mã Đơn Hàng</th>
                  <th className="py-3 px-2">Khách Hàng</th>
                  <th className="py-3 px-2">Trò Chơi Đã Mua</th>
                  <th className="py-3 px-2">Tổng Thanh Toán</th>
                  <th className="py-3 px-2">Trạng Thái & Chi Tiết</th>
                  <th className="py-3 px-2">Thời Gian</th>
                  <th className="py-3 px-2 text-right">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filteredOrders.map((o: any) => {
                  const historyCount = o.cancellationRequests?.length ?? 0;
                  const isExpanded = expandedHistoryOrderId === o.id;
                  return (
                    <tr key={o.id} className="hover:text-white transition align-top">
                      <td className="py-4 px-2 font-mono font-semibold text-zinc-200">{o.orderCode}</td>
                      <td className="py-4 px-2">
                        <div className="flex flex-col">
                          <span className="font-medium text-zinc-300">{o.buyerFullName}</span>
                          <span className="text-xs text-zinc-500">{o.buyerEmail}</span>
                        </div>
                      </td>
                      <td className="py-4 px-2 max-w-[240px]">
                        <div className="flex flex-col gap-1">
                          {o.items?.map((item: any, i: number) => (
                            <span key={i} className="text-xs text-zinc-300 truncate" title={item.gameTitle}>
                              • {item.gameTitle}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-4 px-2 font-bold text-violet-300 whitespace-nowrap">{formatPrice(o.totalAmount)}</td>
                      <td className="py-4 px-2">
                        <div className="flex flex-col items-start gap-1 max-w-[260px]">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${getStatusStyle(o.status)}`}>
                            {getStatusLabel(o.status)}
                          </span>
                          {o.isOverdueRefund && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold border bg-rose-500/15 text-rose-400 border-rose-500/30">
                              Quá hạn chuyển &gt;24h
                            </span>
                          )}
                          {(o.downloadUsageSummary || o.playTimeMinutes > 0) && (
                            <span className="text-[10px] text-zinc-400">
                              Sử dụng: {o.downloadUsageSummary || "Chưa tải"} · {o.playTimeMinutes ?? 0} phút
                            </span>
                          )}
                          {o.cancelReason && (
                            <span className="text-[10px] text-zinc-400 break-words">
                              Lý do: {o.cancelReason}
                            </span>
                          )}
                          {o.adminNote && (
                            <span className="text-[10px] text-zinc-400 break-words">
                              Admin: {o.adminNote}
                            </span>
                          )}
                          {o.refundReference && (
                            <span className="text-[10px] text-emerald-400 font-mono break-all">
                              Ref: {o.refundReference} ({o.refundMethod || "Manual"})
                            </span>
                          )}
                          {historyCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedHistoryOrderId(isExpanded ? null : o.id)}
                              className="inline-flex items-center gap-1 text-[10px] text-violet-400 hover:underline mt-0.5 cursor-pointer"
                            >
                              <History className="size-3" />
                              {isExpanded ? "Ẩn lịch sử hoàn tiền" : `Xem lịch sử yêu cầu (${historyCount})`}
                            </button>
                          )}
                          {isExpanded && historyCount > 0 && (
                            <div className="mt-1 space-y-1.5 w-full rounded-lg border border-white/5 bg-zinc-950/80 p-2 text-[10px]">
                              {o.cancellationRequests.map((req: any, idx: number) => (
                                <div key={req.id || idx} className="border-b border-white/5 last:border-0 pb-1 last:pb-0">
                                  <div className="flex justify-between text-zinc-300 font-semibold">
                                    <span>Lần #{req.attemptNumber}: {req.status}</span>
                                    <span className="text-zinc-500">{formatDateTime(req.createdAt)}</span>
                                  </div>
                                  <div className="text-zinc-400">Lý do: {req.reason}</div>
                                  {(req.refundBankName || req.refundAccountNumber || req.refundAccountHolder) && (
                                    <div className="text-sky-300 font-mono">
                                      TK nhận hoàn: {[req.refundBankName, req.refundAccountNumber, req.refundAccountHolder].filter(Boolean).join(" · ")}
                                    </div>
                                  )}
                                  {req.adminNote && <div className="text-zinc-400">Admin: {req.adminNote}</div>}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-4 px-2 text-xs text-zinc-500 whitespace-nowrap">
                        <div>Tạo: {formatDateTime(o.createdAt)}</div>
                        {o.completedAt && <div className="text-emerald-500/80">Xong: {formatDateTime(o.completedAt)}</div>}
                        {o.refundedAt && <div className="text-teal-400/80">Hoàn: {formatDateTime(o.refundedAt)}</div>}
                      </td>
                      <td className="py-4 px-2 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          {o.status === "CancellationPending" && (
                            <>
                              <button
                                onClick={() => {
                                  const bankReq = (o.cancellationRequests ?? []).find((r: any) => r.refundAccountNumber || r.refundBankName || r.refundAccountHolder);
                                  const bankSummary = bankReq ? [bankReq.refundBankName, bankReq.refundAccountNumber, bankReq.refundAccountHolder].filter(Boolean).join(" · ") : undefined;
                                  setApprovingOrder({ id: o.id, code: o.orderCode, bankSummary });
                                  setAdminNote("");
                                  setRefundMethod("BankTransfer");
                                  setRefundReference("");
                                }}
                                className="rounded bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600 hover:text-white px-2.5 py-1 text-xs transition border border-emerald-500/25 font-semibold cursor-pointer"
                              >
                                {isVi ? "Duyệt hủy" : "Approve"}
                              </button>
                              <button
                                onClick={() => {
                                  setRejectingOrder({ id: o.id, code: o.orderCode });
                                  setAdminNote("");
                                }}
                                className="rounded bg-rose-600/20 text-rose-400 hover:bg-rose-600 hover:text-white px-2.5 py-1 text-xs transition border border-rose-500/25 font-semibold cursor-pointer"
                              >
                                {isVi ? "Từ chối" : "Reject"}
                              </button>
                            </>
                          )}
                          {o.status === "CancellationApproved" && (
                            <button
                              onClick={() => {
                                const bankReq = (o.cancellationRequests ?? []).find((r: any) => r.refundAccountNumber || r.refundBankName || r.refundAccountHolder);
                                const bankSummary = bankReq ? [bankReq.refundBankName, bankReq.refundAccountNumber, bankReq.refundAccountHolder].filter(Boolean).join(" · ") : undefined;
                                setCompletingRefundOrder({ id: o.id, code: o.orderCode, refundMethod: o.refundMethod, bankSummary });
                                setCompleteRefundMethod(o.refundMethod || "BankTransfer");
                                setCompleteRefundRef("");
                                setCompleteRefundNote("");
                              }}
                              className="rounded bg-teal-600/20 text-teal-300 hover:bg-teal-600 hover:text-white px-2.5 py-1 text-xs transition border border-teal-500/25 font-semibold cursor-pointer inline-flex items-center gap-1"
                            >
                              <CreditCard className="size-3.5" />
                              Hoàn tất hoàn tiền
                            </button>
                          )}
                          {(o.status === "Pending" || o.status === "Expired") && (
                            <button
                              onClick={() => {
                                setCancelingOrder({ id: o.id, code: o.orderCode });
                                setCancelReason("");
                              }}
                              className="rounded bg-red-600/20 text-red-400 hover:bg-red-600 hover:text-white px-2.5 py-1 text-xs transition border border-red-500/25 font-semibold cursor-pointer"
                            >
                              {isVi ? "Hủy đơn" : "Cancel"}
                            </button>
                          )}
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

      {/* Cancel Pending/Expired Order Modal */}
      {cancelingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <Card className="w-full max-w-md bg-zinc-900 border-zinc-800 p-6 shadow-2xl space-y-5">
            <div>
              <h3 className="text-lg font-bold text-white">Hủy đơn chưa thanh toán {cancelingOrder.code}</h3>
              <p className="text-xs text-zinc-400 mt-2 leading-relaxed">
                Chỉ áp dụng cho đơn Pending hoặc Expired chưa thu tiền. Đơn đã Paid phải thực hiện qua quy trình hoàn tiền chuẩn.
              </p>
            </div>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Lý do hủy đơn (tùy chọn)..."
              className="w-full h-24 rounded-lg border border-white/10 bg-zinc-950 px-4 py-2 text-sm text-white outline-none focus:border-violet-500 resize-none"
            />
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setCancelingOrder(null)} disabled={submittingCancel} className="text-xs border-zinc-800 text-zinc-400">
                Bỏ qua
              </Button>
              <Button onClick={submitCancelOrder} disabled={submittingCancel} className="text-xs bg-red-600 hover:bg-red-500 text-white font-semibold">
                {submittingCancel ? "Đang xử lý..." : "Xác nhận hủy đơn"}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Approve Cancellation Modal (Step 1) */}
      {approvingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <Card className="w-full max-w-md bg-zinc-900 border-zinc-800 p-6 shadow-2xl space-y-5">
            <div>
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <CheckCircle2 className="size-5 text-emerald-400" />
                Duyệt yêu cầu hủy {approvingOrder.code} (Bước 1)
              </h3>
              <p className="text-xs text-zinc-400 mt-2 leading-relaxed">
                Hệ thống sẽ thu hồi quyền sở hữu game và chuyển đơn sang trạng thái Chờ hoàn tiền (CancellationApproved). Sau khi chuyển tiền thật cho khách, hãy bấm "Hoàn tất hoàn tiền" để chuyển sang Refunded.
              </p>
              {approvingOrder.bankSummary && (
                <div className="mt-3 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                  <span className="font-semibold">TK nhận hoàn khách cung cấp:</span>{" "}
                  <span className="font-mono">{approvingOrder.bankSummary}</span>
                </div>
              )}
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Ghi chú đối soát (Bắt buộc)</label>
                <textarea
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="Nhập lý do duyệt và thông tin đối soát..."
                  className="w-full h-20 rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-sm text-white outline-none focus:border-violet-500 resize-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Phương thức hoàn</label>
                  <select
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-xs text-white outline-none"
                  >
                    <option value="BankTransfer">Chuyển khoản NH</option>
                    <option value="Manual">Thủ công</option>
                    <option value="Sepay">Sepay Refund</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Mã tham chiếu (nếu có)</label>
                  <input
                    type="text"
                    value={refundReference}
                    onChange={(e) => setRefundReference(e.target.value)}
                    placeholder="VD: REF-..."
                    className="w-full rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setApprovingOrder(null)} disabled={submittingApprove} className="text-xs border-zinc-800 text-zinc-400">
                Bỏ qua
              </Button>
              <Button
                onClick={submitApproveCancellation}
                disabled={submittingApprove || !adminNote.trim()}
                className="text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
              >
                {submittingApprove ? "Đang xử lý..." : "Xác nhận duyệt hủy"}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Reject Cancellation Modal */}
      {rejectingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <Card className="w-full max-w-md bg-zinc-900 border-zinc-800 p-6 shadow-2xl space-y-5">
            <div>
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <XCircle className="size-5 text-rose-500" />
                Từ chối yêu cầu hoàn tiền {rejectingOrder.code}
              </h3>
              <p className="text-xs text-zinc-400 mt-2 leading-relaxed">
                Đơn hàng sẽ quay về Paid. Khách hàng vẫn có thể gửi lại yêu cầu mới tối đa theo chính sách nếu bổ sung thông tin.
              </p>
            </div>
            <div>
              <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Lý do từ chối (Bắt buộc)</label>
              <textarea
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder="Nhập lý do từ chối..."
                className="w-full h-24 rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-sm text-white outline-none focus:border-violet-500 resize-none"
              />
            </div>
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setRejectingOrder(null)} disabled={submittingReject} className="text-xs border-zinc-800 text-zinc-400">
                Bỏ qua
              </Button>
              <Button
                onClick={submitRejectCancellation}
                disabled={submittingReject || !adminNote.trim()}
                className="text-xs bg-rose-600 hover:bg-rose-500 text-white font-semibold"
              >
                {submittingReject ? "Đang xử lý..." : "Xác nhận từ chối"}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Step 2 Complete Refund Modal */}
      {completingRefundOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <Card className="w-full max-w-md bg-zinc-900 border-zinc-800 p-6 shadow-2xl space-y-5">
            <div>
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <CreditCard className="size-5 text-teal-400" />
                Xác nhận đã hoàn tiền {completingRefundOrder.code} (Bước 2)
              </h3>
              <p className="text-xs text-zinc-400 mt-2 leading-relaxed">
                Chỉ bấm xác nhận sau khi đã chuyển tiền thành công cho khách hàng. Đơn hàng sẽ chuyển sang trạng thái Refunded vĩnh viễn.
              </p>
              {completingRefundOrder.bankSummary && (
                <div className="mt-3 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                  <span className="font-semibold">TK nhận hoàn khách cung cấp:</span>{" "}
                  <span className="font-mono">{completingRefundOrder.bankSummary}</span>
                </div>
              )}
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Mã giao dịch hoàn tiền (Bắt buộc)</label>
                <input
                  type="text"
                  value={completeRefundRef}
                  onChange={(e) => setCompleteRefundRef(e.target.value)}
                  placeholder="VD: FT2612029988123"
                  className="w-full rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-sm text-white outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Phương thức hoàn tiền</label>
                <select
                  value={completeRefundMethod}
                  onChange={(e) => setCompleteRefundMethod(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="BankTransfer">Chuyển khoản NH</option>
                  <option value="Manual">Thủ công</option>
                  <option value="Sepay">Sepay Refund</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-zinc-400 uppercase block mb-1">Ghi chú bổ sung (Tùy chọn)</label>
                <textarea
                  value={completeRefundNote}
                  onChange={(e) => setCompleteRefundNote(e.target.value)}
                  placeholder="Thời điểm chuyển khoản, tên người nhận..."
                  className="w-full h-20 rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-xs text-white outline-none resize-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setCompletingRefundOrder(null)} disabled={submittingCompleteRefund} className="text-xs border-zinc-800 text-zinc-400">
                Bỏ qua
              </Button>
              <Button
                onClick={submitCompleteRefund}
                disabled={submittingCompleteRefund || !completeRefundRef.trim()}
                className="text-xs bg-teal-600 hover:bg-teal-500 text-white font-semibold"
              >
                {submittingCompleteRefund ? "Đang xử lý..." : "Xác nhận Refunded"}
              </Button>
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
