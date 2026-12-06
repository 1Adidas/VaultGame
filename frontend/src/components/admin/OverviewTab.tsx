"use client";

import { useState } from "react";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { useAdminStats } from "@/hooks/useGames";
import { useToastStore } from "@/lib/toast/store";
import { api } from "@/lib/api/client";
import { formatPrice, formatDateTime } from "@/lib/utils";
import { Card } from "@/components/ui/button";

export default function OverviewTab() {
  const locale = useLocale();
  const router = useRouter();
  const { data: stats, isLoading } = useAdminStats();
  const [isMigrating, setIsMigrating] = useState(false);
  const [isSyncingFromDrive, setIsSyncingFromDrive] = useState(false);
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToastStore();

  const handleMigrateToDrive = async () => {
    setIsMigrating(true);
    try {
      const { data } = await api.post("/admin/migrate-uploads-to-drive");
      if (data.success) {
        const m = data.data.migrated;
        const total = (m.images || 0) + (m.videos || 0) + (m.files || 0) + (m.demos || 0) + (m.avatars || 0) + (m.aiAvatars || 0);
        if (total === 0) {
          toastInfo(
            locale === "vi"
              ? "Không có tệp cục bộ nào cần đồng bộ lên Drive (hoặc tất cả đã ở trên Drive)."
              : "No local files needed migration to Drive."
          );
        } else {
          toastSuccess(
            locale === "vi"
              ? `Đồng bộ thành công ${total} tệp lên Drive (Ảnh: ${m.images}, Video: ${m.videos}, Cài đặt: ${m.files}, Demo: ${m.demos}, Avatar: ${m.avatars})`
              : `Sync successful! ${total} files migrated (Images: ${m.images}, Videos: ${m.videos}, Installers: ${m.files}, Demos: ${m.demos}, Avatars: ${m.avatars})`,
            6000
          );
        }
      }
    } catch (error: any) {
      console.error(error);
      const msg = error.response?.data?.error?.message || error.response?.data?.message || (locale === "vi" ? "Đồng bộ thất bại hoặc xảy ra lỗi kết nối." : "Sync failed or connection error.");
      toastError(msg);
    } finally {
      setIsMigrating(false);
    }
  };

  const handleSyncDriveToLocal = async () => {
    setIsSyncingFromDrive(true);
    try {
      const { data } = await api.post("/admin/sync-drive-to-local");
      if (data.success) {
        const s = data.data.synced;
        toastSuccess(
          locale === "vi"
            ? `Đồng bộ Drive → Local thành công (Ảnh: ${s.images}, Video: ${s.videos}, Cài đặt: ${s.files}, Demo: ${s.demos}, Avatar: ${s.avatars})`
            : `Drive → Local sync successful (Images: ${s.images}, Videos: ${s.videos}, Installers: ${s.files}, Demos: ${s.demos}, Avatars: ${s.avatars})`,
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

  if (isLoading) return <p className="text-zinc-500">Đang tải dữ liệu thống kê...</p>;

  const s = stats as any;
  const pendingLate = s.pendingLatePayments ?? 0;
  const pendingRefunds = s.pendingRefunds ?? 0;
  const overdueRefunds = s.overdueRefundsCount ?? 0;
  const cards = [
    { label: "Tổng Doanh Thu", value: formatPrice(s.totalRevenue ?? 0), color: "text-violet-400" },
    { label: "Lượt Mua Trả Phí", value: s.totalPurchases ?? 0, color: "text-emerald-400" },
    { label: "Lượt Nhận Miễn Phí", value: s.totalFreeClaims ?? 0, color: "text-sky-400" },
    { label: "Đơn Hàng Hoàn Tất", value: s.totalOrders ?? 0, color: "text-green-400" },
    { label: "Lượt Tải Hợp Lệ", value: s.totalDownloads ?? 0, color: "text-teal-400" },
    {
      label: "Chờ Đối Soát / Hoàn Tiền",
      value: overdueRefunds > 0
        ? `${pendingLate} trễ · ${pendingRefunds} hoàn (${overdueRefunds} quá hạn >24h!)`
        : `${pendingLate} trễ · ${pendingRefunds} hoàn`,
      color: overdueRefunds > 0 ? "text-rose-400" : pendingLate + pendingRefunds > 0 ? "text-amber-400" : "text-zinc-300",
      href: `/${locale}/admin?tab=orders&filter=${pendingRefunds > 0 ? "refund" : pendingLate > 0 ? "late" : "refund"}`,
    },
    { label: "Người Dùng Đăng Ký", value: s.totalUsers ?? 0, color: "text-blue-400" },
    { label: "Lượt Chơi Thử WebGL", value: s.totalDemoPlays ?? 0, color: "text-pink-400" },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-white">
          Tổng Quan Bảng Điều Khiển
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Thống kê thời gian thực toàn bộ hoạt động của cửa hàng GameVault ({s.totalGames ?? 0} trò chơi).
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c, i) => (
          <Card
            key={i}
            onClick={c.href ? () => router.push(c.href!) : undefined}
            className={`p-6 bg-zinc-900/40 border-white/5 backdrop-blur flex flex-col justify-between h-32 ${
              c.href ? "cursor-pointer hover:border-amber-500/30 transition" : ""
            }`}
          >
            <span className="text-zinc-400 text-xs font-semibold uppercase tracking-wider">{c.label}</span>
            <span className={`text-2xl font-bold ${c.color} mt-2`}>{c.value}</span>
          </Card>
        ))}
      </div>

      {/* Top Games & Actions */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2 p-6 bg-zinc-900/40 border-white/5 backdrop-blur">
          <h3 className="text-lg font-bold text-white mb-4">Top Trò Chơi Nổi Bật</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-zinc-400">
              <thead>
                <tr className="border-b border-white/5 text-zinc-500 font-semibold">
                  <th className="py-2">Tên Trò Chơi</th>
                  <th className="py-2 text-right">Lượt Mua</th>
                  <th className="py-2 text-right">Doanh Thu</th>
                  <th className="py-2 text-right">Lượt Tải Về</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {(s.topGames ?? []).map((game: any) => (
                  <tr key={game.id} className="hover:text-white transition">
                    <td className="py-3 font-medium text-zinc-200">{game.title}</td>
                    <td className="py-3 text-right text-zinc-300">{game.purchaseCount ?? 0}</td>
                    <td className="py-3 text-right font-mono text-emerald-400">{formatPrice(game.revenue ?? 0)}</td>
                    <td className="py-3 text-right">{game.downloadCount ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* System Operations */}
        <Card className="p-6 bg-zinc-900/40 border-white/5 backdrop-blur flex flex-col justify-between">
          <div>
            <h3 className="text-base font-semibold text-white tracking-tight">
              Đồng bộ lưu trữ media
            </h3>
            <p className="text-xs text-zinc-400 leading-relaxed mt-1">
              Đồng bộ hóa các tệp media giữa máy chủ cục bộ và Google Drive (bộ cài được lưu bảo mật ngoài vùng công khai).
            </p>
          </div>
          <div className="space-y-2.5 mt-5">
            <button
              onClick={handleMigrateToDrive}
              disabled={isMigrating}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-medium text-white bg-white/[0.1] hover:bg-white/[0.16] disabled:opacity-40 border border-white/[0.08] transition active:scale-[0.98] cursor-pointer"
            >
              {isMigrating ? "Đang đồng bộ..." : "Đồng bộ wwwroot lên Google Drive"}
            </button>
            <button
              onClick={handleSyncDriveToLocal}
              disabled={isSyncingFromDrive}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-medium text-white bg-white/[0.06] hover:bg-white/[0.1] disabled:opacity-40 border border-white/[0.08] transition active:scale-[0.98] cursor-pointer"
            >
              {isSyncingFromDrive ? "Đang tải xuống..." : "Đồng bộ Google Drive về máy chủ"}
            </button>
          </div>
        </Card>
      </div>

      {/* Recent Demo Plays */}
      <Card className="p-6 bg-zinc-900/40 border-white/5 backdrop-blur">
        <h3 className="text-lg font-bold text-white mb-4">Lượt Chơi Thử WebGL Gần Đây</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-zinc-400">
            <thead>
              <tr className="border-b border-white/5 text-zinc-500 font-semibold">
                <th className="py-2 px-3">Tên Trò Chơi</th>
                <th className="py-2 px-3">Người Chơi</th>
                <th className="py-2 px-3">Thời Lượng Chơi</th>
                <th className="py-2 px-3 text-right">Thời Gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {(s.recentDemoPlays ?? []).map((log: any) => {
                const formatDuration = (sec: number | null) => {
                  if (sec === null || sec === undefined) return "—";
                  if (sec < 60) return `${sec} giây`;
                  const mins = Math.floor(sec / 60);
                  const secs = sec % 60;
                  return `${mins} phút ${secs} giây`;
                };

                return (
                  <tr key={log.id} className="hover:text-white transition">
                    <td className="py-3 px-3 font-medium text-zinc-200">{log.gameTitle}</td>
                    <td className="py-3 px-3 text-zinc-300">
                      {log.userFullName ? `${log.userFullName} (${log.userEmail})` : "Khách vãng lai"}
                    </td>
                    <td className="py-3 px-3 text-zinc-300">
                      {formatDuration(log.playDurationSeconds)}
                    </td>
                    <td className="py-3 px-3 text-right text-zinc-500">
                      {formatDateTime(log.playedAt)}
                    </td>
                  </tr>
                );
              })}
              {(s.recentDemoPlays ?? []).length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-zinc-500">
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

