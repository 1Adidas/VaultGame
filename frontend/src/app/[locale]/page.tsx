"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useLocale } from "next-intl";
import { useGames, useCategories } from "@/hooks/useGames";
import { GameGrid, type GameListItem } from "@/components/game/GameCard";
import { formatPrice, resolveImageUrl } from "@/lib/utils";
import {
  Play,
  Pause,
  ArrowRight,
  ChevronRight,
  ChevronLeft,
  Trophy,
  Star,
  Tag,
  Info,
} from "lucide-react";

function buildFactualSummary(
  game: GameListItem,
  isVi: boolean,
  isZh: boolean,
  demoText: string
): string {
  if (game.shortDescription?.trim()) return game.shortDescription.trim();
  const parts: string[] = [];
  const genre = game.categoryName?.split(",")[0]?.trim();
  if (genre) parts.push(genre);
  if (game.hasDemo) parts.push(demoText);
  if ((game.downloadCount ?? 0) > 0) {
    parts.push(
      isVi
        ? `${game.downloadCount} lượt tải`
        : isZh
          ? `${game.downloadCount} 次下载`
          : `${game.downloadCount} downloads`
    );
  }
  return parts.join(" · ");
}

export default function HomePage() {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";

  // Data Queries
  const { data: featuredData, isLoading: isFeaturedLoading } = useGames({ featured: true, pageSize: 6 });
  const { data: discountedGamesData } = useGames({ discounted: true, pageSize: 6 });
  const { data: newReleasesData, isLoading: isNewReleasesLoading } = useGames({ sort: "newest", pageSize: 6 });
  const { data: topRatedData } = useGames({ sort: "rating", pageSize: 12 });
  const { data: demoGamesData, isLoading: isDemoLoading } = useGames({ hasDemo: true, pageSize: 4 });
  const { data: categories } = useCategories();

  // Hero Carousel State & Auto-play Configuration
  const HERO_AUTOPLAY_INTERVAL = 6000;
  const [activeHeroIndex, setActiveHeroIndex] = useState(0);
  const [rotationKey, setRotationKey] = useState(0);
  const [isHoverPaused, setIsHoverPaused] = useState(false);
  const [isUserPaused, setIsUserPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const isPaused = isHoverPaused || isUserPaused || prefersReducedMotion;

  const heroGames: GameListItem[] =
    featuredData?.games && featuredData.games.length > 0
      ? featuredData.games.slice(0, 5)
      : newReleasesData?.games?.slice(0, 5) ?? [];

  const currentHero = heroGames[activeHeroIndex] ?? heroGames[0];

  const progressBarRef = useRef<HTMLDivElement>(null);

  // Smooth, frame-accurate progress bar animation & slide rotation
  useEffect(() => {
    if (heroGames.length <= 1) return;

    const barEl = progressBarRef.current;
    let animationFrameId: number;
    let startTime: number | null = null;
    let elapsedBeforePause = 0;

    const step = (timestamp: number) => {
      if (isPaused) {
        startTime = null;
        animationFrameId = requestAnimationFrame(step);
        return;
      }

      if (startTime === null) {
        startTime = timestamp - elapsedBeforePause;
      }

      const elapsed = timestamp - startTime;
      elapsedBeforePause = elapsed;
      const progress = Math.min(elapsed / HERO_AUTOPLAY_INTERVAL, 1);

      if (barEl) {
        barEl.style.transform = `scaleX(${progress})`;
      }

      if (progress < 1) {
        animationFrameId = requestAnimationFrame(step);
      } else {
        setActiveHeroIndex((prev) => (prev + 1) % heroGames.length);
        setRotationKey((k) => k + 1);
      }
    };

    animationFrameId = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(animationFrameId);
      if (barEl) {
        barEl.style.transform = "scaleX(0)";
      }
    };
  }, [activeHeroIndex, isPaused, heroGames.length]);

  // Keep active index in bounds if heroGames change dynamically
  useEffect(() => {
    if (heroGames.length > 0 && activeHeroIndex >= heroGames.length) {
      setActiveHeroIndex(0);
    }
  }, [heroGames.length, activeHeroIndex]);

  const nextHero = () => {
    if (heroGames.length <= 1) return;
    setActiveHeroIndex((prev) => (prev + 1) % heroGames.length);
    setRotationKey((k) => k + 1);
  };

  const prevHero = () => {
    if (heroGames.length <= 1) return;
    setActiveHeroIndex((prev) => (prev - 1 + heroGames.length) % heroGames.length);
    setRotationKey((k) => k + 1);
  };

  const selectHero = (idx: number) => {
    if (idx === activeHeroIndex) return;
    setActiveHeroIndex(idx);
    setRotationKey((k) => k + 1);
  };

  // Deduplicate games across sections so each title appears at most once on the page
  const heroIds = new Set(heroGames.map((g) => g.id));

  const topDeals: GameListItem[] = [...(discountedGamesData?.games ?? [])]
    .filter(
      (g) =>
        !heroIds.has(g.id) &&
        typeof g.discountPrice === "number" &&
        g.discountPrice < g.price &&
        g.price > 0
    )
    .sort((a, b) => {
      const pctA = (a.price - (a.discountPrice ?? a.price)) / a.price;
      const pctB = (b.price - (b.discountPrice ?? b.price)) / b.price;
      return pctB - pctA;
    })
    .slice(0, 4);
  const showDealsPanel = topDeals.length >= 2;
  const dealIds = new Set((showDealsPanel ? topDeals : []).map((g) => g.id));

  const webGlGames = (demoGamesData?.games ?? []).filter(
    (g) => !heroIds.has(g.id) && !dealIds.has(g.id)
  );
  const webGlIds = new Set(webGlGames.map((g) => g.id));

  const newReleaseGames = (newReleasesData?.games ?? [])
    .filter((g) => !heroIds.has(g.id) && !dealIds.has(g.id) && !webGlIds.has(g.id))
    .slice(0, 4);

  // Top Rated Leaderboard: only rated games, ranked by Bayesian weighted average (m=3, C=3.5) with deterministic tie-breakers
  const leaderboardGames = (topRatedData?.games ?? [])
    .filter((g) => (g.reviewCount ?? 0) > 0 && g.avgRating > 0)
    .sort((a, b) => {
      const m = 3;
      const C = 3.5;
      const va = a.reviewCount ?? 0;
      const vb = b.reviewCount ?? 0;
      const scoreA = (va * a.avgRating + m * C) / (va + m);
      const scoreB = (vb * b.avgRating + m * C) / (vb + m);
      if (Math.abs(scoreB - scoreA) > 1e-6) return scoreB - scoreA;
      if (vb !== va) return vb - va;
      const popA = (a.purchaseCount ?? 0) + (a.downloadCount ?? 0);
      const popB = (b.purchaseCount ?? 0) + (b.downloadCount ?? 0);
      if (popB !== popA) return popB - popA;
      return a.title.localeCompare(b.title);
    })
    .slice(0, 5);

  return (
    <div className="space-y-16 pb-20">

      {/* =========================================================================
          1. ULTRA-WIDE CINEMATIC HERO SHOWCASE & LIVE QUEUE (SMOOTH SLIDER)
      ========================================================================= */}
      {currentHero ? (
        <div className="relative group/hero">
          <section
            aria-label={isVi ? "Trò chơi nổi bật" : isZh ? "精选游戏" : "Featured games"}
            className="relative overflow-hidden rounded-3xl border border-[var(--gv-border)] bg-[var(--gv-bg-surface)]"
          >
            {/* Clean Single-Brand Purple Progress Bar (GPU-composited) */}
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--gv-border)] z-30 overflow-hidden pointer-events-none">
              <div
                ref={progressBarRef}
                style={{ transform: "scaleX(0)", transformOrigin: "left center" }}
                className="h-full w-full bg-[var(--gv-violet)] will-change-transform"
              />
            </div>

            {/* Artwork Stage (Left 8 cols focus) */}
            <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
              {heroGames.map((game, idx) => {
                if (!game.primaryImageUrl) return null;

                let offset = (idx - activeHeroIndex + heroGames.length) % heroGames.length;
                if (offset > heroGames.length / 2) offset -= heroGames.length;

                let slideClass = "translate-x-full opacity-0 pointer-events-none scale-105";
                if (offset === 0) {
                  slideClass = "translate-x-0 opacity-100 scale-100 z-10";
                } else if (offset === -1 || offset < 0) {
                  slideClass = "-translate-x-full opacity-0 pointer-events-none scale-95";
                }

                return (
                  <div
                    key={game.id}
                    className={`absolute inset-0 transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${slideClass}`}
                  >
                    <img
                      src={resolveImageUrl(game.primaryImageUrl)}
                      referrerPolicy="no-referrer"
                      alt={game.title}
                      className="size-full object-cover object-[50%_20%]"
                      onError={(e) => {
                        (e.currentTarget as HTMLElement).style.display = "none";
                      }}
                    />
                    {/* Contrast masks for full-bleed legibility */}
                    <div className="absolute inset-0 bg-gradient-to-r from-[#070A10]/95 via-[#070A10]/70 via-50% to-[#070A10]/45" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#070A10]/95 via-[#070A10]/35 to-transparent h-48 bottom-0 top-auto" />
                  </div>
                );
              })}
            </div>

            {/* Main Stage Grid: Hero Spotlight + Live Queue */}
            <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 min-h-[480px] lg:min-h-[540px]">

              {/* Left 8 Columns: Hero Feature Details */}
              <div
                key={`${currentHero.id}-${rotationKey}`}
                className="lg:col-span-8 p-6 sm:p-10 md:p-12 flex flex-col justify-end space-y-4 relative z-10"
              >

                {/* Two concise pill badges */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-white/[0.1] border border-white/[0.14] px-2.5 py-1 text-xs font-medium text-zinc-100">
                    {currentHero.categoryName?.split(",")[0]?.trim() || (isVi ? "Đề cử" : "Featured")}
                  </span>
                  {currentHero.hasDemo && (
                    <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                      {isVi ? "Chơi thử WebGL" : isZh ? "WebGL 试玩" : "WebGL demo"}
                    </span>
                  )}
                </div>

                {/* Title */}
                <h1 className="text-4xl sm:text-5xl lg:text-6xl font-normal text-white uppercase tracking-wider leading-[1.05] drop-shadow-[0_12px_28px_rgba(0,0,0,0.9)] font-gaming">
                  {currentHero.title}
                </h1>

                {/* Factual Pitch (no generic AI ad copy) */}
                {(() => {
                  const heroDesc = buildFactualSummary(
                    currentHero,
                    isVi,
                    isZh,
                    isVi ? "Hỗ trợ chơi thử trực tiếp trên trình duyệt" : "Instant browser demo"
                  );
                  return heroDesc ? (
                    <p className="text-sm md:text-base text-zinc-200 font-normal leading-relaxed line-clamp-2 max-w-xl">
                      {heroDesc}
                    </p>
                  ) : null;
                })()}

                {/* Price & Unified CTA Cluster */}
                <div className="pt-2 flex flex-wrap items-center gap-4">
                  <div className="min-w-[140px] shrink-0 flex items-center">
                    {typeof currentHero.discountPrice === "number" && currentHero.discountPrice < currentHero.price ? (
                      <div className="flex items-baseline gap-2.5 tabular-nums">
                        <span className="text-2xl sm:text-3xl font-bold text-[var(--gv-emerald)]">
                          {formatPrice(currentHero.discountPrice, currentHero.currency)}
                        </span>
                        <span className="text-[13px] text-zinc-300 line-through">
                          {formatPrice(currentHero.price, currentHero.currency)}
                        </span>
                      </div>
                    ) : currentHero.price === 0 ? (
                      <span className="text-2xl sm:text-3xl font-bold text-[var(--gv-emerald)] tabular-nums">
                        {isVi ? "Miễn phí" : isZh ? "免费" : "Free"}
                      </span>
                    ) : (
                      <span className="text-2xl sm:text-3xl font-bold text-white tabular-nums">
                        {formatPrice(currentHero.price, currentHero.currency)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {currentHero.hasDemo ? (
                      <Link
                        href={`/${locale}/game/${currentHero.slug}?autoplay=demo`}
                        className="inline-flex h-11 px-6 items-center justify-center gap-2 rounded-lg bg-[#6D4AE0] text-white font-semibold text-[13px] hover:bg-[#7D5CEB] transition active:scale-[0.98]"
                      >
                        <Play className="size-3.5 fill-current" />
                        <span>{isVi ? "Chơi thử WebGL" : isZh ? "立即试玩 WebGL" : "Play WebGL demo"}</span>
                      </Link>
                    ) : (
                      <Link
                        href={`/${locale}/game/${currentHero.slug}`}
                        className="inline-flex h-11 px-6 items-center justify-center gap-2 rounded-lg bg-[#6D4AE0] text-white font-semibold text-[13px] hover:bg-[#7D5CEB] transition active:scale-[0.98]"
                      >
                        <span>{isVi ? "Khám phá game" : isZh ? "探索游戏" : "Explore game"}</span>
                        <ArrowRight className="size-3.5" />
                      </Link>
                    )}

                    <Link
                      href={`/${locale}/game/${currentHero.slug}`}
                      className="inline-flex h-11 px-5 items-center justify-center gap-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] text-white font-medium text-[13px] transition active:scale-[0.98]"
                    >
                      <span>{isVi ? "Xem chi tiết" : isZh ? "查看详情" : "View details"}</span>
                      <ArrowRight className="size-3.5" />
                    </Link>

                    <div className="flex items-center gap-1.5 ml-1 shrink-0">
                      <button
                        type="button"
                        onClick={prevHero}
                        aria-label={isVi ? "Game trước" : isZh ? "上一个游戏" : "Previous game"}
                        title={isVi ? "Game trước" : "Previous"}
                        className="size-9 rounded-lg bg-white/[0.08] hover:bg-white/[0.18] border border-white/10 text-white flex items-center justify-center transition active:scale-95 cursor-pointer"
                      >
                        <ChevronLeft className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsUserPaused((p) => !p)}
                        aria-label={
                          isUserPaused
                            ? (isVi ? "Tiếp tục tự động chuyển" : isZh ? "恢复轮播" : "Resume slideshow")
                            : (isVi ? "Tạm dừng tự động chuyển" : isZh ? "暂停轮播" : "Pause slideshow")
                        }
                        aria-pressed={isUserPaused}
                        title={isUserPaused ? (isVi ? "Tiếp tục" : "Resume") : (isVi ? "Tạm dừng" : "Pause")}
                        className="size-9 rounded-lg bg-white/[0.08] hover:bg-white/[0.18] border border-white/10 text-white flex items-center justify-center transition active:scale-95 cursor-pointer"
                      >
                        {isUserPaused ? <Play className="size-3.5 fill-current" /> : <Pause className="size-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={nextHero}
                        aria-label={isVi ? "Game tiếp theo" : isZh ? "下一个游戏" : "Next game"}
                        title={isVi ? "Game tiếp theo" : "Next"}
                        className="size-9 rounded-lg bg-white/[0.08] hover:bg-white/[0.18] border border-white/10 text-white flex items-center justify-center transition active:scale-95 cursor-pointer"
                      >
                        <ChevronRight className="size-4" />
                      </button>
                    </div>
                  </div>
                </div>

              </div>

              {/* Right 4 Columns: Translucent Queue Rail centered vertically */}
              <div
                className="lg:col-span-4 p-6 lg:p-7 flex flex-col justify-center border-t lg:border-t-0 lg:border-l border-white/10 bg-[#0C0B12]/75 backdrop-blur-md relative z-10"
                onMouseEnter={() => setIsHoverPaused(true)}
                onMouseLeave={() => setIsHoverPaused(false)}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--gv-text-secondary)]">
                      {isVi ? "Danh sách nổi bật" : isZh ? "轮播队列" : "Featured queue"}
                    </span>
                    <span className="text-[13px] tabular-nums text-[var(--gv-text-secondary)]">
                      {activeHeroIndex + 1} / {heroGames.length}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {heroGames.map((g, idx) => {
                      const isCurrent = idx === activeHeroIndex;
                      const qGenre = g.categoryName?.split(",")[0]?.trim();
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => selectHero(idx)}
                          aria-current={isCurrent ? "true" : undefined}
                          className={`group relative w-full p-2.5 rounded-xl border text-left transition-colors duration-200 flex items-center gap-3 cursor-pointer select-none ${isCurrent
                              ? "bg-[var(--gv-violet)]/15 border-[var(--gv-violet)]/40"
                              : "bg-[var(--gv-bg-deep)]/70 border-[var(--gv-border)] hover:bg-[var(--gv-violet)]/10 hover:border-[var(--gv-violet)]/25"
                            }`}
                        >
                          <span className={`text-[13px] font-semibold shrink-0 tabular-nums ${isCurrent ? "text-[var(--gv-violet-bright)]" : "text-[var(--gv-text-secondary)] group-hover:text-[var(--gv-text)]"}`}>
                            0{idx + 1}
                          </span>

                          <div className="w-16 aspect-video rounded-md overflow-hidden bg-[var(--gv-bg-deep)] shrink-0 border border-[var(--gv-border)]">
                            {g.primaryImageUrl ? (
                              <img
                                src={resolveImageUrl(g.primaryImageUrl)}
                                referrerPolicy="no-referrer"
                                alt={g.title}
                                className="size-full object-cover object-center group-hover:scale-105 transition-transform duration-300"
                                onError={(e) => {
                                  (e.currentTarget as HTMLElement).style.display = "none";
                                }}
                              />
                            ) : null}
                          </div>

                          <div className="flex-1 min-w-0">
                            <p className={`text-[13px] font-semibold truncate transition-colors ${isCurrent ? "text-[var(--gv-violet-bright)]" : "text-[var(--gv-text)] group-hover:text-white"}`}>
                              {g.title}
                            </p>
                            {qGenre && (
                              <span className="text-[13px] text-[var(--gv-text-secondary)] block truncate mt-0.5">
                                {qGenre}
                              </span>
                            )}
                          </div>

                          <span className="text-[13px] tabular-nums font-bold text-[var(--gv-text)] shrink-0">
                            {g.price === 0
                              ? (isVi ? "Miễn phí" : "Free")
                              : formatPrice(g.discountPrice ?? g.price, g.currency)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

            </div>
          </section>
        </div>
      ) : (isFeaturedLoading || isNewReleasesLoading) ? (
        <div
          aria-busy="true"
          aria-label={isVi ? "Đang tải trò chơi nổi bật" : "Loading featured games"}
          className="rounded-3xl border border-[var(--gv-border)] bg-[var(--gv-bg-surface)] min-h-[480px] lg:min-h-[540px] animate-pulse"
        />
      ) : null}

      {/* =========================================================================
          2. BENTO STOREFRONT ARCHITECTURE: TOP DEALS + TOP 5 LEADERBOARD
      ========================================================================= */}
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--gv-border)] pb-4">
          <div>
            <h2 className="text-2xl md:text-3xl font-bold text-white tracking-tight">
              {showDealsPanel
                ? (isVi ? "Ưu đãi nổi bật" : isZh ? "精选特惠" : "Featured deals")
                : (isVi ? "Bảng xếp hạng đánh giá" : isZh ? "好评风云榜" : "Top rated games")}
            </h2>
            <p className="text-sm text-[var(--gv-text-secondary)] mt-1">
              {showDealsPanel
                ? (isVi
                    ? "Các tựa game giảm giá và xếp hạng đánh giá từ người chơi."
                    : isZh
                      ? "折扣游戏与玩家评分排行榜。"
                      : "Discounted titles alongside player-rated rankings.")
                : (isVi
                    ? "Xếp hạng dựa trên điểm đánh giá từ người chơi."
                    : isZh
                      ? "基于玩家评分的排行榜。"
                      : "Ranked by weighted player reviews.")}
            </p>
          </div>
          <Link
            href={`/${locale}/games`}
            className="group text-[13px] font-medium text-[var(--gv-violet-bright)] hover:text-white flex items-center gap-1 transition-colors px-3 py-1.5 rounded-full hover:bg-[var(--gv-violet)]/15"
          >
            <span>{isVi ? "Xem toàn bộ kho game" : isZh ? "查看全部" : "Explore catalog"}</span>
            <ChevronRight className="size-3.5 group-hover:translate-x-0.5 transition-transform" />
          </Link>
        </div>

        {/* Bento Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">

          {/* Compact Top Deals Bento Panel (8 Cols, shown only when >= 2 discounted games) */}
          {showDealsPanel && (
            <div className="lg:col-span-8 rounded-2xl border border-[var(--gv-border)] bg-[var(--gv-bg-surface)] p-5 flex flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--gv-border)] pb-3.5 mb-4">
                <div className="flex items-center gap-2 min-w-0">
                  <Tag className="size-4 text-[var(--gv-rose)] shrink-0" />
                  <h3 className="text-sm font-bold text-[var(--gv-text)] tracking-tight truncate">
                    {isVi ? "Giảm giá nhiều nhất" : isZh ? "超值特惠" : "Biggest discounts"}
                  </h3>
                </div>
                <Link
                  href={`/${locale}/games?discounted=true`}
                  className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--gv-violet-bright)] hover:text-white shrink-0 transition-colors"
                >
                  <span>{isVi ? "Xem tất cả" : isZh ? "查看全部" : "View all"}</span>
                  <ChevronRight className="size-3.5" />
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {topDeals.map((game) => {
                  const discountPct = Math.round((1 - game.discountPrice! / game.price) * 100);
                  const primaryGenre = game.categoryName?.split(",")[0]?.trim();

                  return (
                    <Link
                      key={game.id}
                      href={`/${locale}/game/${game.slug}`}
                      className="group flex items-center gap-3.5 p-2.5 rounded-xl border border-[var(--gv-border)] bg-[var(--gv-bg-deep)]/60 hover:bg-[var(--gv-bg-elevated)] hover:border-[var(--gv-border-hover)] transition-all"
                    >
                      <div className="relative w-28 sm:w-32 aspect-video rounded-lg overflow-hidden bg-[var(--gv-bg-deep)] shrink-0 border border-[var(--gv-border)]">
                        {game.primaryImageUrl && (
                          <img
                            src={resolveImageUrl(game.primaryImageUrl)}
                            referrerPolicy="no-referrer"
                            alt={game.title}
                            className="size-full object-cover object-center group-hover:scale-105 transition-transform duration-300"
                            onError={(e) => {
                              (e.currentTarget as HTMLElement).style.display = "none";
                            }}
                          />
                        )}
                        <span className="absolute top-1.5 right-1.5 rounded bg-rose-600 px-1.5 py-0.5 text-xs font-bold text-white shadow-sm tabular-nums">
                          -{discountPct}%
                        </span>
                      </div>

                      <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                        <div>
                          <p className="text-sm font-semibold text-[var(--gv-text)] truncate group-hover:text-white transition-colors">
                            {game.title}
                          </p>
                          {(primaryGenre || game.hasDemo) && (
                            <div className="flex items-center gap-2 mt-0.5 text-[13px] text-[var(--gv-text-secondary)]">
                              {primaryGenre && <span className="truncate">{primaryGenre}</span>}
                              {game.hasDemo && (
                                <span className="text-[var(--gv-emerald)] font-medium shrink-0">
                                  {primaryGenre ? "· WebGL" : "WebGL"}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex items-baseline gap-2 tabular-nums">
                          <span className="text-sm font-bold text-[var(--gv-emerald)]">
                            {formatPrice(game.discountPrice!, game.currency)}
                          </span>
                          <span className="text-[13px] text-[var(--gv-text-secondary)] line-through">
                            {formatPrice(game.price, game.currency)}
                          </span>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bento Top Rated Leaderboard Column */}
          <div className={`${showDealsPanel ? "lg:col-span-4" : "lg:col-span-12"} rounded-2xl border border-[var(--gv-border)] bg-[var(--gv-bg-surface)] p-5 flex flex-col`}>
            <div className="flex items-center justify-between gap-2 border-b border-[var(--gv-border)] pb-3.5 mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <Trophy className="size-4 text-[var(--gv-amber)] shrink-0" />
                <h3 className="text-sm font-bold text-[var(--gv-text)] tracking-tight truncate">
                  {isVi ? "Bảng xếp hạng đánh giá" : isZh ? "好评风云榜" : "Top rated games"}
                </h3>
                <div className="group/info relative inline-flex items-center">
                  <button
                    type="button"
                    aria-label={isVi ? "Cách tính xếp hạng" : "Ranking methodology"}
                    aria-describedby="leaderboard-methodology"
                    className="inline-flex items-center text-[var(--gv-text-secondary)] hover:text-[var(--gv-text)] cursor-help rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gv-violet)]"
                  >
                    <Info className="size-3.5" />
                  </button>
                  <span
                    id="leaderboard-methodology"
                    role="tooltip"
                    className="pointer-events-none opacity-0 group-hover/info:opacity-100 group-focus-within/info:opacity-100 transition-opacity absolute left-1/2 -translate-x-1/2 top-6 z-30 w-64 rounded-lg border border-[var(--gv-border)] bg-[var(--gv-bg-surface)] p-2.5 text-xs font-normal text-[var(--gv-text)] shadow-xl leading-relaxed"
                  >
                    {isVi
                      ? "Chỉ xếp hạng game đã có đánh giá. Điểm được tính có trọng số (ưu tiên từ 3 đánh giá); khi hòa điểm sẽ xét số lượt đánh giá và lượt tải."
                      : isZh
                        ? "仅展示已评分游戏。按加权评分排序（优先 3 条以上评价）；同分时按评价数与下载量排序。"
                        : "Only reviewed games are ranked using a weighted score (3+ reviews favored); ties broken by review count and downloads."}
                  </span>
                </div>
              </div>
              <Link
                href={`/${locale}/games?sort=rating`}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--gv-violet-bright)] hover:text-white shrink-0 transition-colors"
              >
                <span>{isVi ? "Xem đầy đủ" : isZh ? "查看全部" : "View all"}</span>
                <ChevronRight className="size-3.5" />
              </Link>
            </div>

            {leaderboardGames.length === 0 ? (
              <div className="py-8 text-center space-y-1.5">
                <p className="text-[13px] font-medium text-[var(--gv-text)]">
                  {isVi ? "Chưa đủ dữ liệu xếp hạng" : isZh ? "暂无足够评分数据" : "Not enough rating data"}
                </p>
                <p className="text-[13px] text-[var(--gv-text-secondary)]">
                  {isVi
                    ? "Bảng xếp hạng sẽ hiển thị khi có trò chơi được người chơi đánh giá."
                    : isZh
                      ? "玩家评分后将显示排行榜。"
                      : "Rankings will appear once players submit reviews."}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                {leaderboardGames.map((game, index) => {
                  const rankColors = [
                    "bg-amber-400 text-black", // #1 Gold
                    "bg-zinc-300 text-black",  // #2 Silver
                    "bg-amber-700 text-white", // #3 Bronze
                    "bg-white/10 text-zinc-300", // #4
                    "bg-white/10 text-zinc-300", // #5
                  ];
                  const primaryGenre = game.categoryName?.split(",")[0]?.trim();
                  const reviews = game.reviewCount ?? 0;

                  return (
                    <Link
                      key={game.id}
                      href={`/${locale}/game/${game.slug}`}
                      className="group flex items-center gap-3 p-2 -mx-2 min-h-[60px] rounded-xl border border-transparent hover:border-white/[0.08] hover:bg-white/[0.06] transition cursor-pointer"
                    >
                      {/* Rank Badge */}
                      <span className={`size-6 rounded-lg font-black text-xs flex items-center justify-center shrink-0 ${rankColors[index] || "bg-white/10 text-zinc-300"}`}>
                        {index + 1}
                      </span>

                      {/* 16:9 Thumbnail preserving cover art framing */}
                      <div className="w-16 aspect-video rounded-md overflow-hidden bg-zinc-900 shrink-0 border border-white/10">
                        {game.primaryImageUrl && (
                          <img
                            src={resolveImageUrl(game.primaryImageUrl)}
                            referrerPolicy="no-referrer"
                            alt={game.title}
                            className="size-full object-cover object-center group-hover:scale-105 transition-transform"
                            onError={(e) => {
                              (e.currentTarget as HTMLElement).style.display = "none";
                            }}
                          />
                        )}
                      </div>

                      {/* Details: Title + Primary Genre (equal row height) */}
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] font-semibold text-[var(--gv-text)] truncate group-hover:text-white transition-colors">
                          {game.title}
                        </p>
                        {primaryGenre && (
                          <span className="text-[13px] text-[var(--gv-text-secondary)] block truncate">
                            {primaryGenre}
                          </span>
                        )}
                      </div>

                      {/* Rating & Review Count */}
                      <div className="text-right shrink-0 space-y-0.5">
                        <div className="inline-flex items-center justify-end gap-1 text-[13px] font-bold text-[var(--gv-amber)] tabular-nums">
                          <Star className="size-3.5 fill-amber-400" />
                          <span>{game.avgRating.toFixed(1)}</span>
                        </div>
                        <span className="text-[13px] text-[var(--gv-text-secondary)] block tabular-nums">
                          {isVi
                            ? `${reviews} đánh giá`
                            : isZh
                              ? `${reviews} 条评价`
                              : `${reviews} ${reviews === 1 ? "review" : "reviews"}`}
                          {reviews < 3 && (
                            <span className="text-[var(--gv-text-secondary)]">
                              {isVi ? " · Chưa đủ đánh giá" : isZh ? " · 评价不足" : " · Under 3 reviews"}
                            </span>
                          )}
                        </span>
                      </div>

                      <ChevronRight className="size-3.5 text-[var(--gv-text-secondary)] group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

        </div>
      </section>

      {/* =========================================================================
          3. INSTANT WEBGL DEMO ARENA (CHƠI THỬ TRỰC TIẾP TRÊN TRÌNH DUYỆT)
      ========================================================================= */}
      {(isDemoLoading || webGlGames.length > 0) && (
        <section className="relative overflow-hidden rounded-3xl border border-emerald-500/20 bg-gradient-to-br from-[#081515] via-[var(--gv-bg-deep)] to-[var(--gv-bg-surface)] p-6 sm:p-10">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 border-b border-[var(--gv-border)] pb-6 mb-8">
            <div className="space-y-1.5 max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                {isVi ? "Chơi thử trực tiếp trên trình duyệt" : isZh ? "浏览器即时试玩" : "Playable browser demos"}
              </h2>
              <p className="text-[13px] sm:text-sm text-[var(--gv-text-secondary)] leading-relaxed">
                {isVi
                  ? "Khởi chạy bản chơi thử 3D ngay trên trình duyệt, không cần cài đặt."
                  : isZh
                    ? "直接在浏览器中体验 3D 游戏试玩，免下载安装。"
                    : "Launch interactive 3D gameplay directly in your browser without installing."}
              </p>
            </div>

            <Link
              href={`/${locale}/games?hasDemo=true`}
              className="inline-flex h-10 px-5 items-center justify-center rounded-lg border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 font-semibold text-[13px] transition active:scale-[0.98]"
            >
              {isVi ? "Xem tất cả bản demo →" : isZh ? "浏览全部试玩 →" : "Browse all demos →"}
            </Link>
          </div>

          {isDemoLoading ? (
            <div className="p-8 text-center text-[var(--gv-text-secondary)] text-[13px]">
              {isVi ? "Đang tải danh sách game có WebGL Demo..." : "Loading WebGL demos..."}
            </div>
          ) : (
            <GameGrid games={webGlGames} />
          )}
        </section>
      )}

      {/* =========================================================================
          4. NEW ARRIVALS (MỚI PHÁT HÀNH)
      ========================================================================= */}
      {newReleaseGames.length > 0 && (
        <section className="space-y-6">
          <div className="flex items-end justify-between border-b border-[var(--gv-border)] pb-4">
            <div>
              <h2 className="text-2xl md:text-3xl font-bold text-white tracking-tight">
                {isVi ? "Mới phát hành" : isZh ? "最新上架" : "New releases"}
              </h2>
              <p className="text-[13px] text-[var(--gv-text-secondary)] mt-1">
                {isVi
                  ? "Các tựa game vừa được thêm vào cửa hàng."
                  : isZh
                    ? "近期上架的正版游戏。"
                    : "Titles recently added to the store."}
              </p>
            </div>
            <Link
              href={`/${locale}/games?sort=newest`}
              className="group text-[13px] font-medium text-[var(--gv-violet-bright)] hover:text-white flex items-center gap-1 transition-colors px-3 py-1.5 rounded-full hover:bg-[var(--gv-violet)]/15"
            >
              <span>{isVi ? "Xem tất cả" : isZh ? "查看全部新品" : "View all"}</span>
              <ChevronRight className="size-3.5 group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </div>

          <GameGrid games={newReleaseGames} />
        </section>
      )}

      {/* =========================================================================
          5. BROWSE BY GENRE CAPSULES (KHÁM PHÁ THEO THỂ LOẠI)
      ========================================================================= */}
      {categories && categories.length > 0 && (
        <section className="space-y-6">
          <div className="flex items-end justify-between border-b border-[var(--gv-border)] pb-4">
            <div>
              <h2 className="text-2xl md:text-3xl font-bold text-white tracking-tight">
                {isVi ? "Khám phá theo thể loại" : isZh ? "按类型探索" : "Browse by genre"}
              </h2>
            </div>
            <Link
              href={`/${locale}/games`}
              className="group text-[13px] font-medium text-[var(--gv-violet-bright)] hover:text-white flex items-center gap-1 transition-colors px-3 py-1.5 rounded-full hover:bg-[var(--gv-violet)]/15"
            >
              <span>{isVi ? "Xem cửa hàng" : "Go to store"}</span>
              <ChevronRight className="size-3.5 group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
            {categories.map((cat) => (
              <Link
                key={cat.id}
                href={`/${locale}/games?categoryId=${cat.id}`}
                className="group relative overflow-hidden px-4 py-4 rounded-2xl bg-[var(--gv-bg-surface)] hover:bg-[var(--gv-bg-elevated)] border border-[var(--gv-border)] hover:border-[var(--gv-border-hover)] transition-all text-left flex items-center justify-between gap-2 min-h-[72px] active:scale-[0.98]"
              >
                <span className="text-sm font-semibold text-[var(--gv-text)] group-hover:text-white transition-colors truncate">
                  {cat.name}
                </span>
                <ChevronRight className="size-4 text-[var(--gv-text-secondary)] group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* =========================================================================
          6. PLATFORM QUALITY PILLARS & GUARANTEES
      ========================================================================= */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4">
        <div className="p-5 rounded-2xl bg-[var(--gv-bg-surface)] border border-[var(--gv-border)] space-y-2">
          <h3 className="text-sm font-bold text-[var(--gv-text)]">
            {isVi ? "Bản quyền chính hãng" : isZh ? "正版官方授权" : "Genuine digital license"}
          </h3>
          <p className="text-[13px] text-[var(--gv-text-secondary)] leading-relaxed">
            {isVi
              ? "Phân phối bản quyền kỹ thuật số trực tiếp từ nhà phát triển."
              : isZh
                ? "直接由游戏开发商分发正版数字版权。"
                : "Digital distribution directly from developers and verified publishers."}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[var(--gv-bg-surface)] border border-[var(--gv-border)] space-y-2">
          <h3 className="text-sm font-bold text-[var(--gv-text)]">
            {isVi ? "Thanh toán VietQR tự động" : isZh ? "VietQR 自动支付" : "Automated VietQR checkout"}
          </h3>
          <p className="text-[13px] text-[var(--gv-text-secondary)] leading-relaxed">
            {isVi
              ? "Quét mã QR ngân hàng, kích hoạt game ngay vào thư viện cá nhân."
              : isZh
                ? "扫描银行二维码，支付后立即入库。"
                : "Scan banking QR to activate games to your library automatically."}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[var(--gv-bg-surface)] border border-[var(--gv-border)] space-y-2">
          <h3 className="text-sm font-bold text-[var(--gv-text)]">
            {isVi ? "Tải lại không giới hạn" : isZh ? "无限次重新下载" : "Unlimited re-downloads"}
          </h3>
          <p className="text-[13px] text-[var(--gv-text-secondary)] leading-relaxed">
            {isVi
              ? "Game đã mua gắn với tài khoản của bạn để tải lại trên mọi máy."
              : isZh
                ? "已购游戏绑定账户，支持多设备重新下载。"
                : "Purchased titles stay in your account for re-downloading anytime."}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[var(--gv-bg-surface)] border border-[var(--gv-border)] space-y-2">
          <h3 className="text-sm font-bold text-[var(--gv-text)]">
            {isVi ? "Hoàn tiền khi game bị gỡ" : isZh ? "下架退款保障" : "Refund if title is removed"}
          </h3>
          <p className="text-[13px] text-[var(--gv-text-secondary)] leading-relaxed">
            {isVi
              ? "Hỗ trợ hoàn tiền minh bạch nếu trò chơi bị thu hồi hoặc ngừng phân phối."
              : isZh
                ? "若游戏下架或撤销授权，提供透明退款流程。"
                : "Transparent refund support if a title is revoked or removed."}
          </p>
        </div>
      </section>

    </div>
  );
}
