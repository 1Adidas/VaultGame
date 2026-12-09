"use client";

import { useState, useMemo, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, type ApiResponse } from "@/lib/api/client";
import { useToastStore } from "@/lib/toast/store";
import { formatPrice, formatDate } from "@/lib/utils";
import { Button, Card } from "@/components/ui/button";
import {
  ShoppingBag,
  Download,
  Gamepad2,
  Info,
  ArrowUpDown,
  Users,
  UserPlus,
  ArrowUpRight,
} from "lucide-react";

type AnalyticsSubTab = "games" | "users";
type GameSortKey = "title" | "price" | "netPurchases" | "downloads" | "demoPlays" | "wishlistCount";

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
  rawDemoPlays?: number;
  demoUsers?: number;
  demoConvertedUsers?: number;
  wishlistUsers?: number;
  wishlistConvertedUsers?: number;
  wishlistToPurchaseRate?: number;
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

function getVnTodayIso(): string {
  const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return vnNow.toISOString().slice(0, 10);
}

function getAnalyticsDateRange(range: string, startDate?: string, endDate?: string): { from?: string; to?: string } {
  const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const today = vnNow.toISOString().slice(0, 10);
  const y = vnNow.getUTCFullYear();
  const m = vnNow.getUTCMonth();
  if (range === "today") return { from: today, to: today };
  if (range === "week") {
    const start = new Date(Date.UTC(y, m, vnNow.getUTCDate() - 6));
    return { from: start.toISOString().slice(0, 10), to: today };
  }
  if (range === "month") {
    const start = new Date(Date.UTC(y, m, 1));
    return { from: start.toISOString().slice(0, 10), to: today };
  }
  if (range === "year") {
    const start = new Date(Date.UTC(y, 0, 1));
    return { from: start.toISOString().slice(0, 10), to: today };
  }
  if (range === "custom" && startDate && endDate) {
    return { from: startDate, to: endDate };
  }
  return {};
}

export default function AnalyticsTab() {
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();

  const urlSub = searchParams.get("sub");
  const urlRange = searchParams.get("range");
  const urlStart = searchParams.get("startDate") ?? "";
  const urlEnd = searchParams.get("endDate") ?? "";

  const [subTab, setSubTab] = useState<AnalyticsSubTab>(urlSub === "users" ? "users" : "games");

  // Single unified date filter for the entire page
  const [range, setRange] = useState(
    urlRange && ["today", "week", "month", "year", "custom"].includes(urlRange) ? urlRange : "month"
  );
  const [customStart, setCustomStart] = useState(urlStart);
  const [customEnd, setCustomEnd] = useState(urlEnd);
  const [filterDates, setFilterDates] = useState({ startDate: urlStart, endDate: urlEnd });

  useEffect(() => {
    const s = searchParams.get("sub");
    if (s === "users" || s === "games") setSubTab(s);
    const r = searchParams.get("range");
    if (r && ["today", "week", "month", "year", "custom"].includes(r)) setRange(r);
    const sd = searchParams.get("startDate") ?? "";
    const ed = searchParams.get("endDate") ?? "";
    if (sd || ed) {
      setCustomStart(sd);
      setCustomEnd(ed);
      setFilterDates({ startDate: sd, endDate: ed });
    }
  }, [searchParams]);

  const syncUrl = (nextSub: AnalyticsSubTab, nextRange: string, sd?: string, ed?: string) => {
    const qs = new URLSearchParams();
    qs.set("tab", "analytics");
    qs.set("sub", nextSub);
    qs.set("range", nextRange);
    if (nextRange === "custom" && sd && ed) {
      qs.set("startDate", sd);
      qs.set("endDate", ed);
    }
    router.replace(`/${locale}/admin?${qs.toString()}`, { scroll: false });
  };

  // Interactive UI controls
  const [hideZeroGames, setHideZeroGames] = useState(true);
  const [gameSortKey, setGameSortKey] = useState<GameSortKey>("netPurchases");
  const [gameSortDir, setGameSortDir] = useState<"asc" | "desc">("desc");

  const { data: analytics, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-analytics-details", range, filterDates],
    queryFn: async () => {
      const params: Record<string, string> = { range };
      if (range === "custom" && filterDates.startDate && filterDates.endDate) {
        params.startDate = filterDates.startDate;
        params.endDate = filterDates.endDate;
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

  const activeOrderDates = useMemo(
    () => getAnalyticsDateRange(range, filterDates.startDate, filterDates.endDate),
    [range, filterDates]
  );

  const revenuePreset =
    range === "today" ? "today" : range === "week" ? "7d" : range === "month" ? "month" : range === "year" ? "all" : "custom";

  const filteredDownloads = (a.topDownloadedGames ?? []).filter((g) => (g.downloadCount ?? 0) > 0);
  const filteredDemos = (a.topDemoPlayedGames ?? []).filter((g) => (g.demoPlayCount ?? 0) > 0);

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

  const downloadsGrowth = calcGrowth(a.selectedPeriod.downloads, a.previousPeriod.downloads);
  const demoPlaysGrowth = calcGrowth(a.selectedPeriod.demoPlays, a.previousPeriod.demoPlays);
  const registrationsGrowth = calcGrowth(a.selectedPeriod.registrations, a.previousPeriod.registrations);

  const netOrdersHref = (() => {
    const qs = new URLSearchParams({ tab: "orders", filter: "net_paid" });
    if (activeOrderDates.from) qs.set("from", activeOrderDates.from);
    if (activeOrderDates.to) qs.set("to", activeOrderDates.to);
    return `/${locale}/admin?${qs.toString()}`;
  })();

  const revenueLinkHref = (() => {
    const qs = new URLSearchParams({ tab: "revenue", preset: revenuePreset });
    if (revenuePreset === "custom" && filterDates.startDate && filterDates.endDate) {
      qs.set("from", filterDates.startDate);
      qs.set("to", filterDates.endDate);
    }
    return `/${locale}/admin?${qs.toString()}`;
  })();

  return (
    <div className="space-y-7">
      {/* Header + Unified Date Filter */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Thống kê chi tiết
          </h1>
          <p className="text-sm text-zinc-300 mt-1">
            Kỳ đang xem: <span className="font-medium text-white">{periodLabel}</span> (UTC+7)
            {" · "}
            <Link href={revenueLinkHref} className="text-[#B7A4FF] hover:text-white inline-flex items-center gap-0.5 transition">
              <span>Mở báo cáo Doanh thu</span>
              <ArrowUpRight className="size-3.5" />
            </Link>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-xl bg-zinc-950 p-1 border border-white/[0.08] text-xs">
            {[
              { id: "today", label: "Hôm nay" },
              { id: "week", label: "7 ngày gần nhất" },
              { id: "month", label: "Tháng này" },
              { id: "year", label: "Năm nay" },
              { id: "custom", label: "Tự chọn" },
            ].map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setRange(r.id);
                  if (r.id !== "custom") {
                    setFilterDates({ startDate: "", endDate: "" });
                    syncUrl(subTab, r.id);
                  } else {
                    syncUrl(subTab, r.id, customStart, customEnd);
                  }
                }}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer font-medium ${range === r.id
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
                className="rounded-lg border border-white/10 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 outline-none focus:border-[#6D4AE0]"
              />
              <span className="text-zinc-400 text-xs">—</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-lg border border-white/10 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 outline-none focus:border-[#6D4AE0]"
              />
              <Button
                size="sm"
                onClick={() => {
                  if (customStart && customEnd) {
                    setFilterDates({ startDate: customStart, endDate: customEnd });
                    syncUrl(subTab, "custom", customStart, customEnd);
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

      {/* 2 Focused Sub-tabs */}
      <div className="flex items-center gap-2 border-b border-white/[0.06] pb-3">
        {[
          { id: "games" as const, label: "Hiệu suất & Phễu game", icon: Gamepad2 },
          { id: "users" as const, label: "Phân khúc người dùng", icon: Users },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSubTab(tab.id);
                syncUrl(tab.id, range, filterDates.startDate, filterDates.endDate);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${active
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

      {/* TAB 1: GAMES PERFORMANCE & CONVERSION */}
      {subTab === "games" && (
        <div className="space-y-6">
          {/* 4 Behavioral KPIs */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Paid Purchases (Net / Gross) */}
            <Card
              onClick={() => router.push(netOrdersHref)}
              className="p-5 bg-zinc-900/40 border-white/[0.07] hover:border-white/[0.16] rounded-2xl flex flex-col justify-between min-h-[136px] cursor-pointer transition"
            >
              <div className="flex justify-between items-start">
                <div className="flex items-center gap-1.5">
                  <span className="text-zinc-300 text-xs font-semibold">Mua trả phí (Net)</span>
                  <span
                    className="group/tip relative inline-flex text-zinc-400 hover:text-white cursor-help"
                    tabIndex={0}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Info className="size-3.5" />
                    <span className="pointer-events-none opacity-0 group-hover/tip:opacity-100 transition-opacity absolute left-0 top-5 z-30 w-60 rounded-lg border border-white/[0.12] bg-[#121622] p-2.5 text-[11px] font-normal text-zinc-200 shadow-xl leading-relaxed">
                      Gross: tổng lượt mua đã tạo. Net: lượt mua hợp lệ sau khi trừ đơn hủy và hoàn tiền.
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
                    Gross: <strong className="text-zinc-200 font-mono">{a.selectedPeriod.grossPurchases ?? 0}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Miễn phí: <strong className="text-zinc-200 font-mono">{a.selectedPeriod.freeClaims ?? 0}</strong>
                  </span>
                </div>
              </div>
            </Card>

            {/* Downloads */}
            <Card className="p-5 bg-zinc-900/40 border-white/[0.07] rounded-2xl flex flex-col justify-between min-h-[136px]">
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

            {/* Qualified Demo Plays (>=10s) */}
            <Card className="p-5 bg-zinc-900/40 border-white/[0.07] rounded-2xl flex flex-col justify-between min-h-[136px]">
              <div className="flex justify-between items-start">
                <span className="text-zinc-300 text-xs font-semibold">Chơi thử hợp lệ (≥10s)</span>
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
                  <span className="text-zinc-400">đã lọc phiên &lt;10s</span>
                </div>
              </div>
            </Card>

            {/* Registrations */}
            <Card
              onClick={() => {
                setSubTab("users");
                syncUrl("users", range, filterDates.startDate, filterDates.endDate);
              }}
              className="p-5 bg-zinc-900/40 border-white/[0.07] hover:border-white/[0.16] rounded-2xl flex flex-col justify-between min-h-[136px] cursor-pointer transition"
            >
              <div className="flex justify-between items-start">
                <span className="text-zinc-300 text-xs font-semibold">Đăng ký mới</span>
                <UserPlus className="size-4 text-zinc-400" />
              </div>
              <div className="space-y-1.5 mt-2">
                <span className="text-2xl font-bold font-mono tabular-nums text-white block">
                  {a.selectedPeriod.registrations.toLocaleString()}
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className={`px-2 py-0.5 rounded font-semibold ${growthBadgeClass(a.selectedPeriod.registrations, a.previousPeriod.registrations)}`}>
                    {registrationsGrowth}
                  </span>
                  <span className="text-zinc-400">Xem phân khúc →</span>
                </div>
              </div>
            </Card>
          </div>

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
                      <tr key={g.gameId || index} className="hover:bg-white/[0.02] transition">
                        <td className="py-2.5 font-medium text-zinc-100">
                          <span className="inline-block w-5 text-zinc-400 font-mono">{index + 1}.</span>
                          <Link
                            href={`/${locale}/admin?tab=games&gameId=${g.gameId}&q=${encodeURIComponent(g.title)}`}
                            className="hover:text-[#B7A4FF] hover:underline underline-offset-2 transition"
                          >
                            {g.title}
                          </Link>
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
                <h3 className="text-base font-bold text-white">Chơi thử nhiều nhất (≥10s)</h3>
                <span className="text-[11px] text-zinc-400">{periodLabel}</span>
              </div>
              {filteredDemos.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-400">
                  Chưa có lượt chơi thử hợp lệ nào trong kỳ này.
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
                        <tr key={g.gameId || index} className="hover:bg-white/[0.02] transition">
                          <td className="py-2.5 font-medium text-zinc-100">
                            <span className="inline-block w-5 text-zinc-400 font-mono">{index + 1}.</span>
                            <Link
                              href={`/${locale}/admin?tab=games&gameId=${g.gameId}&q=${encodeURIComponent(g.title)}`}
                              className="hover:text-[#B7A4FF] hover:underline underline-offset-2 transition"
                            >
                              {g.title}
                            </Link>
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

          {/* Unified Games Performance & Conversion Table */}
          <Card className="p-6 bg-zinc-900/40 border-white/[0.07] rounded-2xl">
            <div className="mb-5 flex flex-wrap justify-between items-center gap-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  Hiệu suất &amp; chuyển đổi từng trò chơi ({periodLabel})
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Tỷ lệ chuyển đổi tính trên số người dùng duy nhất đã đăng nhập (Single-Unit Rule).
                </p>
                <p className="text-[11px] text-zinc-400 mt-1">
                  Doanh thu theo game chỉ để đối chiếu hiệu suất. Xem số liệu tài chính tại{" "}
                  <Link href={revenueLinkHref} className="text-[#B7A4FF] hover:text-white underline underline-offset-2">
                    báo cáo Doanh thu
                  </Link>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHideZeroGames((v) => !v)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${hideZeroGames
                  ? "border-[#6D4AE0]/40 bg-[#6D4AE0]/15 text-[#B7A4FF]"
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
                    <th className="py-3 px-2 sticky left-0 bg-[#14131C] z-10 min-w-[170px]">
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
                    <th className="py-3 px-2 text-right" title="Chỉ số tham khảo theo game. Báo cáo Doanh thu là nguồn xem số liệu tài chính chi tiết.">
                      Doanh thu*
                    </th>
                    <th className="py-3 px-2 text-center">Chơi thử → Mua</th>
                    <th className="py-3 px-2 text-center">Yêu thích → Mua</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {sortedGameStats.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-8 text-center text-zinc-400">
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

                      const demoUsers = g.demoUsers ?? 0;
                      const demoConverted = g.demoConvertedUsers ?? 0;
                      const wishlistUsers = g.wishlistUsers ?? 0;
                      const wishlistConverted = g.wishlistConvertedUsers ?? 0;
                      const wishlistRate = g.wishlistToPurchaseRate ?? 0;

                      return (
                        <tr key={g.id || index} className="hover:bg-white/[0.02] transition">
                          <td className="py-3 px-2 font-semibold text-zinc-100 sticky left-0 bg-[#14131C] z-10">
                            <Link
                              href={`/${locale}/admin?tab=games&gameId=${g.id}&q=${encodeURIComponent(g.title)}`}
                              className="hover:text-[#B7A4FF] hover:underline underline-offset-2 transition"
                            >
                              {g.title}
                            </Link>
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
                          <td className="py-3 px-2 text-center font-mono tabular-nums align-middle whitespace-nowrap">
                            {demoUsers === 0 ? (
                              <div className="text-zinc-500">
                                <span>—</span>
                                {g.demoPlays > 0 && (
                                  <span className="block text-[10px] text-zinc-500">
                                    {g.demoPlays} lượt khách
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className={g.demoToPurchaseRate > 0 ? "text-emerald-400 font-semibold" : "text-zinc-300"}>
                                {g.demoToPurchaseRate}% ({demoConverted}/{demoUsers} người)
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-2 text-center font-mono tabular-nums align-middle whitespace-nowrap">
                            {wishlistUsers === 0 ? (
                              <span className="text-zinc-500">—</span>
                            ) : (
                              <span className={wishlistRate > 0 ? "text-emerald-400 font-semibold" : "text-zinc-300"}>
                                {wishlistRate}% ({wishlistConverted}/{wishlistUsers} người)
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

      {/* TAB 2: USER SEGMENTS */}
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

                    const userOrdersQs = new URLSearchParams({
                      tab: "orders",
                      filter: "net_paid",
                      q: u.email,
                    });
                    if (activeOrderDates.from) userOrdersQs.set("from", activeOrderDates.from);
                    if (activeOrderDates.to) userOrdersQs.set("to", activeOrderDates.to);

                    return (
                      <tr key={u.id || index} className="hover:bg-white/[0.02] transition">
                        <td className="py-3 px-2 font-semibold text-zinc-100">
                          <Link
                            href={`/${locale}/admin?tab=users&q=${encodeURIComponent(u.email)}`}
                            className="hover:text-[#B7A4FF] hover:underline underline-offset-2 transition"
                          >
                            {u.fullName}
                          </Link>
                        </td>
                        <td className="py-3 px-2 font-mono text-zinc-300">
                          <Link
                            href={`/${locale}/admin?tab=users&q=${encodeURIComponent(u.email)}`}
                            className="hover:text-[#B7A4FF] hover:underline underline-offset-2 transition"
                          >
                            {u.email}
                          </Link>
                        </td>
                        <td className="py-3 px-2 font-mono text-zinc-300">{formatDate(u.createdAt)}</td>
                        <td className="py-3 px-2 text-center">
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${segmentColors}`}>
                            {segmentLabel}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200">
                          {u.gamesPurchased > 0 ? (
                            <Link
                              href={`/${locale}/admin?${userOrdersQs.toString()}`}
                              className="text-[#B7A4FF] hover:text-white underline underline-offset-2 font-semibold"
                            >
                              {u.gamesPurchased}
                            </Link>
                          ) : (
                            <span>0</span>
                          )}
                        </td>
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
