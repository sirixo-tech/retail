import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary:
    "border border-transparent bg-accent-btn text-accent-ink shadow-xs hover:bg-accent-hover",
  secondary:
    "border border-line bg-surface text-ink shadow-2xs hover:bg-surface-muted",
  ghost:
    "border border-transparent bg-transparent text-muted hover:bg-surface-muted hover:text-ink",
  danger:
    "border border-transparent bg-danger text-white shadow-xs hover:opacity-95",
};

const sizes: Record<Size, string> = {
  sm: "h-8 rounded-xl px-3 text-[12px]",
  md: "h-9 rounded-xl px-4 text-[13px]",
  lg: "h-10 rounded-xl px-5 text-[13.5px]",
};

export function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
}) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-1.5 font-semibold transition duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}
