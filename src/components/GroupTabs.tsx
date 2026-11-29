"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { MenuItem } from "@/lib/menus";
import { useLanguage } from "./LanguageProvider";
import { navMeta, plainLabel } from "./navMeta";

/**
 * Phone-only row under the header with the pages of the group you're in — 租务: 合同 · 报修 ·
 * 警告信记录 · 代金券 — so moving around inside a group takes one tap while the bottom tab stays
 * on the group. Shown on a group's own list pages only, not inside a contract or a room.
 */
export default function GroupTabs({ menu, alerts }: { menu: MenuItem[]; alerts: Record<string, number> }) {
  const pathname = usePathname();
  const { locale, t } = useLanguage();

  const here = menu.find((m) => m.href === pathname);
  if (!here || here.href === "/dashboard") return null;
  const group = navMeta(here.href).group;
  const items = menu.filter((m) => m.href !== "/dashboard" && navMeta(m.href).group === group);
  if (items.length < 2) return null;

  return (
    <nav aria-label={t("同一组的页面", "Pages in this section")} className="-mx-3 -mt-1 mb-3 flex gap-1.5 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] md:hidden">
      {items.map((m) => {
        const active = m.href === here.href;
        const n = alerts[m.href] ?? 0;
        return (
          <Link
            key={m.href}
            href={m.href}
            aria-current={active ? "page" : undefined}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-medium ${
              active ? "bg-brand-light font-semibold text-brand ring-1 ring-brand/25" : "bg-white text-gray-600 ring-1 ring-gray-200"
            }`}
          >
            {plainLabel(locale === "en" ? m.labelEn : m.label)}
            {n > 0 && <span className="rounded-full bg-rose-500 px-1.5 text-[10.5px] font-bold leading-4 text-white">{n > 99 ? "99+" : n}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
