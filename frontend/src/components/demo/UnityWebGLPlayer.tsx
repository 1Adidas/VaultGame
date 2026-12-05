"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { ExternalLink } from "lucide-react";

function normalizeDemoSrc(buildUrl: string): string {
  const localBackendMatch = buildUrl.match(/^https?:\/\/(?:localhost|127\.0\.0\.1):5000(\/uploads\/.*)$/i);
  if (localBackendMatch) {
    return localBackendMatch[1];
  }
  if (typeof window !== "undefined") {
    const sameHostMatch = buildUrl.match(/^https?:\/\/([^/:]+):5000(\/uploads\/.*)$/i);
    if (sameHostMatch && sameHostMatch[1].toLowerCase() === window.location.hostname.toLowerCase()) {
      return sameHostMatch[2];
    }
  }
  if (buildUrl.startsWith("/uploads/")) {
    return buildUrl;
  }
  if (buildUrl.startsWith("http")) {
    return buildUrl;
  }
  const normalized = buildUrl.startsWith("/") ? buildUrl : `/${buildUrl}`;
  return `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000"}${normalized}`;
}

export function UnityWebGLPlayer({ buildUrl }: { buildUrl: string }) {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";
  const src = normalizeDemoSrc(buildUrl);
  const [insecureOriginWarning, setInsecureOriginWarning] = useState(false);
  const [notCrossOriginIsolated, setNotCrossOriginIsolated] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      if (!window.isSecureContext) {
        setInsecureOriginWarning(true);
      }
      if (!window.crossOriginIsolated) {
        setNotCrossOriginIsolated(true);
      }
    }
  }, []);

  return (
    <div className="space-y-2 w-full">
      {insecureOriginWarning && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          {isVi
            ? <>Lưu ý: Trình duyệt chỉ bật Cross-Origin Isolation / SharedArrayBuffer (bắt buộc với Godot 4 đa luồng) khi truy cập qua <code>http://localhost:3000</code> hoặc <code>HTTPS</code>.</>
            : isZh
              ? <>注意：浏览器仅在通过 <code>http://localhost:3000</code> 或 <code>HTTPS</code> 访问时才会启用多线程 Godot 4 所需的 Cross-Origin Isolation / SharedArrayBuffer。</>
              : <>Note: Browsers only enable Cross-Origin Isolation / SharedArrayBuffer (required for multi-threaded Godot 4) via <code>http://localhost:3000</code> or <code>HTTPS</code>.</>}
        </div>
      )}
      {!insecureOriginWarning && notCrossOriginIsolated && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <span>
            {isVi
              ? <>Trình duyệt chưa kích hoạt chế độ <code>crossOriginIsolated</code> cho khung nhúng (có thể do điều hướng SPA). Bấm tải lại trang hoặc mở ở tab riêng nếu màn hình game bị đen.</>
              : isZh
                ? <>浏览器尚未为当前内嵌窗口启用 <code>crossOriginIsolated</code>（可能因单页路由跳转所致）。如遇黑屏请点击刷新页面或在新标签页打开。</>
                : <>Browser has not activated <code>crossOriginIsolated</code> for this frame yet (often after SPA navigation). Reload the page or open in a new tab if the game stays black.</>}
          </span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded bg-amber-400/20 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-400/30 transition cursor-pointer"
          >
            {isVi ? "Tải lại trang" : isZh ? "刷新页面" : "Reload Page"}
          </button>
        </div>
      )}
      <div className="flex justify-end">
        <a
          href={src}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:text-white hover:bg-white/[0.08] transition"
        >
          <ExternalLink className="size-3" />
          <span>{isVi ? "Mở trong tab riêng" : isZh ? "在新标签页打开" : "Open in new tab"}</span>
        </a>
      </div>
      <div className="aspect-[16/10] overflow-hidden rounded-xl border border-zinc-700 bg-black w-full">
        <iframe
          src={src}
          className="h-full w-full border-0"
          allow="cross-origin-isolated; autoplay; fullscreen; gamepad; clipboard-read; clipboard-write"
          allowFullScreen
          title="Game Demo"
        />
      </div>
    </div>
  );
}
