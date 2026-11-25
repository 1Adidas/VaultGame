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
      <div className="min-h-screen bg-[#070A10] text-zinc-100 flex flex-col justify-center items-center selection:bg-cyan-500/30 selection:text-white relative overflow-hidden">
        {/* Ambient subtle gaming glow */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[650px] h-[360px] bg-cyan-500/5 rounded-full blur-[130px] pointer-events-none" />
        <div className="absolute bottom-1/4 left-1/2 -translate-x-1/2 translate-y-1/2 w-[550px] h-[320px] bg-violet-600/5 rounded-full blur-[110px] pointer-events-none" />

        <main className="w-full max-w-lg mx-auto px-4 py-8 relative z-10">
          {children}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070A10] text-zinc-100 flex flex-col selection:bg-cyan-500/30 selection:text-white">
      {/* 1. Left Gaming Rail / Sidebar */}
      <Suspense fallback={null}>
        <AppSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      </Suspense>

      {/* 2. Main Execution Stage (Offset for desktop sidebar) */}
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0 transition-all duration-300">
        {/* Top App Header with Live OmniSearch & Actions */}
        <Navbar onToggleSidebar={() => setSidebarOpen(true)} />

        {/* Expansive Main Content Canvas */}
        <main className="flex-1 w-full max-w-[1720px] mx-auto px-4 sm:px-8 py-8 min-w-0">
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
