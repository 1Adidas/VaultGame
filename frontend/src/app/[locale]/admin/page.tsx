"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useLocale } from "next-intl";
import { useSearchParams, useRouter } from "next/navigation";
import { useAuthStore } from "@/lib/auth/store";
import {
  LayoutDashboard, Gamepad2, ShoppingBag, Users as UsersIcon,
  DollarSign, HelpCircle, BarChart3, Loader2
} from "lucide-react";

function TabLoading() {
  return (
    <div className="flex h-64 items-center justify-center rounded-2xl border border-[#26243A] bg-[#14131C]">
      <Loader2 className="size-6 animate-spin text-[#6D4AE0]" />
    </div>
  );
}

const OverviewTab = dynamic(() => import("@/components/admin/OverviewTab"), {
  loading: () => <TabLoading />,
});
const AnalyticsTab = dynamic(() => import("@/components/admin/AnalyticsTab"), {
  loading: () => <TabLoading />,
});
const GamesTab = dynamic(() => import("@/components/admin/GamesTab"), {
  loading: () => <TabLoading />,
});
const OrdersTab = dynamic(() => import("@/components/admin/OrdersTab"), {
  loading: () => <TabLoading />,
});
const UsersTab = dynamic(() => import("@/components/admin/UsersTab"), {
  loading: () => <TabLoading />,
});
const RevenueTab = dynamic(() => import("@/components/admin/RevenueTab"), {
  loading: () => <TabLoading />,
});
const HelpTab = dynamic(() => import("@/components/admin/HelpTab"), {
  loading: () => <TabLoading />,
});

export default function AdminPage() {
  const locale = useLocale();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState("overview");
  const { user, isLoading, isHydrated } = useAuthStore();

  useEffect(() => {
    if (isHydrated && !isLoading && (!user || !user.roles?.includes("Admin"))) {
      router.replace(`/${locale}`);
    }
  }, [user, isLoading, isHydrated, locale, router]);

  const isVi = locale === "vi";
  const isZh = locale === "zh";

  const tabs = [
    { id: "overview", label: isVi ? "Tổng quan" : isZh ? "概览" : "Overview", icon: LayoutDashboard },
    { id: "analytics", label: isVi ? "Thống kê chi tiết" : isZh ? "详细分析" : "Analytics", icon: BarChart3 },
    { id: "games", label: isVi ? "Trò chơi" : isZh ? "游戏管理" : "Games", icon: Gamepad2 },
    { id: "orders", label: isVi ? "Đơn hàng" : isZh ? "订单管理" : "Orders", icon: ShoppingBag },
    { id: "users", label: isVi ? "Người dùng" : isZh ? "用户管理" : "Users", icon: UsersIcon },
    { id: "revenue", label: isVi ? "Doanh thu" : isZh ? "营收报表" : "Revenue", icon: DollarSign },
    { id: "help", label: isVi ? "Hướng dẫn & Hỗ trợ" : isZh ? "帮助指南" : "Help & Guide", icon: HelpCircle },
  ];

  useEffect(() => {
    const tab = searchParams.get("tab");
    if (tab && tabs.some((item) => item.id === tab)) {
      setActiveTab(tab);
    } else if (tab) {
      setActiveTab("overview");
    }
  }, [searchParams]);

  const handleTabChange = (tabId: string) => {
    setActiveTab(tabId);
    router.replace(`/${locale}/admin?tab=${tabId}`, { scroll: false });
  };

  if (!isHydrated || isLoading || !user || !user.roles?.includes("Admin")) {
    return (
      <div className="flex h-[70vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-[#6D4AE0]" />
      </div>
    );
  }

  return (
    <div className="w-full flex flex-col md:flex-row gap-8">
      {/* Sidebar Nav */}
      <aside className="w-full md:w-64 shrink-0">
        <div className="sticky top-24 rounded-2xl border border-[#26243A] bg-[#14131C] p-4 space-y-1.5">
          <h2 className="px-3 py-2 text-[11px] font-bold text-[#A09CB8] tracking-wider uppercase">
            {isVi ? "Quản trị" : isZh ? "管理后台" : "Admin"}
          </h2>
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13px] font-medium transition-colors cursor-pointer border ${
                  isActive
                    ? "bg-[#6D4AE0]/15 text-[#B7A4FF] font-semibold border-[#6D4AE0]/35"
                    : "border-transparent text-[#A09CB8] hover:text-[#ECEAF5] hover:bg-[#6D4AE0]/10"
                }`}
              >
                <Icon className={`size-4 ${isActive ? "text-[#B7A4FF]" : ""}`} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main View Area */}
      <main className="flex-1 min-w-0">
        {activeTab === "overview" && <OverviewTab />}
        {activeTab === "analytics" && <AnalyticsTab />}
        {activeTab === "games" && <GamesTab />}
        {activeTab === "orders" && <OrdersTab />}
        {activeTab === "users" && <UsersTab />}
        {activeTab === "revenue" && <RevenueTab />}
        {activeTab === "help" && <HelpTab />}
      </main>
    </div>
  );
}
