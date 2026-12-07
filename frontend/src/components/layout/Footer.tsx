"use client";

import { useLocale } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheck, Zap, RotateCcw } from "lucide-react";
import { useAuthStore } from "@/lib/auth/store";

export function Footer() {
  const locale = useLocale();
  usePathname();
  const user = useAuthStore((s) => s.user);
  const isAdmin = Boolean(user?.roles?.includes("Admin"));
  const isVi = locale === "vi";
  const isZh = locale === "zh";

  return (
    <footer className="w-full border-t border-[var(--gv-border)] bg-[var(--gv-bg-deep)] mt-auto">
      <div className="w-full px-5 sm:px-8 lg:px-10 py-14">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-10 mb-12">
          
          {/* Brand & Commercial Intro */}
          <div className="space-y-3 col-span-2 md:col-span-1">
            <Link href={`/${locale}`} className="text-base font-bold text-white tracking-tight">
              Game Vault
            </Link>
            <p className="text-[13px] text-[var(--gv-text-secondary)] leading-relaxed max-w-xs">
              {isVi
                ? "Cửa hàng trò chơi bản quyền chọn lọc, chơi thử trực tiếp trên trình duyệt và nhận game ngay vào thư viện."
                : isZh
                ? "精选正版数字游戏商店，支持浏览器直接试玩并即时入库。"
                : "Curated digital game store with instant browser demos and immediate library delivery."}
            </p>
          </div>

          {/* Quick Links */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
              {isVi ? "Cửa hàng" : isZh ? "游戏商城" : "Storefront"}
            </h4>
            <ul className="space-y-2 text-[13px] text-[var(--gv-text-secondary)]">
              <li><Link href={`/${locale}`} className="hover:text-white transition-colors">{isVi ? "Trang chủ" : isZh ? "首页" : "Home"}</Link></li>
              <li><Link href={`/${locale}/games`} className="hover:text-white transition-colors">{isVi ? "Tất cả trò chơi" : isZh ? "所有游戏" : "Browse All"}</Link></li>
              <li><Link href={`/${locale}/games?discounted=true`} className="hover:text-white transition-colors">{isVi ? "Ưu đãi giảm giá" : isZh ? "特惠促销" : "Special Deals"}</Link></li>
            </ul>
          </div>

          {/* Member Links */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
              {isAdmin
                ? (isVi ? "Quản trị" : isZh ? "管理中心" : "Administration")
                : (isVi ? "Tài khoản" : isZh ? "用户中心" : "Account")}
            </h4>
            <ul className="space-y-2 text-[13px] text-[var(--gv-text-secondary)]">
              {isAdmin ? (
                <li><Link href={`/${locale}/admin`} className="hover:text-white transition-colors">{isVi ? "Bảng quản trị" : isZh ? "管理控制台" : "Admin Dashboard"}</Link></li>
              ) : (
                <>
                  <li><Link href={`/${locale}/library`} className="hover:text-white transition-colors">{isVi ? "Thư viện game" : isZh ? "我的游戏库" : "My Library"}</Link></li>
                  <li><Link href={`/${locale}/orders`} className="hover:text-white transition-colors">{isVi ? "Lịch sử mua hàng" : isZh ? "购买记录" : "Order History"}</Link></li>
                  <li><Link href={`/${locale}/wishlist`} className="hover:text-white transition-colors">{isVi ? "Danh sách yêu thích" : isZh ? "愿望单" : "Wishlist"}</Link></li>
                </>
              )}
            </ul>
          </div>

          {/* Commercial Standards & Trust */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
              {isVi ? "Cam kết" : isZh ? "服务保障" : "Guarantees"}
            </h4>
            <div className="space-y-2 text-[13px] text-[var(--gv-text-secondary)]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-3.5 text-zinc-300 flex-shrink-0" />
                <span>{isVi ? "Bản quyền chính hãng" : isZh ? "正版数字授权" : "Genuine digital license"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Zap className="size-3.5 text-zinc-300 flex-shrink-0" />
                <span>{isVi ? "Kích hoạt tức thì qua VietQR" : isZh ? "VietQR 即时入库" : "Instant VietQR activation"}</span>
              </div>
              <div className="flex items-center gap-2">
                <RotateCcw className="size-3.5 text-zinc-300 flex-shrink-0" />
                <span>{isVi ? "Hoàn tiền khi game bị gỡ" : isZh ? "下架退款保障" : "Refund if title is removed"}</span>
              </div>
            </div>
          </div>

        </div>

        {/* Commercial Bottom Legal Credits */}
        <div className="flex flex-col sm:flex-row items-center justify-between border-t border-[var(--gv-border)] pt-8 text-[13px] text-[var(--gv-text-secondary)] gap-4">
          <p>© 2026 Game Vault. {isVi ? "Tất cả các quyền được bảo lưu." : isZh ? "版权所有，保留一切权利。" : "All rights reserved."}</p>
          <div className="flex items-center gap-6">
            <Link href={`/${locale}/support/terms`} className="hover:text-white transition-colors">
              {isVi ? "Điều khoản dịch vụ" : isZh ? "服务条款" : "Terms of Service"}
            </Link>
            <span>•</span>
            <Link href={`/${locale}/support/privacy`} className="hover:text-white transition-colors">
              {isVi ? "Chính sách bảo mật" : isZh ? "隐私政策" : "Privacy Policy"}
            </Link>
            <span>•</span>
            <Link href={`/${locale}/support/refund`} className="hover:text-white transition-colors">
              {isVi ? "Chính sách hoàn tiền" : isZh ? "退款政策" : "Refund Policy"}
            </Link>
          </div>
        </div>

      </div>
    </footer>
  );
}
