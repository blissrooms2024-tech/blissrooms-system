"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The page pieces every role shares (docs/RULES.md 第 15 条) — the management pages are the
 * standard: a plain page title (no emoji) with an optional count and one line under it, white
 * cards with the soft shadow, and pill switches for picking one of a few things.
 */

/** A white card, the same as the home page sections (the `.card` class in globals.css). */
export const CARD = "card";

/** The title at the top of a page: "账单 3", a short line under it, and a button on the right. */
export function PageTitle({ title, count, subtitle, action }: { title: ReactNode; count?: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold text-gray-900">
          {title}
          {count !== undefined && count !== null && <span className="ml-1.5 text-sm font-normal text-gray-400">{count}</span>}
        </h1>
        {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

/** A card's own heading row (same as the home sections): title left, an action right. */
export function CardTitle({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex min-h-6 items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-gray-900">{title}</h2>
        {sub && <p className="text-xs text-gray-500">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

/** Pick one of a few (e.g. which contract) — the pill row the 楼盘 tabs use; scrolls sideways on a phone. */
export function PillSwitch<K extends string>({ items, value, onChange, label }: { items: { key: K; label: ReactNode }[]; value: K | null; onChange: (k: K) => void; label?: string }) {
  const bar = useRef<HTMLElement>(null);
  // The picked one is always in sight, even when the row scrolls sideways on a phone.
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [value]);
  return (
    <nav ref={bar} aria-label={label} className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
      {items.map((it) => {
        const on = it.key === value;
        return (
          <button
            key={it.key}
            type="button"
            aria-current={on ? "true" : undefined}
            onClick={() => onChange(it.key)}
            className={`flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[13px] font-medium transition-colors ${on ? "bg-brand text-white" : "bg-white text-gray-700 shadow-sm hover:bg-gray-50"}`}
          >
            {it.label}
          </button>
        );
      })}
    </nav>
  );
}

/** Loading / empty / error states, in the same card. */
export function PageNote({ tone = "muted", children }: { tone?: "muted" | "error"; children: ReactNode }) {
  return <div className={`${CARD} text-sm ${tone === "error" ? "text-rose-600" : "text-gray-500"}`}>{children}</div>;
}
