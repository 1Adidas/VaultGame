"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="vi" className="dark">
      <body className="min-h-screen bg-[#070A10] text-zinc-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-white/10 bg-[#0E131E] p-8 text-center space-y-4 shadow-2xl">
          <h1 className="text-xl font-black text-white">GameVault System Error</h1>
          <p className="text-sm text-zinc-400">
            {error?.message || "A critical application error occurred. Please reload the page."}
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => reset()}
              className="px-4 py-2 rounded-xl bg-white text-black text-xs font-bold hover:bg-zinc-200 transition cursor-pointer"
            >
              Reload
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}

