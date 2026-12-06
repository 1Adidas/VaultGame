"use client";

import { useLibrary, useWishlist } from "@/hooks/useGames";
import { useQueryClient } from "@tanstack/react-query";
import { formatPrice, resolveImageUrl } from "@/lib/utils";
import {
  LayoutGrid,
  List,
  MoreHorizontal,
  Trash2,
  ExternalLink,
  Heart,
  ShoppingBag,
  Loader2,
} from "lucide-react";
import Link from "next/link";
import { useLocale } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/lib/auth/store";
import { api, type ApiResponse } from "@/lib/api/client";
import { useToastStore } from "@/lib/toast/store";
import { QRPaymentModal } from "@/components/payment/QRPaymentModal";

type SortMode = "recent" | "az" | "priceAsc" | "discount";
type ViewMode = "grid" | "list";

export default function WishlistPage() {
  const locale = useLocale();
  const isVi = locale === "vi";
  const isZh = locale === "zh";
  const { data, isLoading, refetch } = useWishlist();
  const { data: libraryData } = useLibrary(true);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, isHydrated } = useAuthStore();
  const { success: toastSuccess, error: toastError } = useToastStore();

  const [sortBy, setSortBy] = useState<SortMode>("recent");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [buyingGameId, setBuyingGameId] = useState<string | null>(null);
  const [payOrderId, setPayOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (!isHydrated) return;
    if (!user) {
      router.replace(`/${locale}/login`);
    } else if (user.roles?.includes("Admin")) {
      router.replace(`/${locale}/admin`);
    }
  }, [user, isHydrated, locale, router]);

  useEffect(() => {
    if (!openMenuId) return;
    const close = () => setOpenMenuId(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuId]);

  const removeFromWishlist = async (gameId: string, title?: string) => {
    setOpenMenuId(null);
    try {
      await api.delete(`/wishlist/${gameId}`);
      await Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: ["wishlist"] }),
        refetch(),
      ]);
      toastSuccess(
        isVi
          ? `Đã xóa${title ? ` ${title}` : ""} khỏi danh sách ước.`
          : isZh
            ? `已从愿望单移除${title ? ` ${title}` : ""}。`
            : `Removed${title ? ` ${title}` : ""} from wishlist.`
      );
    } catch (error) {
      console.error("Failed to remove from wishlist", error);
      toastError(isVi ? "Không thể xóa khỏi danh sách ước." : "Failed to remove from wishlist.");
    }
  };

  const handleBuyNow = async (game: any) => {
    setOpenMenuId(null);
    if (!user) {
      router.push(`/${locale}/login`);
      return;
    }
    setBuyingGameId(game.id);
    try {
      const { data: res } = await api.post<ApiResponse<{ id: string; status: string }>>("/orders", {
        gameIds: [game.id],
      });
      if (res.data.status === "Paid") {
        await Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: ["library"], refetchType: "all" }),
          queryClient.invalidateQueries({ queryKey: ["orders"], refetchType: "all" }),
          queryClient.invalidateQueries({ queryKey: ["wishlist"] }),
          refetch(),
        ]);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("gv:refresh-notifications"));
        }
        toastSuccess(
          isVi
            ? `Đã thêm ${game.title} vào thư viện của bạn!`
            : isZh
              ? `已成功将 ${game.title} 添加到游戏库！`
              : `Added ${game.title} to your library!`
        );
      } else {
        setPayOrderId(res.data.id);
      }
    } catch (error: any) {
      const errMsg =
        error?.response?.data?.error?.message ||
        (isVi ? "Không thể tạo đơn hàng lúc này. Vui lòng thử lại." : "Could not create order. Please try again.");
      toastError(errMsg);
    } finally {
      setBuyingGameId(null);
    }
  };

  const items = data ?? [];
  const ownedGameIds = useMemo(() => {
    const list = Array.isArray(libraryData) ? libraryData : [];
    return new Set(list.map((item: any) => item.gameId));
  }, [libraryData]);

  const sortedItems = useMemo(() => {
    const arr = [...items];
    const activePrice = (g: any) =>
      typeof g.discountPrice === "number" && g.discountPrice < g.price ? g.discountPrice : g.price ?? 0;

    if (sortBy === "az") {
      arr.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === "priceAsc") {
      arr.sort((a, b) => activePrice(a) - activePrice(b));
    } else if (sortBy === "discount") {
      const pct = (g: any) =>
        typeof g.discountPrice === "number" && g.discountPrice < g.price && g.price > 0
          ? 1 - g.discountPrice / g.price
          : 0;
      arr.sort((a, b) => pct(b) - pct(a));
    }
    return arr;
  }, [items, sortBy]);

  if (!isHydrated || !user || isLoading || user.roles?.includes("Admin")) {
    return (
      <div className="w-full space-y-6 animate-pulse">
        <div className="space-y-2 border-b border-white/[0.08] pb-5">
          <div className="h-8 w-44 rounded bg-white/[0.06]" />
          <div className="h-4 w-72 rounded bg-white/[0.04]" />
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="space-y-2.5">
              <div className="aspect-video rounded-md bg-white/[0.05]" />
              <div className="h-4 w-2/3 rounded bg-white/[0.05]" />
              <div className="h-3 w-1/3 rounded bg-white/[0.04]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-7">
      {/* Epic-style Clean Header & Toolbar (matches Library) */}
      <header className="space-y-5 border-b border-white/[0.08] pb-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-[-0.02em]">
              {isVi ? "Danh sách ước" : isZh ? "愿望清单" : "Wishlist"}
            </h1>
            <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-xs font-medium text-zinc-300 font-mono tabular-nums">
              {items.length} {isVi ? "game" : isZh ? "款" : items.length === 1 ? "game" : "games"}
            </span>
          </div>
          <p className="text-sm text-zinc-400">
            {isVi
              ? "Theo dõi các tựa game yêu thích để nhận thông báo giảm giá."
              : isZh
                ? "关注心仪游戏，第一时间获取打折通知。"
                : "Track games to receive discount and update notifications."}
          </p>
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-4">
            {/* Sort Selector */}
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="wishlist-sort" className="text-zinc-400">
                {isVi ? "Sắp xếp:" : isZh ? "排序：" : "Sort by:"}
              </label>
              <select
                id="wishlist-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortMode)}
                className="bg-transparent text-xs font-medium text-zinc-100 outline-none cursor-pointer pr-1 py-1 rounded hover:text-white focus-visible:ring-1 focus-visible:ring-white/30"
              >
                <option value="recent" className="bg-[#0D111A] text-zinc-100">
                  {isVi ? "Mới thêm gần đây" : isZh ? "最近添加" : "Recently Added"}
                </option>
                <option value="az" className="bg-[#0D111A] text-zinc-100">
                  {isVi ? "Tên A – Z" : isZh ? "名称 A – Z" : "Alphabetical A – Z"}
                </option>
                <option value="priceAsc" className="bg-[#0D111A] text-zinc-100">
                  {isVi ? "Giá thấp đến cao" : isZh ? "价格从低到高" : "Price: Low to High"}
                </option>
                <option value="discount" className="bg-[#0D111A] text-zinc-100">
                  {isVi ? "Đang giảm giá" : isZh ? "折扣优先" : "Biggest Discount"}
                </option>
              </select>
            </div>

            {/* Grid / List View Switcher */}
            <div
              role="group"
              aria-label={isVi ? "Chế độ hiển thị" : isZh ? "视图切换" : "View mode"}
              className="flex items-center gap-1"
            >
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-pressed={viewMode === "grid"}
                aria-label={isVi ? "Dạng lưới" : isZh ? "网格视图" : "Grid view"}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  viewMode === "grid"
                    ? "text-white bg-white/[0.1]"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                }`}
              >
                <LayoutGrid className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-pressed={viewMode === "list"}
                aria-label={isVi ? "Dạng danh sách" : isZh ? "列表视图" : "List view"}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  viewMode === "list"
                    ? "text-white bg-white/[0.1]"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                }`}
              >
                <List className="size-4" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Empty State */}
      {items.length === 0 ? (
        <section className="py-16 max-w-md space-y-4">
          <h2 className="text-lg font-semibold text-white tracking-[-0.01em]">
            {isVi ? "Danh sách ước của bạn đang trống" : isZh ? "您的愿望单暂无游戏" : "Your wishlist is empty"}
          </h2>
          <p className="text-sm text-zinc-400 leading-relaxed">
            {isVi
              ? "Khám phá cửa hàng và nhấn biểu tượng trái tim để lưu lại những tựa game bạn muốn theo dõi giảm giá."
              : isZh
                ? "浏览游戏商城并点击“加入愿望单”，即可保存您关注的游戏。"
                : "Browse the storefront and save games you want to track for discounts."}
          </p>
          <div className="pt-2">
            <Link
              href={`/${locale}/games`}
              className="inline-flex h-10 items-center justify-center rounded-md bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white transition-colors"
            >
              {isVi ? "Khám phá cửa hàng" : isZh ? "浏览游戏商城" : "Browse Store"}
            </Link>
          </div>
        </section>
      ) : viewMode === "grid" ? (
        /* Borderless Grid View (matches Library) */
        <section className="grid grid-cols-1 gap-x-6 gap-y-9 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {sortedItems.map((game: any) => {
            const imageUrl = resolveImageUrl(game.primaryImageUrl);
            const isMenuOpen = openMenuId === game.id;
            const hasDiscount =
              typeof game.discountPrice === "number" && game.discountPrice < game.price;
            const discountPct =
              hasDiscount && game.price > 0
                ? Math.round((1 - game.discountPrice / game.price) * 100)
                : 0;
            const displayPrice = hasDiscount ? game.discountPrice : game.price;
            const isBuying = buyingGameId === game.id;
            const isOwned = ownedGameIds.has(game.id);

            return (
              <article key={game.id} className="flex flex-col">
                <div className="relative aspect-video w-full overflow-hidden rounded-md bg-zinc-900">
                  <Link
                    href={`/${locale}/game/${game.slug}`}
                    className="group/art block size-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                  >
                    {imageUrl ? (
                      <img
                        src={imageUrl}
                        referrerPolicy="no-referrer"
                        alt={game.title}
                        className="size-full object-cover object-center transition duration-200 ease-out group-hover/art:scale-[1.03] group-hover/art:brightness-110"
                      />
                    ) : (
                      <div className="flex size-full items-center justify-center text-xs text-zinc-500">
                        {game.title}
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 transition-opacity duration-200 group-hover/art:opacity-100 flex items-end px-3 pb-2.5">
                      <span className="text-xs font-medium text-white">
                        {isVi ? "Xem trang cửa hàng" : isZh ? "查看游戏详情" : "View in Store"}
                      </span>
                    </div>
                  </Link>

                  {discountPct > 0 && (
                    <span className="pointer-events-none absolute top-2.5 left-2.5 rounded px-1.5 py-0.5 text-[11px] font-bold font-mono tabular-nums bg-emerald-500 text-zinc-950 shadow">
                      -{discountPct}%
                    </span>
                  )}

                  {/* Quick Heart Toggle to remove from Wishlist */}
                  <button
                    type="button"
                    onClick={() => removeFromWishlist(game.id, game.title)}
                    aria-label={isVi ? `Bỏ thích ${game.title}` : `Remove ${game.title} from wishlist`}
                    title={isVi ? "Xóa khỏi danh sách ước" : "Remove from wishlist"}
                    className="absolute top-1.5 right-1.5 size-10 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-sm inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Heart className="size-4 fill-rose-500 text-rose-500" />
                  </button>
                </div>

                {/* Title + Price + Buy Action + ··· Overflow Menu */}
                <div className="mt-3 flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Link
                      href={`/${locale}/game/${game.slug}`}
                      className="block truncate text-sm font-semibold text-zinc-100 hover:text-white transition-colors"
                    >
                      {game.title}
                    </Link>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      {displayPrice === 0 ? (
                        <span className="font-semibold text-emerald-400">
                          {isVi ? "Miễn phí" : isZh ? "免费" : "Free"}
                        </span>
                      ) : (
                        <>
                          <span className="font-mono tabular-nums font-semibold text-zinc-100">
                            {formatPrice(displayPrice, game.currency)}
                          </span>
                          {hasDiscount ? (
                            <>
                              <span className="font-mono tabular-nums text-[11px] text-zinc-400 line-through">
                                {formatPrice(game.price, game.currency)}
                              </span>
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold font-mono text-emerald-400">
                                -{discountPct}%
                              </span>
                            </>
                          ) : (
                            <span className="text-[11px] text-zinc-400">
                              {isVi ? "Chưa giảm" : isZh ? "原价" : "No discount"}
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    <div className="pt-1">
                      {isOwned ? (
                        <Link
                          href={`/${locale}/library`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-500/15 border border-emerald-500/25 hover:bg-emerald-500/25 px-3 text-xs font-medium text-emerald-300 transition-colors"
                        >
                          <span>{isVi ? "Đã sở hữu · Mở thư viện" : isZh ? "已拥有 · 查看游戏库" : "Owned · In Library"}</span>
                        </Link>
                      ) : (
                        <button
                          type="button"
                          disabled={isBuying}
                          onClick={() => handleBuyNow(game)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-60 px-3 text-xs font-medium text-zinc-100 hover:text-white transition-colors cursor-pointer"
                        >
                          {isBuying ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <ShoppingBag className="size-3.5" />
                          )}
                          <span>
                            {displayPrice === 0
                              ? (isVi ? "Nhận miễn phí" : isZh ? "免费领取" : "Claim Free")
                              : (isVi ? "Mua ngay" : isZh ? "立即购买" : "Buy Now")}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* ··· Overflow Menu (40px tap target, consistent icons with Library) */}
                  <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setOpenMenuId(isMenuOpen ? null : game.id)}
                      aria-haspopup="menu"
                      aria-expanded={isMenuOpen}
                      aria-label={isVi ? `Tùy chọn cho ${game.title}` : `Options for ${game.title}`}
                      className="size-10 -mr-2 -mt-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08] inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <MoreHorizontal className="size-4" />
                    </button>

                    {isMenuOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 mt-1 w-52 rounded-lg border border-white/[0.1] bg-[#121622] py-1 shadow-xl z-30 text-xs"
                      >
                        {!isOwned && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={isBuying}
                            onClick={() => handleBuyNow(game)}
                            className="flex items-center gap-2 w-full px-3 py-2 text-left font-medium text-zinc-100 hover:bg-white/[0.07] transition-colors cursor-pointer"
                          >
                            <ShoppingBag className="size-3.5 text-zinc-400" />
                            <span>
                              {displayPrice === 0
                                ? (isVi ? "Nhận miễn phí" : isZh ? "免费领取" : "Claim Free")
                                : (isVi ? "Mua ngay" : isZh ? "立即购买" : "Buy Now")}
                            </span>
                          </button>
                        )}
                        <Link
                          role="menuitem"
                          href={`/${locale}/game/${game.slug}`}
                          onClick={() => setOpenMenuId(null)}
                          className="flex items-center gap-2 px-3 py-2 text-zinc-200 hover:bg-white/[0.07] hover:text-white transition-colors"
                        >
                          <ExternalLink className="size-3.5 text-zinc-400" />
                          <span>{isVi ? "Xem chi tiết game" : isZh ? "查看详情" : "View game details"}</span>
                        </Link>
                        <div className="my-1 border-t border-white/[0.07]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => removeFromWishlist(game.id, game.title)}
                          className="w-full flex items-center gap-2 px-3 py-2 text-left text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                          <span>{isVi ? "Xóa khỏi danh sách ước" : isZh ? "移出愿望单" : "Remove from wishlist"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      ) : (
        /* Clean List View (matches Library) */
        <section className="divide-y divide-white/[0.07]">
          {sortedItems.map((game: any) => {
            const imageUrl = resolveImageUrl(game.primaryImageUrl);
            const hasDiscount =
              typeof game.discountPrice === "number" && game.discountPrice < game.price;
            const discountPct =
              hasDiscount && game.price > 0
                ? Math.round((1 - game.discountPrice / game.price) * 100)
                : 0;
            const displayPrice = hasDiscount ? game.discountPrice : game.price;
            const isBuying = buyingGameId === game.id;
            const isOwned = ownedGameIds.has(game.id);

            return (
              <div
                key={game.id}
                className="flex flex-wrap items-center justify-between gap-4 py-3.5 hover:bg-white/[0.02] -mx-3 px-3 rounded-lg transition-colors"
              >
                <Link
                  href={`/${locale}/game/${game.slug}`}
                  className="flex items-center gap-4 min-w-0 flex-1"
                >
                  <div className="w-24 sm:w-28 aspect-video rounded bg-zinc-900 overflow-hidden shrink-0">
                    {imageUrl ? (
                      <img
                        src={imageUrl}
                        referrerPolicy="no-referrer"
                        alt={game.title}
                        className="size-full object-cover object-center"
                      />
                    ) : (
                      <div className="flex size-full items-center justify-center text-[10px] text-zinc-500">
                        {game.title}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold text-zinc-100 truncate hover:text-white">
                      {game.title}
                    </p>
                    <p className="text-xs text-zinc-400">
                      {game.categoryName || (isVi ? "Game PC" : "PC Game")}
                    </p>
                  </div>
                </Link>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right font-mono tabular-nums text-xs">
                    {displayPrice === 0 ? (
                      <span className="font-semibold text-emerald-400">
                        {isVi ? "Miễn phí" : "Free"}
                      </span>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-zinc-100">
                          {formatPrice(displayPrice, game.currency)}
                        </span>
                        {hasDiscount ? (
                          <>
                            <span className="text-[11px] text-zinc-400 line-through">
                              {formatPrice(game.price, game.currency)}
                            </span>
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                              -{discountPct}%
                            </span>
                          </>
                        ) : (
                          <span className="font-sans text-[11px] text-zinc-400">
                            {isVi ? "Chưa giảm" : "No discount"}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {isOwned ? (
                    <Link
                      href={`/${locale}/library`}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-emerald-500/15 border border-emerald-500/25 hover:bg-emerald-500/25 text-xs font-medium text-emerald-300 transition-colors"
                    >
                      <span>{isVi ? "Đã sở hữu · Mở thư viện" : isZh ? "已拥有 · 查看游戏库" : "Owned · In Library"}</span>
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={isBuying}
                      onClick={() => handleBuyNow(game)}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-60 text-xs font-medium text-white transition-colors cursor-pointer"
                    >
                      {isBuying ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <ShoppingBag className="size-3.5" />
                      )}
                      <span>
                        {displayPrice === 0
                          ? (isVi ? "Nhận miễn phí" : "Claim")
                          : (isVi ? "Mua ngay" : isZh ? "购买" : "Buy Now")}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => removeFromWishlist(game.id, game.title)}
                    aria-label={isVi ? `Xóa ${game.title} khỏi danh sách ước` : `Remove ${game.title}`}
                    title={isVi ? "Xóa khỏi danh sách ước" : "Remove"}
                    className="size-10 rounded-md text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 inline-flex items-center justify-center transition cursor-pointer"
                  >
                    <Heart className="size-4 fill-current" />
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {payOrderId && (
        <QRPaymentModal
          orderId={payOrderId}
          onClose={() => setPayOrderId(null)}
          onSuccess={async () => {
            setPayOrderId(null);
            await Promise.allSettled([
              queryClient.invalidateQueries({ queryKey: ["library"], refetchType: "all" }),
              queryClient.invalidateQueries({ queryKey: ["orders"], refetchType: "all" }),
              queryClient.invalidateQueries({ queryKey: ["wishlist"] }),
              refetch(),
            ]);
          }}
        />
      )}
    </div>
  );
}
