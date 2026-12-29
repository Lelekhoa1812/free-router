"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Check, Copy, type LucideIcon } from "lucide-react";

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  /** Accessible name, also shown as the tooltip. */
  label: string;
  icon: LucideIcon;
  variant?: "ghost" | "outline" | "primary" | "danger" | "stop";
  /** Where the tooltip opens; use "left" inside scrolling tables, "right" in a collapsed rail. */
  tip?: "top" | "bottom" | "left" | "right";
  iconClassName?: string;
  size?: number;
  badge?: ReactNode;
};

/** An icon-only control that stays named for keyboard, screen reader and pointer users. */
export function IconButton({ label, icon: Icon, variant = "ghost", tip = "top", className = "", iconClassName, size = 16, badge, type = "button", ...props }: IconButtonProps) {
  return (
    <button {...props} type={type} className={`ibtn ibtn-${variant} ${className}`} aria-label={label} data-tip={label} data-tip-side={tip}>
      <Icon size={size} className={iconClassName} aria-hidden="true" />
      {badge}
    </button>
  );
}

/** Copies text and confirms in place by turning into a tick. */
export function CopyButton({ value, label, tip, variant, size }: { value: string; label: string; tip?: IconButtonProps["tip"]; variant?: IconButtonProps["variant"]; size?: number }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  }
  return <IconButton label={copied ? "Copied" : label} icon={copied ? Check : Copy} tip={tip} variant={variant} size={size} onClick={() => void copy()} />;
}

/** A yes / no / unknown capability mark, named for screen readers. */
export function CapabilityMark({ value, name }: { value: string; name: string }) {
  const tone = value === "passed" ? "green" : value === "failed" ? "red" : value === "experimental" || value === "partial" ? "amber" : "none";
  const glyph = tone === "green" ? <Check size={13} aria-hidden="true" /> : tone === "none" ? <span aria-hidden="true" className="cap-dash" /> : <span aria-hidden="true" className="dot" />;
  return <span className={`cap-mark cap-${tone}`} role="img" aria-label={`${name}: ${value}`} title={`${name}: ${value}`}>{glyph}</span>;
}

/** Closes a dialog on Escape. */
export function useEscape(open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
}
