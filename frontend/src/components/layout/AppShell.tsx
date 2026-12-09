"use client";

import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import dynamic from "next/dynamic";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { useAuthStore } from "@/lib/auth/store";

const FloatingAiDock = dynamic(
  () => import("@/components/ai/FloatingAiDock").then((m) => m.FloatingAiDock),
  { ssr: false }
);

function AppShellInner({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const locale = useLocale();
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const isLauncher = searchParams.get("launcher") === "1" || searchParams.get("launcher") === "true";

  useEffect(() => {
    setMounted(true);
  }, []);

  const isAdmin = mounted && Boolean(user?.roles?.includes("Admin"));
  const isOwnProfileRoute =
    pathname === `/${locale}/profile` && !searchParams.get("id");
  const isAllowedAdminRoute =
    pathname === `/${locale}/admin` ||
    pathname.startsWith(`/${locale}/admin/`) ||
    pathname.startsWith(`/${locale}/game/`) ||
    isOwnProfileRoute;

  useEffect(() => {
    if (isAdmin && !isLauncher && !isAllowedAdminRoute) {
      router.replace(`/${locale}/admin`);
    }
  }, [isAdmin, isLauncher, isAllowedAdminRoute, locale, router]);

  const hideSidebar = isAdmin;

  // Dedicated distraction-free layout for Launcher OAuth / Handshake
  if (isLauncher) {
    return (
      <div className="min-h-screen bg-[#0C0B12] text-[#ECEAF5] flex flex-col justify-center items-center selection:bg-[#6D4AE0]/30 selection:text-white relative overflow-hidden">
        <main className="w-full max-w-lg mx-auto px-4 py-8 relative z-10">
          {children}
        </main>
      </div>
    );
  }

  // Prevent flashing storefront pages while redirecting Admin straight to /admin
  if (isAdmin && !isAllowedAdminRoute) {
    return <div className="min-h-screen bg-[#0C0B12]" />;
  }

  return (
    <div className="min-h-screen bg-[#0C0B12] text-[#ECEAF5] flex flex-col selection:bg-[#6D4AE0]/30 selection:text-white">
      {/* 1. Left Gaming Rail / Sidebar (Hidden for Admin) */}
      {!hideSidebar && (
        <Suspense fallback={null}>
          <AppSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        </Suspense>
      )}

      {/* 2. Main Execution Stage (Offset for desktop sidebar) */}
      <div className={`flex-1 flex flex-col min-w-0 transition-all duration-300 ${hideSidebar ? "" : "lg:pl-64"}`}>
        {/* Top App Header with Live OmniSearch & Actions */}
        <Navbar
          onToggleSidebar={() => setSidebarOpen(true)}
          hideSidebarToggle={hideSidebar}
        />

        {/* Expansive Main Content Canvas — symmetric padding aligned with sidebar */}
        <main className="flex-1 w-full px-5 sm:px-8 lg:px-10 py-8 min-w-0">
          {children}
        </main>

        {/* Platform Footer (Hidden for Admin to prevent storefront navigation) */}
        {!isAdmin && <Footer />}
      </div>

      {/* 3. Floating AI Game Copilot (Hidden for Admin) */}
      {!isAdmin && <FloatingAiDock />}
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#070A10]" />}>
      <AppShellInner>{children}</AppShellInner>
    </Suspense>
  );
}
