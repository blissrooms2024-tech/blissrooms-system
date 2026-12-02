"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLanguage } from "./LanguageProvider";
import { IconContract, IconGrid, IconHome, IconWallet, IconWrench } from "./icons";

type Tab = { href: string; zh: string; en: string; icon: typeof IconHome; also?: string[] };

/** The tenant's everyday pages; everything else (冷气, 代金券, Move-in/out, 入住指南…) is under 更多. */
export const TENANT_TABS: Tab[] = [
  { href: "/my-home", zh: "首页", en: "Home", icon: IconHome },
  { href: "/my-bills", zh: "账单", en: "Bills", icon: IconWallet },
  { href: "/my-maintenance", zh: "报修", en: "Repairs", icon: IconWrench },
  { href: "/my-tenancy", zh: "租约", en: "Tenancy", icon: IconContract, also: ["/agreement"] },
];

/**
 * Phone-only bottom navigation for tenants: 首页 · 账单 · 报修 · 租约 · 更多 — the same bar as the
 * Agent's, with red counts (unpaid bills, open repairs, a contract waiting for them).
 * 更多 opens the 更多 page (/more) — the same page every role has (docs/RULES.md 第 15 条).
 */
export default function TenantTabBar({ alerts }: { alerts: Record<string, number> }) {
  const pathname = usePathname();
  const { t } = useLanguage();
  const hit = (href: string) => pathname === href || pathname.startsWith(href + "/");
  const active = TENANT_TABS.find((tab) => hit(tab.href) || tab.also?.some(hit));

  const cell = (selected: boolean, Icon: typeof IconHome, label: string, badge = 0) => (
    <>
      <span className={`relative flex h-6 w-12 items-center justify-center rounded-full transition-colors ${selected ? "bg-brand-light" : ""}`}>
        <Icon size={20} />
        {badge > 0 && (
          <span className="absolute -top-1 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white">
            {badge > 9 ? "9+" : badge}
          </span>
        )}
      </span>
      <span>{label}</span>
    </>
  );

  return (
    <nav
      aria-label={t("主要导航", "Main navigation")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200/80 bg-white/95 backdrop-blur md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="mx-auto grid max-w-lg grid-cols-5">
        {TENANT_TABS.map((tab) => {
          const selected = tab === active;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              data-tour={`nav-${tab.href}`}
              aria-current={selected ? "page" : undefined}
              className={`flex flex-col items-center gap-px pb-1 pt-1.5 text-[10.5px] font-medium ${selected ? "text-brand" : "text-gray-500"}`}
            >
              {cell(selected, tab.icon, t(tab.zh, tab.en), alerts[tab.href] ?? 0)}
            </Link>
          );
        })}
        <Link
          href="/more"
          data-tour="nav-more"
          aria-current={!active && pathname === "/more" ? "page" : undefined}
          className={`flex flex-col items-center gap-px pb-1 pt-1.5 text-[10.5px] font-medium ${!active ? "text-brand" : "text-gray-500"}`}
        >
          {cell(!active, IconGrid, t("更多", "More"), alerts["/my-warnings"] ?? 0)}
        </Link>
      </div>
    </nav>
  );
}
