"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6D4AE0] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0C0B12] disabled:opacity-50 disabled:pointer-events-none cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-[#6D4AE0] hover:bg-[#7D5CEB] text-white border border-[#6D4AE0] active:scale-[0.99]",
        outline:
          "border border-[#26243A] bg-[#14131C] text-[#A09CB8] hover:bg-[#6D4AE0]/15 hover:border-[#6D4AE0]/40 hover:text-[#ECEAF5]",
        ghost:
          "text-[#A09CB8] hover:bg-[#6D4AE0]/15 hover:text-[#ECEAF5]",
        danger:
          "bg-[#F0506E]/10 text-[#F0506E] border border-[#F0506E]/25 hover:bg-[#F0506E]/20 hover:border-[#F0506E]/40",
        success:
          "bg-[#34D399] hover:bg-[#34D399]/90 text-[#0C0B12] border border-[#34D399]/40 active:scale-[0.99]",
      },
      size: {
        default: "h-11 px-5 py-2",
        sm: "h-9 px-3.5 text-xs",
        lg: "h-12 px-7 text-base",
        icon: "size-10",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "flex h-11 w-full rounded-xl border border-[#26243A] bg-[#0C0B12] px-4 py-2.5 text-sm text-[#ECEAF5] placeholder:text-[#A09CB8]/70 transition-colors focus:border-[#6D4AE0] focus:outline-none focus:ring-1 focus:ring-[#6D4AE0]/40",
        className
      )}
      {...props}
    />
  );
}

export function Card({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-[#26243A] bg-[#14131C] p-5",
        className
      )}
      {...props}
    />
  );
}
