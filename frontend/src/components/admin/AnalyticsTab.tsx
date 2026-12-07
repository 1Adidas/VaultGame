"use client";

import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ApiResponse } from "@/lib/api/client";
import { useToastStore } from "@/lib/toast/store";
import { formatPrice, formatDate, formatAnalyticsTime } from "@/lib/utils";
import { Button, Card } from "@/components/ui/button";
import {
  ShoppingBag,
  Download,
  Gamepad2,
  Info,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Users,
  BarChart3,
} from "lucide-react";

type AnalyticsSubTab = "business" | "games" | "users";
type GameSortKey = "title" | "price" | "netPurchases" | "downloads" | "demoPlays" | "wishlistCount" | "totalRevenue";

interface AnalyticsTimeSummary {
  revenue: number;
  orders: number;
  downloads: number;
  registrations: number;
  demoPlays: number;
  grossPurchases: number;
  netPurchases: number;
  freeClaims: number;
}

interface AnalyticsTrendPoint {
  time: string;
  revenue: number;
  amount?: number;
  downloads: number;
  registrations: number;
  demoPlays: number;
  purchases: number;
}

interface GameDownloadStat {
  gameId: string;
  title: string;
  downloadCount: number;
}

interface GameDemoStat {
  gameId: string;
  title: string;
  demoPlayCount: number;
  averagePlayTimeSeconds: number;
}

interface GameConversionStat {
  gameId: string;
  title: string;
  playToPurchaseRate: number;
  wishlistToPurchaseRate: number;
}

interface DetailedUserStat {
  id: string;
  email: string;
  fullName: string;
  createdAt: string;
  gamesPurchased: number;
  totalSpent: number;
  demoPlays: number;
  customerSegment: string;
}

interface DetailedGameStat {
  id: string;
  title: string;
  price: number;
  status: string;
  downloads: number;
  demoPlays: number;
  wishlistCount: number;
  totalRevenue: number;
  demoToPurchaseRate: number;
  grossPurchases: number;
  netPurchases: number;
  freeClaims: number;
  ownershipCount: number;
}

interface AdminAnalyticsData {
  selectedPeriod: AnalyticsTimeSummary;
  previousPeriod: AnalyticsTimeSummary;
  dailyTrend: AnalyticsTrendPoint[];
  weeklyTrend: AnalyticsTrendPoint[];
  monthlyTrend: AnalyticsTrendPoint[];
  topDownloadedGames: GameDownloadStat[];
  topDemoPlayedGames: GameDemoStat[];
  gameConversions: GameConversionStat[];
  userStats: DetailedUserStat[];
  gameStats: DetailedGameStat[];
}

export default function AnalyticsTab() {
  const [subTab, setSubTab] = useState<AnalyticsSubTab>("business");

  // Single unified date filter for the entire page
  const [range, setRange] = useState("month");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [filterDates, setFilterDates] = useState({ startDate: "", endDate: "" });

  // Interactive UI controls
  const [showTrendTable, setShowTrendTable] = useState(false);
  const [hideZeroGames, setHideZeroGames] = useState(true);
  const [gameSortKey, setGameSortKey] = useState<GameSortKey>("totalRevenue");
  const [gameSortDir, setGameSortDir] = useState<"asc" | "desc">("desc");

  const { data: analytics, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-analytics-details", range, filterDates],
    queryFn: async () => {
      const params: Record<string, string> = { range };
      if (range === "custom" && filterDates.startDate && filterDates.endDate) {
        params.startDate = new Date(filterDates.startDate).toISOString();
        params.endDate = new Date(filterDates.endDate).toISOString();
      }
      const { data } = await api.get<ApiResponse<AdminAnalyticsData>>("/admin/analytics", { params });
      return data.data;
    },
  });

  const periodLabel = useMemo(() => {
    const now = new Date();
    if (range === "today") return `Hôm nay (${formatDate(now.toISOString())})`;
    if (range === "week") return "7 ngày gần nhất";
    if (range === "month") return `Tháng ${now.getMonth() + 1}/${now.getFullYear()}`;
    if (range === "year") return `Năm ${now.getFullYear()}`;
    if (range === "custom" && filterDates.startDate && filterDates.endDate) {
      return `${formatDate(filterDates.startDate)} – ${formatDate(filterDates.endDate)}`;
    }
    return "Khoảng thời gian đã chọn";
  }, [range, filterDates]);

  const a = analytics ?? {
    selectedPeriod: {
      revenue: 0,
      orders: 0,
      downloads: 0,
      registrations: 0,
      demoPlays: 0,
      grossPurchases: 0,
      netPurchases: 0,
      freeClaims: 0,
    },
    previousPeriod: {
      revenue: 0,
      orders: 0,
      downloads: 0,
      registrations: 0,
      demoPlays: 0,
      grossPurchases: 0,
      netPurchases: 0,
      freeClaims: 0,
    },
    dailyTrend: [],
    weeklyTrend: [],
    monthlyTrend: [],
    topDownloadedGames: [],
    topDemoPlayedGames: [],
    gameConversions: [],
    userStats: [],
    gameStats: [],
  };

  // Match chart resolution automatically to unified page filter
  const trendData = range === "year" ? a.monthlyTrend : a.dailyTrend;
  const maxRevenue = Math.max(...trendData.map((d) => Number(d.amount || d.revenue || 0)), 1);

  const calcGrowth = (current: number, previous: number) => {
    if (previous === 0) {
      return current > 0 ? "Mới" : "—";
    }
    const pct = ((current - previous) / previous) * 100;
    return `${pct >= 0 ? "+" : ""}${pct.toFixed(0)}%`;
  };

  const growthBadgeClass = (current: number, previous: number) => {
    if (previous === 0) {
      return current > 0
        ? "bg-emerald-500/10 text-emerald-400"
        : "bg-white/[0.06] text-zinc-400";
    }
    return current >= previous
      ? "bg-emerald-500/10 text-emerald-400"
      : "bg-rose-500/10 text-rose-400";
  };

  const filteredDownloads = (a.topDownloadedGames ?? []).filter((g) => (g.downloadCount ?? 0) > 0);
  const filteredDemos = (a.topDemoPlayedGames ?? []).filter((g) => (g.demoPlayCount ?? 0) > 0);

  const gameStatsMap = useMemo(() => {
    const map = new Map<string, DetailedGameStat>();
    for (const g of a.gameStats ?? []) {
      map.set(g.id || g.title, g);
    }
    return map;
  }, [a.gameStats]);

  const sortedGameStats = useMemo(() => {
    let list = [...(a.gameStats ?? [])];
    if (hideZeroGames) {
      list = list.filter(
        (g) =>
          (g.grossPurchases ?? 0) > 0 ||
          (g.netPurchases ?? 0) > 0 ||
          (g.freeClaims ?? 0) > 0 ||
          (g.downloads ?? 0) > 0 ||
          (g.demoPlays ?? 0) > 0 ||
          (g.wishlistCount ?? 0) > 0 ||
          (g.totalRevenue ?? 0) > 0
      );
    }
    list.sort((x, y) => {
      if (gameSortKey === "title") {
        return gameSortDir === "asc"
          ? (x.title || "").localeCompare(y.title || "")
          : (y.title || "").localeCompare(x.title || "");
      }
      const vx = Number(x[gameSortKey] ?? 0);
      const vy = Number(y[gameSortKey] ?? 0);
      return gameSortDir === "asc" ? vx - vy : vy - vx;
    });
    return list;
  }, [a.gameStats, hideZeroGames, gameSortKey, gameSortDir]);

  const toggleGameSort = (key: GameSortKey) => {
    if (gameSortKey === key) {
      setGameSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setGameSortKey(key);
      setGameSortDir(key === "title" ? "asc" : "desc");
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <div className="size-8 animate-spin rounded-full border-4 border-[#6D4AE0] border-t-transparent" />
      </div>
    );
  }

  if (isError) {
    return (
      <Card
        role="alert"
        className="p-8 bg-zinc-900/40 border-rose-500/20 flex flex-wrap items-center justify-between gap-4"
      >
        <div>
          <p className="text-sm font-semibold text-rose-300">Không thể tải thống kê chi tiết</p>
          <p className="text-[13px] text-zinc-400 mt-0.5">
            Đã xảy ra lỗi khi lấy dữ liệu phân tích từ máy chủ.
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
    );
  }

  const revenueGrowth = calcGrowth(Number(a.selectedPeriod.revenue), Number(a.previousPeriod.revenue));
  const downloadsGrowth = calcGrowth(a.selectedPeriod.downloads, a.previousPeriod.downloads);
  const demoPlaysGrowth = calcGrowth(a.selectedPeriod.demoPlays, a.previousPeriod.demoPlays);

  return (
    <div className="space-y-7">
      {/* Header + Unified Date Filter */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Thống kê chi tiết
          </h1>
          <p className="text-sm text-zinc-300 mt-1">
            Kỳ đang xem: <span className="font-medium text-white">{periodLabel}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-xl bg-zinc-950 p-1 border border-white/[0.08] text-xs">
            {[
              { id: "today", label: "Hôm nay" },
              { id: "week", label: "7 ngày" },
              { id: "month", label: "Tháng này" },
              { id: "year", label: "Năm nay" },
              { id: "custom", label: "Tự chọn" },
            ].map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setRange(r.id);
                  if (r.id !== "custom") setFilterDates({ startDate: "", endDate: "" });
                }}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer font-medium ${
                  range === r.id
                    ? "bg-[#6D4AE0] text-white"
                    : "text-[#A09CB8] hover:text-[#ECEAF5]"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          {range === "custom" && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-lg border border-white/10 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 outline-none focus:border-emerald-500"
              />
              <span className="text-zinc-400 text-xs">—</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-lg border border-white/10 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 outline-none focus:border-emerald-500"
              />
              <Button
                size="sm"
                onClick={() => {
                  if (customStart && customEnd) {
                    setFilterDates({ startDate: customStart, endDate: customEnd });
                  } else {
                    useToastStore.getState().error("Vui lòng chọn đầy đủ ngày bắt đầu và kết thúc.");
                  }
                }}
                className="bg-[#6D4AE0] hover:bg-[#7D5CEB] text-white font-semibold text-xs px-3.5 py-1.5 h-auto rounded-lg border-0"
              >
                Áp dụng
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* 3 Focused Sub-tabs */}
      <div className="flex items-center gap-2 border-b border-white/[0.06] pb-3">
        {[
          { id: "business" as const, label: "Kinh doanh", icon: BarChart3 },
          { id: "games" as const, label: "Hiệu suất game", icon: Gamepad2 },
          { id: "users" as const, label: "Người dùng", icon: Users },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                active
                  ? "bg-[#6D4AE0]/15 text-[#B7A4FF] border border-[#6D4AE0]/35"
                  : "text-[#A09CB8] hover:text-[#ECEAF5] hover:bg-[#6D4AE0]/10 border border-transparent"
              }`}
            >
              <Icon className={`size-3.5 ${active ? "text-[#B7A4FF]" : ""}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: BUSINESS (KPI + VISUAL BAR CHART + OPTIONAL DETAIL TABLE) */}
      {subTab === "business" && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Revenue */}
            <Card className="p-5 bg-zinc-900/40 border-white/[0.07] rounded-2xl flex flex-col justify-between min-h-[140px]">
              <div className="flex justify-between items-start">
                <span className="text-zinc-300 text-xs font-semibold">Doanh thu</span>
                <span className="px-2 py-0.5 bg-white/[0.06] text-zinc-300 rounded text-[11px] font-mono">VND</span>
              </div>
              <div className="space-y-1.5 mt-2">
                <span className={`text-2xl font-bold font-mono tabular-nums block ${Number(a.selectedPeriod.revenue) > 0 ? "text-emerald-400" : "text-white"}`}>
                  {formatPrice(a.selectedPeriod.revenue)}
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className={`px-2 py-0.5 rounded font-semibold ${growthBadgeClass(Number(a.selectedPeriod.revenue), Number(a.previousPeriod.revenue))}`}>
                    {revenueGrowth}
                  </span>
                  <span className="text-zinc-400">so với kỳ trước</span>
                </div>
              </div>
            </Card>

            {/* Paid Purchases (Net / Gross) */}
            <Card className="p-5 bg-zinc-900/40 border-white/[0.07] rounded-2xl flex flex-col justify-between min-h-[140px]">
              <div className="flex justify-between items-start">
                <div className="flex items-center gap-1.5">
                  <span className="text-zinc-300 text-xs font-semibold">Mua trả phí (Net)</span>
                  <span
                    className="group/tip relative inline-flex text-zinc-400 hover:text-white cursor-help"
                    tabIndex={0}
                  >
                    <Info className="size-3.5" />
                    <span className="pointer-events-none opacity-0 group-hover/tip:opacity-100 transition-opacity absolute left-0 top-5 z-30 w-60 rounded-lg border border-white/[0.12] bg-[#121622] p-2.5 text-[11px] font-normal text-zinc-200 shadow-xl leading-relaxed">
                      Gross: tổng đơn đã tạo. Net: đơn thành công sau khi trừ đơn hủy và hoàn tiền.
                    </span>
                  </span>
                </div>
                <ShoppingBag className="size-4 text-zinc-400" />
              </div>
              <div className="space-y-1.5 mt-2">
                <span className="text-2xl font-bold font-mono tabular-nums text-white block">
                  {(a.selectedPeriod.netPurchases ?? 0).toLocaleString()}
                </span>
                <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                  <span>
                    Tổng tạo (Gross): <strong className="text-zinc-200 font-mono">{a.selectedPeriod.grossPurchases ?? 0}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Miễn phí: <strong className="text-zinc-200 font-mono">{a.selectedPeriod.freeClaims ?? 0}</strong>
                  </span>
                </div>
              </div>
            </Card>

            {/* Downloads */}
            <Card className="p-5 bg-zinc-900/40 border-white/[0.07] rounded-2xl flex flex-col justify-between min-h-[140px]">
              <div className="flex justify-between items-start">
                <span className="text-zinc-300 text-xs font-semibold">Lượt tải game</span>
                <Download className="size-4 text-zinc-400" />
              </div>
              <div className="space-y-1.5 mt-2">
                <span className="text-2xl font-bold font-mono tabular-nums text-white block">
                  {a.selectedPeriod.downloads.toLocaleString()}
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className={`px-2 py-0.5 rounded font-semibold ${growthBadgeClass(a.selectedPeriod.downloads, a.previousPeriod.downloads)}`}>
                    {downloadsGrowth}
                  </span>
                  <span className="text-zinc-400">so với kỳ trước</span>
                </div>
              </div>
            </Card>

            {/* Demo Plays */}
            <Card className="p-5 bg-zinc-900/40 border-white/[0.07] rounded-2xl flex flex-col justify-between min-h-[140px]">
              <div className="flex justify-between items-start">
                <span className="text-zinc-300 text-xs font-semibold">Lượt chơi thử demo</span>
                <Gamepad2 className="size-4 text-zinc-400" />
              </div>
              <div className="space-y-1.5 mt-2">
                <span className="text-2xl font-bold font-mono tabular-nums text-white block">
                  {a.selectedPeriod.demoPlays.toLocaleString()}
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className={`px-2 py-0.5 rounded font-semibold ${growthBadgeClass(a.selectedPeriod.demoPlays, a.previousPeriod.demoPlays)}`}>
                    {demoPlaysGrowth}
                  </span>
                  <span className="text-zinc-400">so với kỳ trước</span>
                </div>
              </div>
            </Card>
          </div>

          {/* Visual Bar Chart + Expandable Detail Table */}
          <Card className="p-6 bg-zinc-900/40 border-white/[0.07] rounded-2xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  Xu hướng doanh thu &amp; lượt mua ({periodLabel})
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Biểu đồ theo {range === "year" ? "từng tháng" : "từng ngày"} trong kỳ đang chọn
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTrendTable((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-zinc-200 transition cursor-pointer"
              >
                <span>{showTrendTable ? "Ẩn bảng chi tiết" : "Xem bảng chi tiết"}</span>
                {showTrendTable ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
            </div>

            {trendData.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-400">
                Chưa có dữ liệu xu hướng trong khoảng thời gian này.
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-end gap-2 h-44 pt-6 pb-2 px-2 rounded-xl bg-zinc-950/60 border border-white/[0.06] overflow-x-auto">
                  {trendData.slice(0, 16).map((pt, i) => {
                    const rev = Number(pt.amount || pt.revenue || 0);
                    const pct = Math.max(rev > 0 ? Math.round((rev / maxRevenue) * 100) : 0, rev > 0 ? 6 : 2);
                    const label = formatAnalyticsTime(pt.time);
                    return (
                      <div
                        key={i}
                        className="flex-1 min-w-[36px] flex flex-col items-center justify-end h-full gap-1.5 group"
                        title={`${label}: ${formatPrice(rev)} · ${pt.purchases ?? 0} lượt mua`}
                      >
                        <span className="text-[10px] font-mono tabular-nums text-zinc-300 opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                          {rev > 0 ? formatPrice(rev) : "0 ₫"}
                        </span>
                        <div className="w-full max-w-[28px] h-28 flex items-end justify-center">
                          <div
                            className={`w-full rounded-t transition-all ${
                              rev > 0 ? "bg-emerald-500/80 group-hover:bg-emerald-400" : "bg-white/[0.08]"
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-mono text-zinc-400 truncate max-w-full">
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {showTrendTable && trendData.length > 0 && (
              <div className="overflow-x-auto pt-2 border-t border-white/[0.06]">
                <table className="w-full text-left text-xs text-zinc-300">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-zinc-300 font-semibold">
                      <th className="py-2.5 px-2">Thời gian</th>
                      <th className="py-2.5 px-2 text-right">Doanh thu</th>
                      <th className="py-2.5 px-2 text-right">Lượt mua</th>
                      <th className="py-2.5 px-2 text-right">Lượt tải</th>
                      <th className="py-2.5 px-2 text-right">Chơi thử</th>
                      <th className="py-2.5 px-2 text-right">Đăng ký mới</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {trendData.slice(0, 15).map((pt, i) => {
                      const rev = Number(pt.amount || pt.revenue || 0);
                      return (
                        <tr key={i} className="hover:bg-white/[0.02] transition">
                          <td className="py-2.5 px-2 align-middle text-zinc-200">{formatAnalyticsTime(pt.time)}</td>
                          <td className={`py-2.5 px-2 align-middle text-right ${rev > 0 ? "text-emerald-400 font-semibold" : "text-zinc-400"}`}>
                            {formatPrice(rev)}
                          </td>
                          <td className="py-2.5 px-2 align-middle text-right text-zinc-200">{pt.purchases ?? 0}</td>
                          <td className="py-2.5 px-2 align-middle text-right text-zinc-200">{pt.downloads ?? 0}</td>
                          <td className="py-2.5 px-2 align-middle text-right text-zinc-200">{pt.demoPlays ?? 0}</td>
                          <td className="py-2.5 px-2 align-middle text-right text-zinc-200">{pt.registrations ?? 0}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: GAMES PERFORMANCE & CONVERSION */}
      {subTab === "games" && (
        <div className="space-y-6">
          {/* Top Lists (only games with activity > 0) */}
          <div className="grid gap-6 md:grid-cols-2">
            <Card className="p-5 bg-zinc-900/40 border-white/[0.07] rounded-2xl">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold text-white">Tải nhiều nhất</h3>
                <span className="text-[11px] text-zinc-400">{periodLabel}</span>
              </div>
              {filteredDownloads.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-400">
                  Chưa có lượt tải nào trong kỳ này.
                </p>
              ) : (
                <table className="w-full text-left text-xs text-zinc-300">
                  <thead>
                    <tr className="border-b border-white/[0.07] text-zinc-400 font-semibold">
                      <th className="py-2">Trò chơi</th>
                      <th className="py-2 text-right">Lượt tải</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredDownloads.slice(0, 6).map((g, index) => (
                      <tr key={g.gameId || index}>
                        <td className="py-2.5 font-medium text-zinc-100">
                          <span className="inline-block w-5 text-zinc-400 font-mono">{index + 1}.</span>
                          {g.title}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-white font-semibold">
                          {g.downloadCount.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>

            <Card className="p-5 bg-zinc-900/40 border-white/[0.07] rounded-2xl">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold text-white">Chơi thử nhiều nhất</h3>
                <span className="text-[11px] text-zinc-400">{periodLabel}</span>
              </div>
              {filteredDemos.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-400">
                  Chưa có lượt chơi thử nào trong kỳ này.
                </p>
              ) : (
                <table className="w-full text-left text-xs text-zinc-300">
                  <thead>
                    <tr className="border-b border-white/[0.07] text-zinc-400 font-semibold">
                      <th className="py-2">Trò chơi</th>
                      <th className="py-2 text-right">Lượt chơi</th>
                      <th className="py-2 text-right">Thời gian chơi TB</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredDemos.slice(0, 6).map((g, index) => {
                      const mins = Math.floor(g.averagePlayTimeSeconds / 60);
                      const secs = g.averagePlayTimeSeconds % 60;
                      const timeStr = mins > 0 ? `${mins} phút ${secs} giây` : `${secs} giây`;
                      return (
                        <tr key={g.gameId || index}>
                          <td className="py-2.5 font-medium text-zinc-100">
                            <span className="inline-block w-5 text-zinc-400 font-mono">{index + 1}.</span>
                            {g.title}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-white font-semibold">
                            {g.demoPlayCount.toLocaleString()}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-zinc-300">
                            {timeStr}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Card>
          </div>

          {/* Conversion Rate Funnels */}
          <Card className="p-6 bg-zinc-900/40 border-white/[0.07] rounded-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h3 className="text-base font-bold text-white">Tỷ lệ chuyển đổi ({periodLabel})</h3>
              <span className="text-[11px] text-zinc-400">Hiển thị &quot;—&quot; khi chưa có lượt chơi thử hoặc yêu thích</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-zinc-300">
                <thead>
                  <tr className="border-b border-white/[0.07] text-zinc-300 font-semibold">
                    <th className="py-2.5 px-2">Trò chơi</th>
                    <th className="py-2.5 px-2 text-center">Chơi thử → Mua</th>
                    <th className="py-2.5 px-2 text-center">Yêu thích → Mua</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {(a.gameConversions ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-6 text-center text-zinc-400">
                        Chưa có dữ liệu chuyển đổi trong kỳ này.
                      </td>
                    </tr>
                  ) : (
                    (a.gameConversions ?? []).slice(0, 10).map((g, index) => {
                      const stat = gameStatsMap.get(g.gameId) || gameStatsMap.get(g.title);
                      const demoDenom = stat?.demoPlays ?? 0;
                      const wishDenom = stat?.wishlistCount ?? 0;
                      const netPaid = stat?.netPurchases ?? 0;

                      return (
                        <tr key={g.gameId || index} className="hover:bg-white/[0.02] transition">
                          <td className="py-3 px-2 font-semibold text-zinc-100">{g.title}</td>
                          <td className="py-3 px-2 text-center font-mono tabular-nums">
                            {demoDenom === 0 ? (
                              <span className="text-zinc-500">—</span>
                            ) : (
                              <div className="inline-flex flex-col items-center gap-1">
                                <span className={g.playToPurchaseRate > 0 ? "text-emerald-400 font-semibold" : "text-zinc-300"}>
                                  {g.playToPurchaseRate}% <span className="text-zinc-400 font-normal">({netPaid}/{demoDenom})</span>
                                </span>
                                <div className="w-24 h-1.5 bg-white/[0.08] rounded-full overflow-hidden">
                                  <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(g.playToPurchaseRate, 100)}%` }} />
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-2 text-center font-mono tabular-nums">
                            {wishDenom === 0 ? (
                              <span className="text-zinc-500">—</span>
                            ) : (
                              <div className="inline-flex flex-col items-center gap-1">
                                <span className={g.wishlistToPurchaseRate > 0 ? "text-emerald-400 font-semibold" : "text-zinc-300"}>
                                  {g.wishlistToPurchaseRate}% <span className="text-zinc-400 font-normal">({netPaid}/{wishDenom})</span>
                                </span>
                                <div className="w-24 h-1.5 bg-white/[0.08] rounded-full overflow-hidden">
                                  <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(g.wishlistToPurchaseRate, 100)}%` }} />
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Detailed Games Performance Table */}
          <Card className="p-6 bg-zinc-900/40 border-white/[0.07] rounded-2xl">
            <div className="mb-5 flex flex-wrap justify-between items-center gap-4">
              <div>
                <h3 className="text-base font-bold text-white">Hiệu suất chi tiết từng trò chơi ({periodLabel})</h3>
              </div>
              <button
                type="button"
                onClick={() => setHideZeroGames((v) => !v)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                  hideZeroGames
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-white/[0.1] bg-white/[0.04] text-zinc-300"
                }`}
              >
                {hideZeroGames ? "Đang ẩn game chưa có hoạt động" : "Hiện tất cả game"}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-zinc-300">
                <thead>
                  <tr className="border-b border-white/[0.08] text-zinc-300 font-semibold">
                    <th className="py-3 px-2 sticky left-0 bg-[#0D111A] z-10 min-w-[170px]">
                      <button type="button" onClick={() => toggleGameSort("title")} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                        <span>Tên trò chơi</span>
                        <ArrowUpDown className="size-3 text-zinc-400" />
                      </button>
                    </th>
                    <th className="py-3 px-2 text-right">
                      <button type="button" onClick={() => toggleGameSort("price")} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                        <span>Giá gốc</span>
                        <ArrowUpDown className="size-3 text-zinc-400" />
                      </button>
                    </th>
                    <th className="py-3 px-2 text-center">Trạng thái</th>
                    <th className="py-3 px-2 text-right" title="Net: đơn thành công sau hủy/hoàn; Gross: tổng đơn tạo">
                      <button type="button" onClick={() => toggleGameSort("netPurchases")} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                        <span>Mua (Net/Gross)</span>
                        <ArrowUpDown className="size-3 text-zinc-400" />
                      </button>
                    </th>
                    <th className="py-3 px-2 text-right">Miễn phí</th>
                    <th className="py-3 px-2 text-right">Sở hữu</th>
                    <th className="py-3 px-2 text-right">
                      <button type="button" onClick={() => toggleGameSort("downloads")} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                        <span>Lượt tải</span>
                        <ArrowUpDown className="size-3 text-zinc-400" />
                      </button>
                    </th>
                    <th className="py-3 px-2 text-right">
                      <button type="button" onClick={() => toggleGameSort("demoPlays")} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                        <span>Chơi thử</span>
                        <ArrowUpDown className="size-3 text-zinc-400" />
                      </button>
                    </th>
                    <th className="py-3 px-2 text-right">
                      <button type="button" onClick={() => toggleGameSort("wishlistCount")} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                        <span>Yêu thích</span>
                        <ArrowUpDown className="size-3 text-zinc-400" />
                      </button>
                    </th>
                    <th className="py-3 px-2 text-right">
                      <button type="button" onClick={() => toggleGameSort("totalRevenue")} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">
                        <span>Doanh thu</span>
                        <ArrowUpDown className="size-3 text-zinc-400" />
                      </button>
                    </th>
                    <th className="py-3 px-2 text-center">Chơi thử → Mua</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {sortedGameStats.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-8 text-center text-zinc-400">
                        Không có trò chơi nào phát sinh hoạt động trong kỳ này.
                      </td>
                    </tr>
                  ) : (
                    sortedGameStats.map((g, index) => {
                      const statusLabel =
                        g.status === "Published"
                          ? "Đã phát hành"
                          : g.status === "Draft"
                            ? "Bản nháp"
                            : "Lưu trữ";
                      const statusCls =
                        g.status === "Published"
                          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                          : g.status === "Draft"
                            ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                            : "bg-white/[0.05] text-zinc-300 border-white/[0.1]";

                      return (
                        <tr key={g.id || index} className="hover:bg-white/[0.02] transition">
                          <td className="py-3 px-2 font-semibold text-zinc-100 sticky left-0 bg-[#0D111A] z-10">
                            {g.title}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200 align-middle">
                            {g.price === 0 ? "Miễn phí" : formatPrice(g.price)}
                          </td>
                          <td className="py-3 px-2 text-center align-middle">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap ${statusCls}`}>
                              {statusLabel}
                            </span>
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200 align-middle">
                            {g.netPurchases ?? 0} / {g.grossPurchases ?? 0}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200 align-middle">
                            {g.freeClaims ?? 0}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200 align-middle">
                            {g.ownershipCount ?? 0}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200 align-middle">
                            {g.downloads.toLocaleString()}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200 align-middle">
                            {g.demoPlays.toLocaleString()}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200 align-middle">
                            {g.wishlistCount.toLocaleString()}
                          </td>
                          <td className={`py-3 px-2 text-right font-mono tabular-nums align-middle ${g.totalRevenue > 0 ? "text-emerald-400 font-semibold" : "text-zinc-400"}`}>
                            {formatPrice(g.totalRevenue)}
                          </td>
                          <td className="py-3 px-2 text-center font-mono tabular-nums align-middle">
                            {(g.demoPlays ?? 0) === 0 ? (
                              <span className="text-zinc-500">—</span>
                            ) : (
                              <span className={g.demoToPurchaseRate > 0 ? "text-emerald-400 font-semibold" : "text-zinc-300"}>
                                {g.demoToPurchaseRate}% ({g.netPurchases ?? 0}/{g.demoPlays})
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: USER SEGMENTS */}
      {subTab === "users" && (
        <Card className="p-6 bg-zinc-900/40 border-white/[0.07] rounded-2xl space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-white">Phân khúc người dùng ({periodLabel})</h3>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-300 mt-2">
                <span><strong className="text-amber-300">VIP:</strong> Chi tiêu cao / nhiều đơn</span>
                <span><strong className="text-emerald-400">Đang mua:</strong> Đã mua ít nhất 1 game</span>
                <span><strong className="text-zinc-200">Chơi thử:</strong> Đã chơi demo, chưa mua</span>
                <span><strong className="text-zinc-400">Mới:</strong> Mới đăng ký, chưa phát sinh giao dịch</span>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-zinc-300">
              <thead>
                <tr className="border-b border-white/[0.08] text-zinc-300 font-semibold">
                  <th className="py-3 px-2">Họ và tên</th>
                  <th className="py-3 px-2">Email</th>
                  <th className="py-3 px-2">Ngày đăng ký</th>
                  <th className="py-3 px-2 text-center">Phân khúc</th>
                  <th className="py-3 px-2 text-right">Game đã mua</th>
                  <th className="py-3 px-2 text-right">Chơi thử demo</th>
                  <th className="py-3 px-2 text-right">Tổng chi tiêu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {a.userStats.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-zinc-400">
                      Chưa có dữ liệu người dùng.
                    </td>
                  </tr>
                ) : (
                  a.userStats.map((u, index) => {
                    const isVip = u.customerSegment === "VIP";
                    const isBuyer = u.customerSegment.includes("Active") || u.customerSegment.includes("Mua Hàng") || u.customerSegment.includes("Đang mua");
                    const isTrial = u.customerSegment.includes("Trial") || u.customerSegment.includes("Chơi Thử") || u.customerSegment.includes("Chơi thử");

                    const segmentColors = isVip
                      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      : isBuyer
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                        : isTrial
                          ? "bg-white/[0.08] text-zinc-200 border-white/[0.15]"
                          : "bg-white/[0.04] text-zinc-400 border-white/[0.08]";

                    const segmentLabel = isVip
                      ? "VIP"
                      : isBuyer
                        ? "Đang mua"
                        : isTrial
                          ? "Chơi thử"
                          : "Mới";

                    return (
                      <tr key={u.id || index} className="hover:bg-white/[0.02] transition">
                        <td className="py-3 px-2 font-semibold text-zinc-100">{u.fullName}</td>
                        <td className="py-3 px-2 font-mono text-zinc-300 select-all">{u.email}</td>
                        <td className="py-3 px-2 font-mono text-zinc-300">{formatDate(u.createdAt)}</td>
                        <td className="py-3 px-2 text-center">
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${segmentColors}`}>
                            {segmentLabel}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200">{u.gamesPurchased}</td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200">{u.demoPlays}</td>
                        <td className={`py-3 px-2 text-right font-mono tabular-nums ${u.totalSpent > 0 ? "text-emerald-400 font-semibold" : "text-zinc-400"}`}>
                          {formatPrice(u.totalSpent)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
