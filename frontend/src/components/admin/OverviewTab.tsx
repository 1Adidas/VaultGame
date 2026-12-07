"use client";

import { useState } from "react";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useAdminStats } from "@/hooks/useGames";
import { useToastStore } from "@/lib/toast/store";
import { confirmAction } from "@/lib/confirm/store";
import { api, getApiErrorMessage, type ApiResponse } from "@/lib/api/client";
import { formatPrice, formatDateTimeShort } from "@/lib/utils";
import { Card } from "@/components/ui/button";
import { AlertTriangle, ArrowRight, RefreshCw, ShieldAlert } from "lucide-react";

interface TopGameStat {
  id: string;
  title: string;
  downloadCount: number;
  revenue: number;
  purchaseCount?: number;
}

interface RecentDemoPlayItem {
  id: string;
  gameTitle: string;
  userFullName?: string | null;
  userEmail?: string | null;
  playedAt: string;
  playDurationSeconds: number | null;
}

interface AdminStatsData {
  totalRevenue?: number;
  totalPurchases?: number;
  totalFreeClaims?: number;
  totalOrders?: number;
  totalDownloads?: number;
  totalUsers?: number;
  totalGames?: number;
  totalDemoPlays?: number;
  pendingLatePayments?: number;
  pendingRefunds?: number;
  overdueRefundsCount?: number;
  topGames?: TopGameStat[];
  recentDemoPlays?: RecentDemoPlayItem[];
}

export default function OverviewTab() {
  const locale = useLocale();
  const router = useRouter();
  const { data: stats, isLoading, isError, refetch, dataUpdatedAt } = useAdminStats();
  const { data: allGamesMeta } = useQuery({
    queryKey: ["admin-games-total-count"],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<unknown[]>>("/admin/games", {
        params: { page: 1, pageSize: 1 },
      });
      return data.meta;
    },
  });

  const [isMigrating, setIsMigrating] = useState(false);
  const [isSyncingFromDrive, setIsSyncingFromDrive] = useState(false);
  const [lastSyncInfo, setLastSyncInfo] = useState<string | null>(null);
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToastStore();

  const handleMigrateToDrive = async () => {
    const ok = await confirmAction({
      title: "Đưa tệp cục bộ lên Google Drive",
      message: "Hệ thống sẽ tải các tệp mới từ thư mục wwwroot lên Google Drive. Thao tác này không ghi đè dữ liệu trên máy chủ.",
      confirmText: "Bắt đầu đồng bộ",
      cancelText: "Hủy",
    });
    if (!ok) return;

    setIsMigrating(true);
    try {
      const { data } = await api.post("/admin/migrate-uploads-to-drive");
      if (data.success) {
        const m = data.data.migrated;
        const total = (m.images || 0) + (m.videos || 0) + (m.files || 0) + (m.demos || 0) + (m.avatars || 0) + (m.aiAvatars || 0);
        setLastSyncInfo(`wwwroot → Drive lúc ${formatDateTimeShort(new Date().toISOString())}`);
        if (total === 0) {
          toastInfo(
            locale === "vi"
              ? "Không có tệp cục bộ nào cần đồng bộ lên Drive."
              : "No local files needed migration to Drive."
          );
        } else {
          toastSuccess(
            locale === "vi"
              ? `Đồng bộ thành công ${total} tệp lên Drive (Ảnh: ${m.images}, Video: ${m.videos}, Bộ cài: ${m.files}, Demo: ${m.demos}, Avatar: ${m.avatars})`
              : `Sync successful! ${total} files migrated`,
            6000
          );
        }
      }
    } catch (error: unknown) {
      console.error(error);
      const msg = getApiErrorMessage(
        error,
        locale === "vi" ? "Đồng bộ thất bại hoặc xảy ra lỗi kết nối." : "Sync failed or connection error."
      );
      toastError(msg);
    } finally {
      setIsMigrating(false);
    }
  };

  const handleSyncDriveToLocal = async () => {
    const ok = await confirmAction({
      title: "Ghi đè tệp cục bộ từ Google Drive?",
      message: "Thao tác bảo trì này sẽ tải dữ liệu từ Google Drive về máy chủ và có thể ghi đè các tệp cục bộ trùng tên.",
      confirmText: "Xác nhận ghi đè",
      cancelText: "Hủy",
      danger: true,
    });
    if (!ok) return;

    setIsSyncingFromDrive(true);
    try {
      const { data } = await api.post("/admin/sync-drive-to-local");
      if (data.success) {
        const s = data.data.synced;
        setLastSyncInfo(`Drive → wwwroot lúc ${formatDateTimeShort(new Date().toISOString())}`);
        toastSuccess(
          locale === "vi"
            ? `Đồng bộ Drive → Máy chủ thành công (Ảnh: ${s.images}, Video: ${s.videos}, Bộ cài: ${s.files}, Demo: ${s.demos}, Avatar: ${s.avatars})`
            : `Drive → Local sync successful`,
          6000
        );
      }
    } catch (error) {
      console.error(error);
      toastError(locale === "vi" ? "Đồng bộ thất bại hoặc xảy ra lỗi kết nối." : "Sync failed or connection error.");
    } finally {
      setIsSyncingFromDrive(false);
    }
  };

  if (isLoading) return <p className="text-zinc-400 text-sm">Đang tải dữ liệu tổng quan...</p>;

  if (isError || !stats) {
    return (
      <Card
        role="alert"
        className="p-8 bg-zinc-900/40 border-rose-500/20 flex flex-wrap items-center justify-between gap-4"
      >
        <div>
          <p className="text-sm font-semibold text-rose-300">Không thể tải dữ liệu tổng quan</p>
          <p className="text-[13px] text-zinc-400 mt-0.5">
            Đã xảy ra lỗi khi kết nối tới máy chủ.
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

  const s = stats as unknown as AdminStatsData;
  const pendingLate = s.pendingLatePayments ?? 0;
  const pendingRefunds = s.pendingRefunds ?? 0;
  const overdueRefunds = s.overdueRefundsCount ?? 0;
  const publishedGames = s.totalGames ?? 0;
  const totalCatalogGames = allGamesMeta?.total ?? publishedGames;

  const actionSummaryText =
    pendingLate === 0 && pendingRefunds === 0
      ? "Không có việc tồn đọng"
      : [
          pendingRefunds > 0 ? `${pendingRefunds} chờ hoàn tiền` : null,
          pendingLate > 0 ? `${pendingLate} thanh toán trễ` : null,
        ]
          .filter(Boolean)
          .join(" · ");

  const cards = [
    {
      label: "Tổng doanh thu",
      value: formatPrice(s.totalRevenue ?? 0),
      sub: "Toàn thời gian",
      color: (s.totalRevenue ?? 0) > 0 ? "text-emerald-400" : "text-white",
      href: `/${locale}/admin?tab=revenue`,
    },
    {
      label: "Lượt mua trả phí",
      value: (s.totalPurchases ?? 0).toLocaleString(),
      sub: "Toàn thời gian",
      color: "text-white",
      href: `/${locale}/admin?tab=analytics`,
    },
    {
      label: "Lượt nhận miễn phí",
      value: (s.totalFreeClaims ?? 0).toLocaleString(),
      sub: "Toàn thời gian",
      color: "text-white",
      href: `/${locale}/admin?tab=analytics`,
    },
    {
      label: "Đơn hàng hoàn tất",
      value: (s.totalOrders ?? 0).toLocaleString(),
      sub: "Toàn thời gian",
      color: "text-white",
      href: `/${locale}/admin?tab=orders`,
    },
    {
      label: "Lượt tải hợp lệ",
      value: (s.totalDownloads ?? 0).toLocaleString(),
      sub: "Toàn thời gian",
      color: "text-white",
      href: `/${locale}/admin?tab=analytics`,
    },
    {
      label: "Việc cần xử lý",
      value: actionSummaryText,
      sub: overdueRefunds > 0 ? `${overdueRefunds} quá hạn >24h` : "Bấm để mở đơn hàng",
      color: overdueRefunds > 0 ? "text-rose-400" : pendingLate + pendingRefunds > 0 ? "text-amber-400" : "text-emerald-400",
      href: `/${locale}/admin?tab=orders&filter=${pendingRefunds > 0 ? "refund" : pendingLate > 0 ? "late" : "all"}`,
    },
    {
      label: "Người dùng đăng ký",
      value: (s.totalUsers ?? 0).toLocaleString(),
      sub: "Toàn thời gian",
      color: "text-white",
      href: `/${locale}/admin?tab=users`,
    },
    {
      label: "Lượt chơi thử WebGL",
      value: (s.totalDemoPlays ?? 0).toLocaleString(),
      sub: "Toàn thời gian",
      color: "text-white",
      href: `/${locale}/admin?tab=analytics`,
    },
  ];

  const activeTopGames = (s.topGames ?? []).filter(
    (g) => (g.purchaseCount ?? 0) > 0 || (g.revenue ?? 0) > 0 || (g.downloadCount ?? 0) > 0
  );

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Tổng quan bảng điều khiển
          </h1>
          <p className="text-sm text-zinc-300 mt-1">
            {publishedGames} đã phát hành / {totalCatalogGames} tổng trò chơi
            {dataUpdatedAt ? ` · Cập nhật lúc ${formatDateTimeShort(new Date(dataUpdatedAt).toISOString())}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-zinc-200 transition cursor-pointer"
        >
          <RefreshCw className="size-3.5" />
          <span>Làm mới</span>
        </button>
      </div>

      {/* Action-First Banner when refunds or late payments require review */}
      {(pendingRefunds > 0 || pendingLate > 0) && (
        <button
          type="button"
          onClick={() =>
            router.push(
              `/${locale}/admin?tab=orders&filter=${pendingRefunds > 0 ? "refund" : "late"}`
            )
          }
          className={`w-full flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition cursor-pointer ${
            overdueRefunds > 0
              ? "border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/15"
              : "border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/15"
          }`}
        >
          <div className="flex items-center gap-3">
            {overdueRefunds > 0 ? (
              <ShieldAlert className="size-4 text-rose-400 shrink-0" />
            ) : (
              <AlertTriangle className="size-4 text-amber-400 shrink-0" />
            )}
            <div className="text-xs sm:text-sm">
              <span className="font-semibold text-white">Cần xử lý ngay: </span>
              <span className="text-zinc-200">
                {actionSummaryText}
                {overdueRefunds > 0 ? ` (${overdueRefunds} yêu cầu quá hạn 24 giờ)` : ""}
              </span>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-white">
            <span>Mở hàng đợi đơn hàng</span>
            <ArrowRight className="size-3.5" />
          </span>
        </button>
      )}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c, i) => (
          <Card
            key={i}
            onClick={() => router.push(c.href)}
            className="p-5 bg-zinc-900/40 border-white/[0.07] hover:border-white/[0.16] backdrop-blur flex flex-col justify-between min-h-[124px] cursor-pointer transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-300 text-xs font-semibold">{c.label}</span>
              <span className="text-[11px] text-zinc-400">{c.sub}</span>
            </div>
            <span className={`text-xl sm:text-2xl font-bold font-mono tabular-nums ${c.color} mt-2`}>
              {c.value}
            </span>
          </Card>
        ))}
      </div>

      {/* Top Games & Maintenance Operations */}
      <div className="grid gap-6 lg:grid-cols-3 items-start">
        <Card className="lg:col-span-2 p-6 bg-zinc-900/40 border-white/[0.07] backdrop-blur">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-base font-bold text-white">Trò chơi có hoạt động nổi bật</h3>
              <p className="text-xs text-zinc-400 mt-0.5">Xếp theo doanh thu và lượt tải toàn thời gian</p>
            </div>
            <Link
              href={`/${locale}/admin?tab=analytics`}
              className="text-xs font-medium text-[#B7A4FF] hover:text-white transition"
            >
              Xem phân tích →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-zinc-300">
              <thead>
                <tr className="border-b border-white/[0.07] text-zinc-300 text-xs font-semibold">
                  <th className="py-2.5">Tên trò chơi</th>
                  <th className="py-2.5 text-right">Lượt mua</th>
                  <th className="py-2.5 text-right">Doanh thu</th>
                  <th className="py-2.5 text-right">Lượt tải</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {activeTopGames.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-xs text-zinc-400">
                      Chưa có trò chơi nào phát sinh lượt mua hoặc lượt tải.
                    </td>
                  </tr>
                ) : (
                  activeTopGames.map((game) => {
                    const rev = game.revenue ?? 0;
                    return (
                      <tr key={game.id} className="hover:bg-white/[0.02] transition">
                        <td className="py-3 font-medium text-zinc-100">
                          <Link
                            href={`/${locale}/admin?tab=games`}
                            className="hover:underline underline-offset-4"
                          >
                            {game.title}
                          </Link>
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums text-zinc-200">
                          {game.purchaseCount ?? 0}
                        </td>
                        <td className={`py-3 text-right font-mono tabular-nums ${rev > 0 ? "text-emerald-400 font-semibold" : "text-zinc-400"}`}>
                          {formatPrice(rev)}
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums text-zinc-200">
                          {game.downloadCount ?? 0}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Maintenance: Storage Sync */}
        <Card className="p-6 bg-zinc-900/40 border-white/[0.07] backdrop-blur space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-white">Bảo trì lưu trữ media</h3>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                Google Drive
              </span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed mt-1">
              Đồng bộ thủ công giữa thư mục cục bộ và Google Drive.
            </p>
            {lastSyncInfo && (
              <p className="text-[11px] text-emerald-400 mt-1.5">
                Lần đồng bộ gần nhất: {lastSyncInfo}
              </p>
            )}
          </div>
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleMigrateToDrive}
              disabled={isMigrating || isSyncingFromDrive}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-[#6D4AE0] hover:bg-[#7D5CEB] disabled:opacity-40 transition cursor-pointer"
            >
              {isMigrating ? "Đang đưa tệp lên Drive..." : "Đưa tệp mới lên Drive (An toàn)"}
            </button>
            <button
              type="button"
              onClick={handleSyncDriveToLocal}
              disabled={isMigrating || isSyncingFromDrive}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-40 border border-amber-500/25 transition cursor-pointer"
            >
              {isSyncingFromDrive ? "Đang kéo từ Drive..." : "Kéo từ Drive về máy chủ (Ghi đè)"}
            </button>
          </div>
        </Card>
      </div>

      {/* Recent Demo Plays */}
      <Card className="p-6 bg-zinc-900/40 border-white/[0.07] backdrop-blur">
        <h3 className="text-base font-bold text-white mb-4">Lượt chơi thử WebGL gần đây</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-zinc-300">
            <thead>
              <tr className="border-b border-white/[0.07] text-zinc-300 text-xs font-semibold">
                <th className="py-2.5 px-3">Tên trò chơi</th>
                <th className="py-2.5 px-3">Người chơi</th>
                <th className="py-2.5 px-3">Thời lượng chơi</th>
                <th className="py-2.5 px-3 text-right">Thời điểm</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {(s.recentDemoPlays ?? []).map((log) => {
                const formatDuration = (sec: number | null) => {
                  if (sec === null || sec === undefined) return "—";
                  if (sec < 60) return `${sec} giây`;
                  const mins = Math.floor(sec / 60);
                  const secs = sec % 60;
                  return secs > 0 ? `${mins} phút ${secs} giây` : `${mins} phút`;
                };

                return (
                  <tr key={log.id} className="hover:bg-white/[0.02] transition">
                    <td className="py-3 px-3 font-medium text-zinc-100">
                      <Link
                        href={`/${locale}/admin?tab=games`}
                        className="hover:underline underline-offset-4"
                      >
                        {log.gameTitle}
                      </Link>
                    </td>
                    <td className="py-3 px-3 text-zinc-200">
                      {log.userFullName ? (
                        <Link
                          href={`/${locale}/admin?tab=users`}
                          className="hover:underline underline-offset-4"
                        >
                          {log.userFullName} <span className="text-zinc-400">({log.userEmail})</span>
                        </Link>
                      ) : (
                        <span className="text-zinc-400">Khách vãng lai</span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-zinc-200">
                      {formatDuration(log.playDurationSeconds)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-300">
                      {formatDateTimeShort(log.playedAt)}
                    </td>
                  </tr>
                );
              })}
              {(s.recentDemoPlays ?? []).length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-xs text-zinc-400">
                    Chưa có lượt chơi thử nào.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
