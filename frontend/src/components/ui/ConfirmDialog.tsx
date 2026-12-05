"use client";

import { useEffect } from "react";
import { useLocale } from "next-intl";
import { useConfirmStore } from "@/lib/confirm/store";
import { AlertTriangle, HelpCircle, X } from "lucide-react";

export function ConfirmDialog() {
  const { isOpen, options, close } = useConfirmStore();
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, close]);

  if (!isOpen || !options) return null;

  const title =
    options.title ||
    (isVi ? "Xác nhận thao tác" : isZh ? "确认操作" : "Confirm Action");
  const confirmText =
    options.confirmText ||
    (isVi ? "Xác nhận" : isZh ? "确认" : "Confirm");
  const cancelText =
    options.cancelText ||
    (isVi ? "Hủy" : isZh ? "取消" : "Cancel");

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in duration-150"
      onClick={() => close(false)}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0E131E] p-6 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`size-9 rounded-xl flex items-center justify-center border ${
                options.danger
                  ? "bg-rose-500/15 border-rose-500/30 text-rose-400"
                  : "bg-white/5 border-white/10 text-zinc-200"
              }`}
            >
              {options.danger ? (
                <AlertTriangle className="size-4" />
              ) : (
                <HelpCircle className="size-4" />
              )}
            </div>
            <h3 className="text-sm font-bold text-white">{title}</h3>
          </div>
          <button
            type="button"
            onClick={() => close(false)}
            className="rounded-lg p-1 text-zinc-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed whitespace-pre-line">
          {options.message}
        </p>

        <div className="flex justify-end gap-2.5 pt-2 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={() => close(false)}
            className="btn-secondary text-xs py-2 px-4 cursor-pointer"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={() => close(true)}
            className={`text-xs py-2 px-4 rounded-xl font-semibold transition cursor-pointer ${
              options.danger
                ? "bg-rose-600 hover:bg-rose-500 text-white"
                : "btn-primary"
            }`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

