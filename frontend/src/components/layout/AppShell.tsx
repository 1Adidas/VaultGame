"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";

const FloatingAiDock = dynamic(
  () => import("@/components/ai/FloatingAiDock").then((m) => m.FloatingAiDock),
  { ssr: false }
);

function AppShellInner({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const searchParams = useSearchParams();
  const isLauncher = searchParams.get("launcher") === "1" || searchParams.get("launcher") === "true";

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

  return (
    <div className="min-h-screen bg-[#0C0B12] text-[#ECEAF5] flex flex-col selection:bg-[#6D4AE0]/30 selection:text-white">
      {/* 1. Left Gaming Rail / Sidebar */}
      <Suspense fallback={null}>
        <AppSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      </Suspense>

      {/* 2. Main Execution Stage (Offset for desktop sidebar) */}
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0 transition-all duration-300">
        {/* Top App Header with Live OmniSearch & Actions */}
        <Navbar onToggleSidebar={() => setSidebarOpen(true)} />

        {/* Expansive Main Content Canvas — symmetric padding aligned with sidebar */}
        <main className="flex-1 w-full px-5 sm:px-8 lg:px-10 py-8 min-w-0">
          {children}
        </main>

        {/* Platform Footer */}
        <Footer />
      </div>

      {/* 3. Floating AI Game Copilot */}
      <FloatingAiDock />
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
