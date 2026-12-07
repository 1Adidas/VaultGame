"use client";

import { useState } from "react";
import { formatPrice, formatDateTime } from "@/lib/utils";
import { Copy, Check, ChevronDown } from "lucide-react";

export const REFUND_METHOD_OPTIONS = [
  { value: "Chuyển Khoản", label: "Chuyển khoản ngân hàng" },
  { value: "Manual", label: "Thủ công" },
];

export interface AdminOrderItem {
  gameTitle: string;
  unitPrice: number;
  lineTotal: number;
}

export interface OrderCancellationRequestItem {
  id: string;
  status: string;
  reason: string;
  adminNote?: string | null;
  refundMethod?: string | null;
  refundReference?: string | null;
  createdAt: string;
  reviewedAt?: string | null;
  refundedAt?: string | null;
  refundBankName?: string | null;
  refundAccountNumber?: string | null;
  refundAccountHolder?: string | null;
  evidenceImageUrl?: string | null;
  refundReceiptImageUrl?: string | null;
  source?: string;
  gameId?: string | null;
  refundAmount?: number | null;
}

export interface AdminOrder {
  id: string;
  orderCode: string;
  buyerEmail: string;
  buyerFullName: string;
  totalAmount: number;
  status: string;
  createdAt: string;
  items: AdminOrderItem[];
  cancelReason?: string | null;
  adminNote?: string | null;
  completedAt?: string | null;
  refundMethod?: string | null;
  refundReference?: string | null;
  refundedAt?: string | null;
  cancellationRequests?: OrderCancellationRequestItem[] | null;
  downloadUsageSummary?: string | null;
  playTimeMinutes?: number;
  isOverdueRefund?: boolean;
  refundReceiptImageUrl?: string | null;
}

export interface LatePaymentItem {
  id: string;
  orderId: string;
  orderCode: string;
  buyerEmail: string;
  buyerFullName: string;
  transactionId: string;
  amount: number;
  orderAmount: number;
  providerPaidAt: string;
  receivedAt: string;
  status: string;
  reason: string;
  adminNote?: string | null;
  reviewedAt?: string | null;
}

export type RefundModalOrder = {
  id: string;
  code: string;
  buyerFullName: string;
  buyerEmail: string;
  totalAmount: number;
  refundAmount?: number;
  source?: string;
  latestReqStatus?: string;
  createdAt: string;
  items: { gameTitle: string; lineTotal?: number }[];
  refundMethod?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountHolder?: string;
};

export function OrderSummaryBlock({ order }: { order: RefundModalOrder }) {
  return (
    <div className="rounded-xl bg-[#0A0D14] px-3.5 py-3 space-y-1.5 text-xs">
      <div className="flex items-start justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Khách hàng</span>
        <span className="text-zinc-100 text-right truncate">
          {order.buyerFullName} <span className="text-zinc-400">({order.buyerEmail})</span>
        </span>
      </div>
      <div className="flex items-start justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Trò chơi</span>
        <span className="text-zinc-100 text-right truncate">
          {order.items.map((i) => i.gameTitle).join(", ") || "—"}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Ngày mua</span>
        <span className="font-mono tabular-nums text-zinc-200">{formatDateTime(order.createdAt)}</span>
      </div>
      <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-white/[0.06]">
        <span className="text-zinc-300 font-medium">Số tiền hoàn</span>
        <span className="font-mono tabular-nums text-sm font-bold text-white">
          {formatPrice(order.refundAmount ?? order.totalAmount)}
        </span>
      </div>
    </div>
  );
}

export function RefundBankCard({
  bankName,
  accountNumber,
  accountHolder,
}: {
  bankName?: string;
  accountNumber?: string;
  accountHolder?: string;
}) {
  const [copied, setCopied] = useState(false);
  if (!bankName && !accountNumber && !accountHolder) return null;

  return (
    <div className="rounded-xl bg-[#0A0D14] px-3.5 py-3 space-y-1.5 text-xs">
      <div className="flex items-center justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Ngân hàng</span>
        <span className="text-zinc-100 font-medium text-right">{bankName || "—"}</span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Số tài khoản</span>
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono tabular-nums text-white font-semibold truncate">
            {accountNumber || "—"}
          </span>
          {accountNumber && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(accountNumber);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1800);
              }}
              title="Sao chép số tài khoản"
              aria-label="Sao chép số tài khoản"
              className="size-6 inline-flex items-center justify-center rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 transition cursor-pointer shrink-0"
            >
              {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
            </button>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-zinc-400 shrink-0">Chủ tài khoản</span>
        <span className="text-zinc-100 font-medium text-right whitespace-nowrap truncate">
          {accountHolder || "—"}
        </span>
      </div>
    </div>
  );
}

export function DarkSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        className="w-full h-9 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0A0D14] px-3 text-xs text-white hover:border-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/20 transition cursor-pointer"
      >
        <span className="truncate">{current?.label}</span>
        <ChevronDown className={`size-3.5 text-zinc-400 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full rounded-lg border border-white/10 bg-[#121826] py-1 shadow-2xl">
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition cursor-pointer ${
                  active ? "bg-white/[0.08] text-white font-medium" : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <span>{opt.label}</span>
                {active && <Check className="size-3.5 text-emerald-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
