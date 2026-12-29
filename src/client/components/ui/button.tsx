import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "default" | "selected";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  children: ReactNode;
}

const base =
  "inline-flex items-center justify-center gap-2 rounded-md border px-3 py-1.5 text-sm transition-colors disabled:opacity-50 disabled:pointer-events-none";

const variants: Record<Variant, string> = {
  default:
    "border-border bg-surface text-ink hover:bg-surface-raised",
  selected:
    "border-accent bg-accent text-accent-ink hover:bg-accent",
};

export function Button({ variant = "default", className, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={`${base} ${variants[variant]} ${className ?? ""}`}
      {...props}
    />
  );
}
