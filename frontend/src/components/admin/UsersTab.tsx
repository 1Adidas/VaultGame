"use client";

import { useState } from "react";
import { useLocale } from "next-intl";
import { useAuthStore } from "@/lib/auth/store";
import { useToastStore } from "@/lib/toast/store";
import { confirmAction } from "@/lib/confirm/store";
import { api, getApiErrorMessage, type ApiResponse } from "@/lib/api/client";
import { formatDate } from "@/lib/utils";
import { Button, Card, Input } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { Trash2, ToggleLeft, ToggleRight } from "lucide-react";

interface AdminUserItem {
  id: string;
  email: string;
  fullName: string;
  dateOfBirth?: string | null;
  createdAt: string;
  isActive: boolean;
  roles: string[];
  canHardDelete?: boolean;
}

export default function UsersTab() {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";
  const { user } = useAuthStore();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [lockingUser, setLockingUser] = useState<{ id: string; name: string } | null>(null);
  const [lockReason, setLockReason] = useState("");
  const [submittingLock, setSubmittingLock] = useState(false);
  const pageSize = 20;

  const { data: usersResponse, isLoading, refetch: refetchUsers } = useQuery({
    queryKey: ["admin-users-list", page, searchQuery],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<AdminUserItem[]>>("/admin/users", {
        params: { page, pageSize, q: searchQuery || undefined },
      });
      return { items: data.data ?? [], meta: data.meta };
    }
  });

  const { success: toastSuccess, error: toastError } = useToastStore();

  const handleToggleActive = async (userId: string, active: boolean, name: string) => {
    if (user?.id === userId) {
      toastError(locale === "vi"
        ? "Không thể tự khóa tài khoản của chính mình!"
        : "Cannot lock your own account!");
      return;
    }

    if (active) {
      setLockingUser({ id: userId, name });
      setLockReason("");
      return;
    }

    const confirmed = await confirmAction({
      title: locale === "vi" ? "Mở khóa tài khoản" : "Unlock Account",
      message: locale === "vi"
        ? `Bạn có chắc chắn muốn MỞ KHÓA tài khoản của ${name}?`
        : `Are you sure you want to UNLOCK ${name}'s account?`,
      danger: false,
    });
    if (!confirmed) return;

    try {
      await api.post(`/admin/users/${userId}/toggle-active`, {});
      refetchUsers();
      toastSuccess(locale === "vi" ? "Đã mở khóa tài khoản thành công!" : "Account unlocked!");
    } catch (error: unknown) {
      console.error(error);
      const errMsg = getApiErrorMessage(
        error,
        locale === "vi" ? "Không thể thay đổi trạng thái tài khoản." : "Failed to toggle account status."
      );
      toastError(errMsg);
    }
  };

  const submitLockUser = async () => {
    if (!lockingUser) return;
    if (!lockReason.trim()) {
      toastError(locale === "vi" ? "Vui lòng nhập lý do khóa tài khoản." : "Please provide a lock reason.");
      return;
    }
    setSubmittingLock(true);
    try {
      await api.post(`/admin/users/${lockingUser.id}/toggle-active`, { reason: lockReason.trim() });
      setLockingUser(null);
      setLockReason("");
      refetchUsers();
      toastSuccess(locale === "vi" ? "Đã khóa tài khoản và gửi thông báo cho người dùng!" : "Account locked!");
    } catch (error: unknown) {
      console.error(error);
      const errMsg = getApiErrorMessage(
        error,
        locale === "vi" ? "Không thể khóa tài khoản." : "Failed to lock account."
      );
      toastError(errMsg);
    } finally {
      setSubmittingLock(false);
    }
  };

  const handleDeleteUser = async (userId: string, name: string) => {
    const confirmMsg = locale === "vi"
      ? `HÀNH ĐỘNG NÀY SẼ XÓA VĨNH VIỄN người dùng ${name}. Chỉ áp dụng cho tài khoản chưa phát sinh đơn hàng hay sở hữu. Bạn có chắc chắn?`
      : `THIS ACTION WILL PERMANENTLY DELETE user ${name} (only allowed if no order or ownership history exists). Are you sure?`;

    const confirmed = await confirmAction({
      title: locale === "vi" ? "Xóa người dùng vĩnh viễn" : "Delete User Permanently",
      message: confirmMsg,
      danger: true,
    });
    if (!confirmed) return;

    if (user?.id === userId) {
      toastError(locale === "vi"
        ? "Không thể tự xóa tài khoản của chính mình!"
        : "Cannot delete your own account!");
      return;
    }

    try {
      await api.delete(`/admin/users/${userId}`);
      refetchUsers();
      toastSuccess(locale === "vi" ? "Xóa người dùng thành công!" : "User deleted successfully!");
    } catch (error: unknown) {
      console.error(error);
      const errMsg = getApiErrorMessage(
        error,
        locale === "vi" ? "Xóa người dùng thất bại!" : "Failed to delete user!"
      );
      toastError(errMsg);
    }
  };

  if (isLoading) return <p className="text-zinc-500">{isVi ? "Đang tải danh sách người dùng..." : isZh ? "正在加载用户列表..." : "Loading users..."}</p>;

  const users = usersResponse?.items ?? [];
  const totalUsers = usersResponse?.meta?.total ?? users.length;
  const totalPages = Math.max(1, Math.ceil(totalUsers / pageSize));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white">
            {isVi ? "Quản Lý Người Dùng" : isZh ? "用户管理" : "User Management"}
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            {isVi
              ? "Quản lý danh sách thành viên, phân quyền và kiểm soát khóa tài khoản vi phạm."
              : isZh
                ? "管理平台会员、角色权限与账号启用/封禁状态。"
                : "Manage members, roles, and account active/locked statuses."}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setSearchQuery(searchInput.trim());
          }}
          className="flex items-center gap-2"
        >
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={isVi ? "Tìm tên hoặc email..." : isZh ? "搜索姓名或邮箱..." : "Search name or email..."}
            className="w-56 bg-zinc-900/60 border-white/10 text-xs text-white"
          />
          <Button type="submit" size="sm" className="bg-violet-600 hover:bg-violet-500 text-white text-xs">
            {isVi ? "Tìm" : isZh ? "搜索" : "Search"}
          </Button>
        </form>
      </div>

      <Card className="p-6 bg-zinc-900/40 border-white/5 backdrop-blur overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-zinc-400">
            <thead>
              <tr className="border-b border-white/5 text-zinc-500 font-semibold">
                <th className="py-3 px-2">{isVi ? "Họ và Tên" : isZh ? "姓名" : "Full Name"}</th>
                <th className="py-3 px-2">Email</th>
                <th className="py-3 px-2">{isVi ? "Ngày Sinh" : isZh ? "出生日期" : "Date of Birth"}</th>
                <th className="py-3 px-2">{isVi ? "Vai Trò" : isZh ? "角色" : "Roles"}</th>
                <th className="py-3 px-2">{isVi ? "Ngày Tham Gia" : isZh ? "注册时间" : "Joined"}</th>
                <th className="py-3 px-2">{isVi ? "Trạng Thái" : isZh ? "状态" : "Status"}</th>
                <th className="py-3 px-2 text-right">{isVi ? "Thao Tác" : isZh ? "操作" : "Actions"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {users.map((u) => {
                const badgeColor = u.isActive
                  ? "bg-green-500/10 text-green-400 border-green-500/20"
                  : "bg-red-500/10 text-red-400 border-red-500/20";

                return (
                  <tr key={u.id} className="hover:text-white transition">
                    <td className="py-4 px-2 font-semibold text-zinc-200">{u.fullName}</td>
                    <td className="py-4 px-2 font-mono text-zinc-300 select-all">{u.email}</td>
                    <td className="py-4 px-2 text-sm text-zinc-300">
                      {u.dateOfBirth ? (() => {
                        const p = u.dateOfBirth.split("T")[0].split("-");
                        return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : u.dateOfBirth;
                      })() : "—"}
                    </td>
                    <td className="py-4 px-2 text-xs font-mono text-zinc-400">{u.roles.join(", ")}</td>
                    <td className="py-4 px-2 text-xs text-zinc-500">{formatDate(u.createdAt)}</td>
                    <td className="py-4 px-2">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${badgeColor}`}>
                        {u.isActive ? (isVi ? "Hoạt động" : isZh ? "正常" : "Active") : (isVi ? "Đã khóa" : isZh ? "已封禁" : "Locked")}
                      </span>
                    </td>
                    <td className="py-4 px-2 text-right flex items-center justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={user?.id === u.id}
                        onClick={() => handleToggleActive(u.id, u.isActive, u.fullName)}
                        className={`p-2 transition disabled:opacity-30 disabled:cursor-not-allowed ${u.isActive ? "hover:bg-red-500/10 hover:text-red-400" : "hover:bg-green-500/10 hover:text-green-400"}`}
                        title={user?.id === u.id ? "Không thể tự khóa tài khoản của mình" : u.isActive ? "Khóa tài khoản" : "Mở khóa tài khoản"}
                      >
                        {u.isActive ? (
                          <div className="flex items-center gap-1 text-red-400 text-xs">
                            <ToggleLeft className="size-5" />
                            Khóa
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 text-green-400 text-xs">
                            <ToggleRight className="size-5" />
                            Mở khóa
                          </div>
                        )}
                      </Button>
                      {u.canHardDelete && user?.id !== u.id && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDeleteUser(u.id, u.fullName)}
                          className="p-2 transition hover:bg-red-500/20 text-red-500 hover:text-red-400"
                          title="Xóa người dùng (chưa phát sinh giao dịch)"
                        >
                          <div className="flex items-center gap-1 text-xs">
                            <Trash2 className="size-4" />
                            Xóa
                          </div>
                        </Button>
                      )}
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
              {isVi ? `Trang ${page}/${totalPages} (${totalUsers} người dùng)` : isZh ? `第 ${page}/${totalPages} 页（共 ${totalUsers} 位用户）` : `Page ${page}/${totalPages} (${totalUsers} users)`}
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

      {lockingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <Card className="w-full max-w-md bg-zinc-900 border-zinc-800 p-6 shadow-2xl space-y-5">
            <div>
              <h3 className="text-lg font-bold text-white">
                {locale === "vi" ? `Khóa tài khoản: ${lockingUser.name}` : `Lock Account: ${lockingUser.name}`}
              </h3>
              <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">
                {locale === "vi"
                  ? "Lý do khóa tài khoản là bắt buộc, được lưu vào nhật ký kiểm toán và gửi email thông báo cho người dùng."
                  : "A lock reason is required, recorded in audit logs, and emailed to the user."}
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-zinc-400 uppercase block">
                {locale === "vi" ? "Lý do khóa tài khoản (Bắt buộc)" : "Lock Reason (Required)"}
              </label>
              <textarea
                value={lockReason}
                onChange={(e) => setLockReason(e.target.value)}
                placeholder={locale === "vi" ? "Ví dụ: Gian lận thanh toán / Spam bình luận vi phạm..." : "Enter reason..."}
                className="w-full h-24 rounded-lg border border-white/10 bg-zinc-950 px-3 py-2 text-sm text-white outline-none focus:border-violet-500 resize-none"
              />
            </div>
            <div className="flex justify-end gap-3">
              <Button
                variant="outline"
                onClick={() => { setLockingUser(null); setLockReason(""); }}
                disabled={submittingLock}
                className="text-xs border-zinc-800 text-zinc-400"
              >
                {locale === "vi" ? "Hủy" : "Cancel"}
              </Button>
              <Button
                onClick={submitLockUser}
                disabled={submittingLock || !lockReason.trim()}
                className="text-xs bg-rose-600 hover:bg-rose-500 text-white font-semibold"
              >
                {submittingLock ? "Đang xử lý..." : (locale === "vi" ? "Xác nhận khóa" : "Confirm Lock")}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

