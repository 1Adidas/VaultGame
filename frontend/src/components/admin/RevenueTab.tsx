"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { api, type ApiResponse } from "@/lib/api/client";
import { formatPrice, formatDateTime, formatAnalyticsTime } from "@/lib/utils";
import { Card } from "@/components/ui/button";
import { RefreshCw, ArrowUpRight } from "lucide-react";

type PeriodPreset = "today" | "7d" | "30d" | "month" | "all" | "custom";
const VALID_PRESETS: PeriodPreset[] = ["today", "7d", "30d", "month", "all", "custom"];

interface RevenuePoint {
  time: string;
  amount: number;
  orderCount: number;
}

interface GameRevenuePoint {
  gameId?: string | null;
  gameTitle: string;
  amount: number;
  orderCount: number;
}

interface PaymentMethodRevenue {
  method: string;
  orderCount: number;
  amount: number;
}

interface AdminRevenueData {
  totalRevenue: number;
  grossRevenue: number;
  refundedAmount: number;
  pendingPaymentAmount: number;
  pendingPaymentCount: number;
  pendingRefundAmount: number;
  pendingRefundCount: number;
  pendingLateReviewCount: number;
  paidOrderCount: number;
  refundedOrderCount: number;
  averageOrderValue: number;
  refundRatePercent: number;
  previousNetRevenue: number | null;
  dailyRevenue: RevenuePoint[];
  monthlyRevenue: RevenuePoint[];
  gameRevenue: GameRevenuePoint[];
  paymentMethods: PaymentMethodRevenue[] | null;
  generatedAtUtc: string | null;
}

function getVnTodayDate(): Date {
  const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate()));
}

function toIsoDateUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function getPresetRange(preset: PeriodPreset): { from?: string; to?: string; label: string } {
  const todayDate = getVnTodayDate();
  const today = toIsoDateUtc(todayDate);
  if (preset === "today") {
    return { from: today, to: today, label: "Hôm nay" };
  }
  if (preset === "7d") {
    const start = new Date(todayDate);
    start.setUTCDate(start.getUTCDate() - 6);
    return { from: toIsoDateUtc(start), to: today, label: "7 ngày qua" };
  }
  if (preset === "30d") {
    const start = new Date(todayDate);
    start.setUTCDate(start.getUTCDate() - 29);
    return { from: toIsoDateUtc(start), to: today, label: "30 ngày qua" };
  }
  if (preset === "month") {
    const start = new Date(Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth(), 1));
    return { from: toIsoDateUtc(start), to: today, label: "Tháng này" };
  }
  return { label: "Toàn thời gian" };
}

export default function RevenueTab() {
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();

  const urlPreset = searchParams.get("preset") as PeriodPreset | null;
  const urlFrom = searchParams.get("from") ?? "";
  const urlTo = searchParams.get("to") ?? "";

  const [preset, setPreset] = useState<PeriodPreset>(
    urlPreset && VALID_PRESETS.includes(urlPreset) ? urlPreset : "30d"
  );
  const [customFrom, setCustomFrom] = useState(() => urlFrom || getPresetRange("30d").from || "");
  const [customTo, setCustomTo] = useState(() => urlTo || getPresetRange("30d").to || "");
  const [granularity, setGranularity] = useState<"daily" | "monthly">("daily");
  const [gameSort, setGameSort] = useState<"amount" | "orders">("amount");

  useEffect(() => {
    const p = searchParams.get("preset") as PeriodPreset | null;
    if (p && VALID_PRESETS.includes(p)) {
      setPreset(p);
    }
    const f = searchParams.get("from");
    const t = searchParams.get("to");
    if (f) setCustomFrom(f);
    if (t) setCustomTo(t);
  }, [searchParams]);

  const syncUrl = (nextPreset: PeriodPreset, nextFrom?: string, nextTo?: string) => {
    const qs = new URLSearchParams();
    qs.set("tab", "revenue");
    qs.set("preset", nextPreset);
    if (nextPreset === "custom") {
      if (nextFrom) qs.set("from", nextFrom);
      if (nextTo) qs.set("to", nextTo);
    }
    router.replace(`/${locale}/admin?${qs.toString()}`, { scroll: false });
  };

  const activeRange = useMemo(() => {
    if (preset === "custom") {
      return {
        from: customFrom || undefined,
        to: customTo || undefined,
        label: customFrom && customTo ? `${customFrom} → ${customTo}` : "Tùy chọn",
      };
    }
    return getPresetRange(preset);
  }, [preset, customFrom, customTo]);

  const { data: revenueData, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["admin-revenue-details", activeRange.from ?? "all", activeRange.to ?? "all"],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<AdminRevenueData>>("/admin/revenue", {
        params: {
          from: activeRange.from,
          to: activeRange.to,
        },
      });
      return data.data;
    },
  });

  const r: AdminRevenueData = revenueData ?? {
    totalRevenue: 0,
    grossRevenue: 0,
    refundedAmount: 0,
    pendingPaymentAmount: 0,
    pendingPaymentCount: 0,
    pendingRefundAmount: 0,
    pendingRefundCount: 0,
    pendingLateReviewCount: 0,
    paidOrderCount: 0,
    refundedOrderCount: 0,
    averageOrderValue: 0,
    refundRatePercent: 0,
    previousNetRevenue: null,
    dailyRevenue: [],
    monthlyRevenue: [],
    gameRevenue: [],
    paymentMethods: [],
    generatedAtUtc: null,
  };

  const timeSeries = (granularity === "daily" ? r.dailyRevenue : r.monthlyRevenue) ?? [];
  const maxSeriesAmount = Math.max(1, ...timeSeries.map((pt) => Number(pt.amount) || 0));

  const sortedGames = useMemo(() => {
    const list = [...(r.gameRevenue ?? [])];
    return list.sort((a, b) =>
      gameSort === "orders" ? b.orderCount - a.orderCount || b.amount - a.amount : b.amount - a.amount
    );
  }, [r.gameRevenue, gameSort]);

  const periodDeltaText = useMemo(() => {
    if (r.previousNetRevenue === null || r.previousNetRevenue === undefined) return null;
    if (r.previousNetRevenue === 0) {
      return r.totalRevenue === 0
        ? "Kỳ trước: 0 ₫ (không đổi)"
        : `Kỳ trước: 0 ₫ (tăng +${formatPrice(r.totalRevenue)})`;
    }
    const pct = ((r.totalRevenue - r.previousNetRevenue) / r.previousNetRevenue) * 100;
    const sign = pct >= 0 ? "+" : "";
    return `So với kỳ trước (${formatPrice(r.previousNetRevenue)}): ${sign}${pct.toFixed(1)}%`;
  }, [r.previousNetRevenue, r.totalRevenue]);

  const goToOrders = (filter: string, extra?: Record<string, string | undefined>, includeRange = true) => {
    const qs = new URLSearchParams();
    qs.set("tab", "orders");
    if (filter) qs.set("filter", filter);
    if (includeRange && preset !== "all") {
      if (activeRange.from) qs.set("from", activeRange.from);
      if (activeRange.to) qs.set("to", activeRange.to);
    }
    if (extra) {
      Object.entries(extra).forEach(([k, v]) => {
        if (v) qs.set(k, v);
      });
    }
    router.push(`/${locale}/admin?${qs.toString()}`);
  };

  const goToPointOrders = (ptTime: string) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(ptTime)) {
      goToOrders("net_paid", { from: ptTime, to: ptTime }, false);
      return;
    }
    if (/^\d{4}-\d{2}$/.test(ptTime)) {
      const [yStr, mStr] = ptTime.split("-");
      const y = Number(yStr);
      const m = Number(mStr);
      const monthStart = `${ptTime}-01`;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const monthEnd = `${ptTime}-${String(lastDay).padStart(2, "0")}`;
      const clampedFrom = activeRange.from && activeRange.from > monthStart ? activeRange.from : monthStart;
      const clampedTo = activeRange.to && activeRange.to < monthEnd ? activeRange.to : monthEnd;
      goToOrders("net_paid", { from: clampedFrom, to: clampedTo }, false);
      return;
    }
    goToOrders("net_paid");
  };

  return (
    <div className="space-y-6">
      {/* Header + Period Filter + Export */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-white">Doanh thu</h1>
            <p className="text-[13px] text-zinc-400 mt-1">
              Múi giờ UTC+7
              {r.generatedAtUtc ? ` · Cập nhật lúc ${formatDateTime(r.generatedAtUtc)}` : ""}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900/50 border border-white/[0.08] hover:border-white/20 text-xs font-medium text-zinc-300 hover:text-white transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} />
              <span>Làm mới</span>
            </button>
          </div>
        </div>

        {/* Date Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-zinc-950 p-1">
            {(
              [
                { id: "today", label: "Hôm nay" },
                { id: "7d", label: "7 ngày" },
                { id: "30d", label: "30 ngày" },
                { id: "month", label: "Tháng này" },
                { id: "all", label: "Toàn thời gian" },
                { id: "custom", label: "Tùy chọn" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPreset(item.id);
                  syncUrl(item.id, customFrom, customTo);
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition cursor-pointer ${
                  preset === item.id
                    ? "bg-[#6D4AE0] text-white"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {preset === "custom" && (
            <div className="flex flex-wrap items-center gap-2 ml-1">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => {
                  setCustomFrom(e.target.value);
                  syncUrl("custom", e.target.value, customTo);
                }}
                aria-label="Từ ngày"
                className="rounded-xl border border-white/10 bg-zinc-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#6D4AE0]"
              />
              <span className="text-xs text-zinc-500">→</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => {
                  setCustomTo(e.target.value);
                  syncUrl("custom", customFrom, e.target.value);
                }}
                aria-label="Đến ngày"
                className="rounded-xl border border-white/10 bg-zinc-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#6D4AE0]"
              />
            </div>
          )}
        </div>
      </div>

      {isLoading ? (
        <Card className="p-8 bg-zinc-900/40 border-white/5 text-sm text-zinc-400">
          Đang tải dữ liệu doanh thu...
        </Card>
      ) : isError ? (
        <Card
          role="alert"
          className="p-8 bg-zinc-900/40 border-rose-500/20 flex flex-wrap items-center justify-between gap-4"
        >
          <div>
            <p className="text-sm font-semibold text-rose-300">Không thể tải dữ liệu doanh thu</p>
            <p className="text-[13px] text-zinc-400 mt-0.5">
              Máy chủ gặp lỗi khi tổng hợp số liệu. Vui lòng thử lại sau khi backend sẵn sàng.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="px-3.5 py-1.5 rounded-xl bg-zinc-900/60 border border-white/10 hover:border-white/25 text-xs font-medium text-white transition cursor-pointer"
          >
            Thử lại
          </button>
        </Card>
      ) : (
        <>
          {/* Summary Row: Net / Gross / Refunded + Operational KPIs */}
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="p-6 bg-zinc-900/40 border-white/5 lg:col-span-6 flex flex-col justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Doanh thu thực ({activeRange.label})
                  </span>
                  {periodDeltaText && (
                    <span className="text-xs font-medium text-zinc-300 tabular-nums">
                      {periodDeltaText}
                    </span>
                  )}
                </div>
                <p className="text-4xl font-bold text-white tabular-nums">
                  {formatPrice(r.totalRevenue)}
                </p>
                <p className="text-[13px] text-zinc-400">
                  Doanh thu thực = Tổng thu (đơn đã thanh toán) − Đã hoàn tiền; chưa gồm đơn đang chờ thanh toán.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-4 pt-4 border-t border-white/[0.06] tabular-nums">
                <div>
                  <span className="text-xs text-zinc-400 block">Tổng thu (Gross)</span>
                  <span className="text-base font-bold text-zinc-100">{formatPrice(r.grossRevenue)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => goToOrders("refunded")}
                  className="text-left group cursor-pointer"
                >
                  <span className="text-xs text-zinc-400 group-hover:text-white block transition">
                    Đã hoàn ({r.refundedOrderCount}) →
                  </span>
                  <span className="text-base font-bold text-rose-400">
                    {r.refundedAmount > 0 ? `-${formatPrice(r.refundedAmount)}` : formatPrice(0)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => goToOrders("net_paid")}
                  className="text-left group cursor-pointer"
                >
                  <span className="text-xs text-zinc-400 group-hover:text-white block transition">
                    Doanh thu thực (Net) →
                  </span>
                  <span className="text-base font-bold text-emerald-400">{formatPrice(r.totalRevenue)}</span>
                </button>
              </div>
            </Card>

            {/* Order Quality & Pending Amounts */}
            <Card className="p-6 bg-zinc-900/40 border-white/5 lg:col-span-3 flex flex-col justify-between gap-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Đơn hàng &amp; hiệu quả
              </h2>
              <div className="space-y-3 tabular-nums">
                <button
                  type="button"
                  onClick={() => goToOrders("net_paid")}
                  className="w-full flex items-baseline justify-between text-left hover:text-white text-zinc-400 transition cursor-pointer"
                >
                  <span className="text-[13px]">Số đơn hợp lệ →</span>
                  <span className="text-base font-bold text-white">{r.paidOrderCount}</span>
                </button>
                <div className="flex items-baseline justify-between">
                  <span className="text-[13px] text-zinc-400">Giá trị đơn TB</span>
                  <span className="text-base font-bold text-white">{formatPrice(r.averageOrderValue)}</span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-[13px] text-zinc-400">Tỷ lệ hoàn tiền</span>
                  <span className="text-base font-bold text-white">{r.refundRatePercent.toFixed(1)}%</span>
                </div>
              </div>
              <div className="pt-3 border-t border-white/[0.06] text-xs text-zinc-400">
                Kênh thanh toán:{" "}
                {r.paymentMethods && r.paymentMethods.length > 0
                  ? r.paymentMethods.map((m) => `${m.method} (${m.orderCount})`).join(", ")
                  : "VietQR (SePay)"}
              </div>
            </Card>

            {/* Pending / Reconciliation Queue */}
            <Card className="p-6 bg-zinc-900/40 border-white/5 lg:col-span-3 flex flex-col justify-between gap-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Khoản đang chờ
              </h2>
              <div className="space-y-2.5 text-[13px] tabular-nums">
                <button
                  type="button"
                  onClick={() => goToOrders("pending")}
                  className="w-full flex items-center justify-between py-1 text-left hover:text-white text-zinc-300 transition cursor-pointer"
                >
                  <span>Chờ thanh toán ({r.pendingPaymentCount})</span>
                  <span className="font-semibold text-white">{formatPrice(r.pendingPaymentAmount)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => goToOrders("pending_refund")}
                  className="w-full flex items-center justify-between py-1 text-left hover:text-white text-zinc-300 transition cursor-pointer"
                >
                  <span>Chờ hoàn tiền ({r.pendingRefundCount})</span>
                  <span className="font-semibold text-amber-300">{formatPrice(r.pendingRefundAmount)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => goToOrders("late", undefined, false)}
                  className="w-full flex items-center justify-between py-1 text-left hover:text-white text-zinc-300 transition cursor-pointer"
                >
                  <span>Chờ đối soát QR trễ</span>
                  <span className="font-semibold text-white">{r.pendingLateReviewCount}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => goToOrders("net_paid")}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#B7A4FF] hover:text-white transition cursor-pointer self-start"
              >
                <span>Mở danh sách đơn hàng</span>
                <ArrowUpRight className="size-3.5" />
              </button>
            </Card>
          </div>

          {/* Time Series Chart + Table & Per-Game Drill-down */}
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Time Series */}
            <Card className="p-6 bg-zinc-900/40 border-white/5 lg:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-white">Chuỗi doanh thu theo thời gian</h2>
                <div className="inline-flex rounded-xl border border-white/[0.08] bg-zinc-950 p-1">
                  <button
                    type="button"
                    onClick={() => setGranularity("daily")}
                    className={`px-3 py-1 text-xs font-medium rounded-lg transition cursor-pointer ${
                      granularity === "daily" ? "bg-[#6D4AE0] text-white" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Theo ngày
                  </button>
                  <button
                    type="button"
                    onClick={() => setGranularity("monthly")}
                    className={`px-3 py-1 text-xs font-medium rounded-lg transition cursor-pointer ${
                      granularity === "monthly" ? "bg-[#6D4AE0] text-white" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Theo tháng
                  </button>
                </div>
              </div>

              {timeSeries.length === 0 ? (
                <p className="text-[13px] text-zinc-400 py-8 text-center">
                  Không có giao dịch hợp lệ trong khoảng thời gian đã chọn.
                </p>
              ) : (
                <>
                  {/* Lightweight Bar Chart */}
                  <div className="h-36 flex items-end gap-1.5 pt-4 border-b border-white/[0.06] pb-2 overflow-x-auto">
                    {timeSeries.map((pt) => {
                      const heightPct = Math.max(6, Math.round((Number(pt.amount) / maxSeriesAmount) * 100));
                      return (
                        <button
                          key={pt.time}
                          type="button"
                          onClick={() => goToPointOrders(pt.time)}
                          title={`${formatAnalyticsTime(pt.time)}: ${formatPrice(pt.amount)} (${pt.orderCount} đơn)`}
                          className="flex-1 min-w-[18px] h-full flex flex-col justify-end items-center group cursor-pointer"
                        >
                          <div
                            style={{ height: `${heightPct}%` }}
                            className="w-full max-w-[32px] rounded-t bg-[#6D4AE0]/75 group-hover:bg-[#6D4AE0] transition-colors"
                          />
                        </button>
                      );
                    })}
                  </div>

                  {/* Table */}
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-left text-[13px] tabular-nums">
                      <thead>
                        <tr className="border-b border-white/[0.06] text-xs text-zinc-400">
                          <th className="py-2 pr-3 font-semibold">Thời gian</th>
                          <th className="py-2 px-3 text-right font-semibold">Số đơn</th>
                          <th className="py-2 pl-3 text-right font-semibold">Doanh thu thực</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {[...timeSeries].reverse().map((pt) => (
                          <tr
                            key={pt.time}
                            onClick={() => goToPointOrders(pt.time)}
                            className="hover:bg-white/[0.03] cursor-pointer transition"
                          >
                            <td className="py-2.5 pr-3 text-zinc-200">{formatAnalyticsTime(pt.time)}</td>
                            <td className="py-2.5 px-3 text-right text-zinc-300">{pt.orderCount}</td>
                            <td className="py-2.5 pl-3 text-right font-semibold text-white">
                              {formatPrice(pt.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Card>

            {/* Per-Game Breakdown */}
            <Card className="p-6 bg-zinc-900/40 border-white/5 lg:col-span-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-white">Doanh thu theo game</h2>
                <div className="inline-flex rounded-xl border border-white/[0.08] bg-zinc-950 p-1">
                  <button
                    type="button"
                    onClick={() => setGameSort("amount")}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg transition cursor-pointer ${
                      gameSort === "amount" ? "bg-[#6D4AE0] text-white" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Theo tiền
                  </button>
                  <button
                    type="button"
                    onClick={() => setGameSort("orders")}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg transition cursor-pointer ${
                      gameSort === "orders" ? "bg-[#6D4AE0] text-white" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Theo số đơn
                  </button>
                </div>
              </div>

              {sortedGames.length === 0 ? (
                <p className="text-[13px] text-zinc-400 py-8 text-center">
                  Chưa có doanh thu theo game trong kỳ này.
                </p>
              ) : (
                <div className="max-h-[430px] overflow-y-auto">
                  <table className="w-full text-left text-[13px] tabular-nums">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-xs text-zinc-400">
                        <th className="py-2 pr-3 font-semibold">Tựa game</th>
                        <th className="py-2 px-3 text-right font-semibold">Đơn</th>
                        <th className="py-2 pl-3 text-right font-semibold">Doanh thu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {sortedGames.map((g) => (
                        <tr
                          key={g.gameId || g.gameTitle}
                          onClick={() =>
                            goToOrders("net_paid", {
                              gameId: g.gameId ?? undefined,
                              gameTitle: g.gameTitle,
                              q: g.gameId ? undefined : g.gameTitle,
                            })
                          }
                          title={`Xem đơn hàng của ${g.gameTitle}`}
                          className="hover:bg-white/[0.03] cursor-pointer transition group"
                        >
                          <td className="py-2.5 pr-3 text-zinc-200 group-hover:text-white font-medium truncate max-w-[180px]">
                            {g.gameTitle}
                          </td>
                          <td className="py-2.5 px-3 text-right text-zinc-300">{g.orderCount}</td>
                          <td className="py-2.5 pl-3 text-right font-semibold text-white">
                            {formatPrice(g.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
