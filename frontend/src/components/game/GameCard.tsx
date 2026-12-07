"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { useLocale } from "next-intl";
import { formatPrice, resolveImageUrl } from "@/lib/utils";
import { Star, Gamepad2 } from "lucide-react";

export interface GameListItem {
  id: string;
  title: string;
  slug: string;
  shortDescription: string;
  price: number;
  discountPrice?: number;
  currency: string;
  avgRating: number;
  reviewCount?: number;
  primaryImageUrl?: string;
  categoryName: string;
  hasDemo?: boolean;
  downloadCount?: number;
  purchaseCount?: number;
}

export function GameCard({ game }: { game: GameListItem }) {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [game.primaryImageUrl]);

  const resolvedSrc = resolveImageUrl(game.primaryImageUrl);
  const isUnoptimized =
    resolvedSrc.includes("drive.google.com") ||
    resolvedSrc.includes("googleusercontent.com") ||
    resolvedSrc.includes("/uploads/");

  const hasDiscount = typeof game.discountPrice === "number" && game.discountPrice < game.price;
  const discountPercent = hasDiscount ? Math.round((1 - (game.discountPrice! / game.price)) * 100) : 0;

  return (
    <Link href={`/${locale}/game/${game.slug}`} className="group block focus:outline-none">
      <div className="surface-card rounded-2xl p-3 flex flex-col justify-between h-full transition-all duration-300 hover:border-white/20 hover:shadow-xl hover:shadow-black/50 hover:-translate-y-1">
        
        {/* Clean Media Container */}
        <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl bg-[#080B11]">
          {resolvedSrc && !imgError ? (
            <Image
              src={resolvedSrc}
              referrerPolicy="no-referrer"
              alt={game.title}
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 768px) 50vw, (max-width: 1024px) 33vw, 25vw"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              unoptimized={isUnoptimized}
              onError={() => setImgError(true)}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-zinc-900 text-zinc-600">
              <Gamepad2 className="size-8 opacity-30" />
            </div>
          )}

          {/* Minimal Badges */}
          {game.hasDemo && (
            <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-md bg-[#0C0B12]/90 px-2 py-0.5 text-xs font-semibold text-emerald-300 border border-white/15 shadow-sm">
              WebGL Demo
            </span>
          )}
          {hasDiscount && (
            <span className="pointer-events-none absolute top-2.5 right-2.5 rounded-md bg-rose-600 px-2 py-0.5 text-xs font-bold text-white shadow-sm tabular-nums">
              -{discountPercent}%
            </span>
          )}
        </div>

        {/* Content Hierarchy */}
        <div className="mt-3 flex flex-col flex-1 justify-between pt-1">
          <div>
            {/* Category & Rating Row */}
            {(game.categoryName || ((game.reviewCount ?? 0) >= 3 && game.avgRating > 0)) && (
              <div className="flex items-center justify-between text-[13px] text-[var(--gv-text-secondary)] mb-1.5">
                {game.categoryName ? (
                  <span className="font-medium truncate max-w-[150px]">
                    {game.categoryName}
                  </span>
                ) : <span />}

                {(game.reviewCount ?? 0) >= 3 && game.avgRating > 0 && (
                  <div className="flex items-center gap-1 text-[13px] font-semibold text-zinc-200 tabular-nums">
                    <Star className="size-3.5 fill-amber-400 text-amber-400" />
                    <span>{game.avgRating.toFixed(1)}</span>
                  </div>
                )}
              </div>
            )}

            {/* Game Title */}
            <h3 className="font-bold text-sm text-white line-clamp-1 group-hover:text-zinc-200 transition-colors">
              {game.title}
            </h3>
          </div>

          {/* Price */}
          <div className="mt-4 pt-3 border-t border-[var(--gv-border)] flex items-baseline justify-between">
            <div className="flex items-baseline gap-2 tabular-nums">
              {hasDiscount ? (
                <>
                  <span className="text-base font-bold text-[var(--gv-emerald)]">
                    {formatPrice(game.discountPrice!, game.currency)}
                  </span>
                  <span className="text-[13px] text-[var(--gv-text-secondary)] line-through">
                    {formatPrice(game.price, game.currency)}
                  </span>
                </>
              ) : game.price === 0 ? (
                <span className="text-base font-bold text-[var(--gv-emerald)]">
                  {isVi ? "Miễn phí" : isZh ? "免费" : "Free"}
                </span>
              ) : (
                <span className="text-base font-bold text-white">
                  {formatPrice(game.price, game.currency)}
                </span>
              )}
            </div>
            {(typeof game.purchaseCount === "number" && game.purchaseCount > 0) && (
              <span className="text-[13px] font-medium text-[var(--gv-text-secondary)] tabular-nums">
                {game.purchaseCount} {isVi ? "đã mua" : isZh ? "已购" : "sold"}
              </span>
            )}
          </div>
        </div>

      </div>
    </Link>
  );
}

export function GameGrid({ games }: { games: GameListItem[] }) {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";

  if (!games || games.length === 0) {
    return (
      <div className="rounded-2xl border border-white/[0.06] bg-[#0E131E]/40 p-16 text-center text-zinc-500">
        <Gamepad2 className="mx-auto size-10 opacity-30 mb-2" />
        <p className="text-sm">
          {isVi
            ? "Hiện chưa có tựa game nào trong danh mục này."
            : isZh
            ? "该分类下暂无游戏。"
            : "No games available in this category yet."}
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
      {games.map((g) => (
        <GameCard key={g.id} game={g} />
      ))}
    </div>
  );
}
