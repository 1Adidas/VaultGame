"use client";

import { useEffect } from "react";
import { useLocale } from "next-intl";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AlertTriangle, RotateCw } from "lucide-react";

export default function LocaleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";

  useEffect(() => {
    console.error("Unhandled route error:", error);
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4">
      <div className="size-16 rounded-2xl border border-rose-500/20 bg-rose-500/10 flex items-center justify-center text-rose-400 mb-4">
        <AlertTriangle className="size-8" />
      </div>
      <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
        {isVi
          ? "Đã xảy ra sự cố không mong muốn"
          : isZh
            ? "页面加载出现意外异常"
            : "Something went wrong"}
      </h1>
      <p className="text-zinc-400 text-sm mt-2 max-w-md">
        {isVi
          ? "Hệ thống gặp lỗi tạm thời khi hiển thị trang này. Bạn có thể thử tải lại hoặc quay về Trang chủ."
          : isZh
            ? "渲染此页面时发生临时错误，您可以尝试重新加载或返回首页。"
            : "An unexpected error occurred while rendering this page. You can retry or return home."}
      </p>
      <div className="flex items-center gap-3 mt-6">
        <Button
          type="button"
          onClick={() => reset()}
          className="bg-violet-650 hover:bg-violet-600 text-white font-semibold flex items-center gap-2"
        >
          <RotateCw className="size-4" />
          <span>{isVi ? "Thử lại" : isZh ? "重试" : "Try Again"}</span>
        </Button>
        <Link href={`/${locale}`}>
          <Button variant="outline" className="border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10">
            {isVi ? "Quay lại Trang chủ" : isZh ? "返回首页" : "Back to Home"}
          </Button>
        </Link>
      </div>
    </div>
  );
}

