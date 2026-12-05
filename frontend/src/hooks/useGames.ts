import { useQuery } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { api, type ApiResponse } from "@/lib/api/client";
import type { GameListItem } from "@/components/game/GameCard";

export interface GameFilter {
  q?: string;
  categoryId?: string;
  tag?: string;
  minPrice?: number;
  maxPrice?: number;
  maxMinAge?: number;
  minRating?: number;
  featured?: boolean;
  hasDemo?: boolean;
  discounted?: boolean;
  sort?: string;
  page?: number;
  pageSize?: number;
  status?: string;
}

export function useGames(filter: GameFilter = {}, options?: { enabled?: boolean; staleTime?: number }) {
  const locale = useLocale();

  return useQuery({
    queryKey: ["games", filter, locale],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<{ items: GameListItem[]; page: number; pageSize: number; total: number }>>("/games", { params: { ...filter, locale } });
      return { games: data.data.items, meta: data.meta };
    },
    enabled: options?.enabled ?? true,
    staleTime: options?.staleTime ?? 1000 * 60 * 2,
  });
}

export function useGame(slug: string) {
  const locale = useLocale();

  return useQuery({
    queryKey: ["game", slug, locale],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Record<string, unknown>>>(`/games/${slug}`, { params: { locale } });
      return data.data;
    },
    enabled: !!slug,
    staleTime: 1000 * 60 * 5,
  });
}

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<{ id: string; name: string; slug: string }[]>>("/games/categories");
      return data.data;
    },
    staleTime: 1000 * 60 * 30,
  });
}

import { useAuthStore } from "@/lib/auth/store";

export function useLibrary(includeHidden = false) {
  const user = useAuthStore((s) => s.user);
  return useQuery({
    queryKey: ["library", user?.id, includeHidden],
    queryFn: async () => {
      if (!user) return [];
      const { data } = await api.get<ApiResponse<Record<string, unknown>[]>>("/library", {
        params: includeHidden ? { includeHidden: true } : undefined,
      });
      return data.data;
    },
    enabled: !!user,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 8000,
  });
}

export function useWishlist() {
  const user = useAuthStore((s) => s.user);
  return useQuery({
    queryKey: ["wishlist", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data } = await api.get<ApiResponse<GameListItem[]>>("/wishlist");
      return data.data;
    },
    enabled: !!user,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useOrders() {
  const user = useAuthStore((s) => s.user);
  return useQuery({
    queryKey: ["orders", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data } = await api.get<ApiResponse<Record<string, unknown>[]>>("/orders");
      return data.data;
    },
    enabled: !!user,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 15000,
  });
}

export function useAdminStats() {
  return useQuery({
    queryKey: ["admin-stats"],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Record<string, unknown>>>("/admin/dashboard/stats");
      return data.data;
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 15000,
  });
}

export function useTags() {
  return useQuery({
    queryKey: ["tags"],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<{ id: string; name: string; slug: string }[]>>("/games/tags");
      return data.data;
    },
    staleTime: 1000 * 60 * 30,
  });
}
