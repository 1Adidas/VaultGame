"use client";

import { useState } from "react";
import { api, type ApiResponse } from "@/lib/api/client";
import { formatDateTime } from "@/lib/utils";
import { Card } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Shield } from "lucide-react";

export default function AuditLogsTab() {
  const [limit, setLimit] = useState(100);
  const [search, setSearch] = useState("");

  const { data: logs, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-audit-logs", limit],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<any[]>>("/admin/audit-logs", {
        params: { limit },
      });
      return data.data;
    },
  });

  const rows = (logs ?? []).filter((log: any) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      log.adminEmail?.toLowerCase().includes(q) ||
      log.action?.toLowerCase().includes(q) ||
      log.targetEntityType?.toLowerCase().includes(q) ||
      log.targetEntityId?.toLowerCase().includes(q) ||
      log.details?.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white flex items-center gap-2.5">
            <Shield className="size-7 text-violet-400" />
            Nhật Ký Quản Trị Hệ Thống (Audit Logs)
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Ghi nhận toàn bộ thao tác nhạy cảm của quản trị viên: khóa tài khoản, duyệt hoàn tiền, đối soát thanh toán, thu hồi phân phối, xóa dữ liệu.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Lọc theo email, hành động, đối tượng..."
            className="rounded-xl border border-white/10 bg-zinc-950 px-3 py-2 text-xs text-white outline-none focus:border-violet-500 w-64"
          />
          <select
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="rounded-xl border border-white/10 bg-zinc-950 px-3 py-2 text-xs text-zinc-300 outline-none"
          >
            <option value={50}>50 dòng</option>
            <option value={100}>100 dòng</option>
            <option value={200}>200 dòng</option>
          </select>
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-900/60 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} />
            Làm mới
          </button>
        </div>
      </div>

      <Card className="p-6 bg-zinc-900/40 border-white/5 backdrop-blur overflow-hidden">
        {isLoading ? (
          <p className="text-sm text-zinc-500">Đang tải nhật ký kiểm toán...</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-zinc-500 py-8 text-center">Chưa có bản ghi nhật ký nào phù hợp.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-zinc-400">
              <thead>
                <tr className="border-b border-white/5 text-zinc-500 font-semibold uppercase tracking-wider">
                  <th className="py-3 px-2">Thời gian</th>
                  <th className="py-3 px-2">Quản trị viên</th>
                  <th className="py-3 px-2">Hành động</th>
                  <th className="py-3 px-2">Đối tượng</th>
                  <th className="py-3 px-2">Chi tiết</th>
                  <th className="py-3 px-2 text-right">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {rows.map((log: any) => (
                  <tr key={log.id} className="hover:text-white transition align-top">
                    <td className="py-3 px-2 whitespace-nowrap text-zinc-500 font-mono">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-2 whitespace-nowrap text-zinc-300 font-medium">
                      {log.adminEmail}
                    </td>
                    <td className="py-3 px-2 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-violet-500/10 text-violet-300 border border-violet-500/20 font-mono text-[11px]">
                        {log.action}
                      </span>
                    </td>
                    <td className="py-3 px-2 whitespace-nowrap font-mono">
                      <span className="text-zinc-200">{log.targetEntityType}</span>
                      {log.targetEntityId && (
                        <span className="text-zinc-500 ml-1">#{String(log.targetEntityId).slice(0, 8)}</span>
                      )}
                    </td>
                    <td className="py-3 px-2 max-w-[380px] break-words text-zinc-300">
                      {log.details || "—"}
                    </td>
                    <td className="py-3 px-2 text-right whitespace-nowrap font-mono text-zinc-500">
                      {log.ipAddress || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
