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
import { RefreshCw, ArrowUpRight, Clock, AlertTriangle, PackageX, CheckCircle2 } from "lucide-react";

interface AdminStatsData {
  totalRevenue?: number;
  totalOrders?: number;
  totalUsers?: number;
  totalGames?: number;
  pendingLatePayments?: number;
  pendingRefunds?: number;
  overdueRefundsCount?: number;
  todayRevenue?: number;
  todayPaidOrders?: number;
  todayNewUsers?: number;
  pendingPaymentOrdersCount?: number;
  missingInfoGamesCount?: number;
  totalCatalogGames?: number;
}

function getVnTodayIso(): string {
  const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return vnNow.toISOString().slice(0, 10);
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
  const pendingPayments = s.pendingPaymentOrdersCount ?? 0;
  const missingGames = s.missingInfoGamesCount ?? 0;
  const publishedGames = s.totalGames ?? 0;
  const totalCatalogGames = s.totalCatalogGames ?? allGamesMeta?.total ?? publishedGames;
  const todayRevenue = s.todayRevenue ?? 0;
  const todayPaidOrders = s.todayPaidOrders ?? 0;
  const todayNewUsers = s.todayNewUsers ?? 0;
  const totalRevenue = s.totalRevenue ?? 0;
  const vnToday = getVnTodayIso();

  const actionQueue = [
    {
      label: "Chờ hoàn tiền",
      count: pendingRefunds,
      sub: overdueRefunds > 0 ? `${overdueRefunds} đơn quá hạn >24h` : pendingRefunds > 0 ? "Cần duyệt / chuyển khoản" : "Không có yêu cầu chờ",
      href: `/${locale}/admin?tab=orders&filter=pending_refund`,
      severity: overdueRefunds > 0 ? "rose" : pendingRefunds > 0 ? "amber" : "neutral",
      icon: AlertTriangle,
    },
    {
      label: "QR trễ cần đối soát",
      count: pendingLate,
      sub: pendingLate > 0 ? "Giao dịch nhận sau khi hết hạn" : "Không có giao dịch trễ",
      href: `/${locale}/admin?tab=orders&filter=late`,
      severity: pendingLate > 0 ? "amber" : "neutral",
      icon: Clock,
    },
    {
      label: "Đơn chờ thanh toán",
      count: pendingPayments,
      sub: pendingPayments > 0 ? "Đang chờ khách quét QR" : "Không có đơn đang chờ",
      href: `/${locale}/admin?tab=orders&filter=pending`,
      severity: pendingPayments > 0 ? "amber" : "neutral",
      icon: Clock,
    },
    {
      label: "Trò chơi thiếu thông tin",
      count: missingGames,
      sub: missingGames > 0 ? "Thiếu thể loại, ảnh bìa hoặc bộ cài" : "Đủ thông tin & tài nguyên",
      href: `/${locale}/admin?tab=games&missing=1`,
      severity: missingGames > 0 ? "amber" : "neutral",
      icon: PackageX,
    },
  ] as const;

  const badgeStyles: Record<"neutral" | "amber" | "rose", string> = {
    neutral: "border-white/[0.08] bg-zinc-900/40 hover:border-white/[0.18]",
    amber: "border-amber-500/40 bg-amber-500/[0.06] hover:border-amber-400/70",
    rose: "border-rose-500/45 bg-rose-500/[0.07] hover:border-rose-400/75",
  };

  const countColors: Record<"neutral" | "amber" | "rose", string> = {
    neutral: "text-zinc-300",
    amber: "text-amber-300",
    rose: "text-rose-300",
  };

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Tổng quan vận hành
          </h1>
          <p className="text-sm text-zinc-300 mt-1">
            Hàng đợi cần xử lý & nhịp vận hành hôm nay (UTC+7)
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

      {/* Block 1: Action Queue (4 priority cards) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Cần xử lý ngay
          </h2>
          {pendingRefunds + pendingLate + pendingPayments + missingGames === 0 && (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
              <CheckCircle2 className="size-3.5" />
              Mọi hàng đợi đều sạch
            </span>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {actionQueue.map((item) => {
            const Icon = item.icon;
            return (
              <Card
                key={item.label}
                onClick={() => router.push(item.href)}
                className={`p-5 backdrop-blur flex flex-col justify-between min-h-[128px] cursor-pointer transition ${badgeStyles[item.severity]}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-zinc-200 text-xs font-semibold">{item.label}</span>
                  <Icon className={`size-4 shrink-0 ${item.severity === "rose" ? "text-rose-400" : item.severity === "amber" ? "text-amber-400" : "text-zinc-500"}`} />
                </div>
                <div className="mt-3">
                  <div className={`text-2xl font-bold font-mono tabular-nums ${countColors[item.severity]}`}>
                    {item.count.toLocaleString()}
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <span className="text-[11px] text-zinc-400 truncate">{item.sub}</span>
                    <ArrowUpRight className="size-3.5 text-zinc-400 shrink-0" />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Block 2: Today & Catalog Pulse (4 cards) */}
      <section className="space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
          Nhịp vận hành hôm nay
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card
            onClick={() => router.push(`/${locale}/admin?tab=revenue&preset=today`)}
            className="p-5 bg-zinc-900/40 border-white/[0.07] hover:border-white/[0.18] backdrop-blur flex flex-col justify-between min-h-[132px] cursor-pointer transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-300 text-xs font-semibold">Doanh thu thực hôm nay</span>
              <span className="text-[11px] text-zinc-400 font-mono">UTC+7</span>
            </div>
            <div className="mt-2 space-y-1.5">
              <div className={`text-2xl font-bold font-mono tabular-nums ${todayRevenue > 0 ? "text-emerald-400" : "text-white"}`}>
                {formatPrice(todayRevenue)}
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{todayPaidOrders} đơn đã thanh toán</span>
                <Link
                  href={`/${locale}/admin?tab=orders&filter=net_paid&from=${vnToday}&to=${vnToday}`}
                  onClick={(e) => e.stopPropagation()}
                  className="text-[#B7A4FF] hover:text-white underline underline-offset-2"
                >
                  Xem đơn →
                </Link>
              </div>
            </div>
          </Card>

          <Card
            onClick={() => router.push(`/${locale}/admin?tab=revenue&preset=all`)}
            className="p-5 bg-zinc-900/40 border-white/[0.07] hover:border-white/[0.18] backdrop-blur flex flex-col justify-between min-h-[132px] cursor-pointer transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-300 text-xs font-semibold">Doanh thu thực toàn thời gian</span>
              <ArrowUpRight className="size-3.5 text-zinc-400" />
            </div>
            <div className="mt-2 space-y-1.5">
              <div className={`text-2xl font-bold font-mono tabular-nums ${totalRevenue > 0 ? "text-emerald-400" : "text-white"}`}>
                {formatPrice(totalRevenue)}
              </div>
              <span className="text-[11px] text-zinc-400 block">
                {(s.totalOrders ?? 0).toLocaleString()} đơn trả phí hợp lệ
              </span>
            </div>
          </Card>

          <Card
            onClick={() => router.push(`/${locale}/admin?tab=games&status=Published`)}
            className="p-5 bg-zinc-900/40 border-white/[0.07] hover:border-white/[0.18] backdrop-blur flex flex-col justify-between min-h-[132px] cursor-pointer transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-300 text-xs font-semibold">Trò chơi đang phát hành</span>
              <ArrowUpRight className="size-3.5 text-zinc-400" />
            </div>
            <div className="mt-2 space-y-1.5">
              <div className="text-2xl font-bold font-mono tabular-nums text-white">
                {publishedGames.toLocaleString()}
                <span className="text-sm font-normal text-zinc-400"> / {totalCatalogGames.toLocaleString()}</span>
              </div>
              <span className="text-[11px] text-zinc-400 block">
                Tổng danh mục trên hệ thống
              </span>
            </div>
          </Card>

          <Card
            onClick={() => router.push(`/${locale}/admin?tab=users`)}
            className="p-5 bg-zinc-900/40 border-white/[0.07] hover:border-white/[0.18] backdrop-blur flex flex-col justify-between min-h-[132px] cursor-pointer transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-300 text-xs font-semibold">Người dùng đăng ký</span>
              <ArrowUpRight className="size-3.5 text-zinc-400" />
            </div>
            <div className="mt-2 space-y-1.5">
              <div className="text-2xl font-bold font-mono tabular-nums text-white">
                {(s.totalUsers ?? 0).toLocaleString()}
              </div>
              <span className="text-[11px] text-emerald-400 block">
                +{todayNewUsers.toLocaleString()} hôm nay
              </span>
            </div>
          </Card>
        </div>
      </section>

      {/* Maintenance: Storage Sync (kept on Overview as requested) */}
      <Card className="p-6 bg-zinc-900/40 border-white/[0.07] backdrop-blur space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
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
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleMigrateToDrive}
              disabled={isMigrating || isSyncingFromDrive}
              className="py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-[#6D4AE0] hover:bg-[#7D5CEB] disabled:opacity-40 transition cursor-pointer"
            >
              {isMigrating ? "Đang đưa tệp lên Drive..." : "Đưa tệp mới lên Drive (An toàn)"}
            </button>
            <button
              type="button"
              onClick={handleSyncDriveToLocal}
              disabled={isMigrating || isSyncingFromDrive}
              className="py-2.5 px-4 rounded-xl text-xs font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-40 border border-amber-500/25 transition cursor-pointer"
            >
              {isSyncingFromDrive ? "Đang kéo từ Drive..." : "Kéo từ Drive về máy chủ (Ghi đè)"}
            </button>
          </div>
        </div>
      </Card>
    </div>
  );
}
