"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLanguage } from "./LanguageProvider";
import { IconBuilding, IconContract, IconGrid, IconHome, IconPie, IconUsers, IconWallet } from "./icons";
import { BOTTOM_NAV, menuHrefFor, navMeta, TAB_GROUPS, type NavGroup, type NavIcon } from "./navMeta";

/** A tab is home, one of the menu groups, or "the rest" (更多 / 团队). */
type Tab = { href: string; zh: string; en: string; icon: NavIcon; covers: NavGroup | "home" | "rest" };

const HOME: Tab = { href: "/dashboard", zh: "首页", en: "Home", icon: IconHome, covers: "home" };
const PROPERTY: Tab = { href: "/units", zh: "楼盘", en: "Properties", icon: IconBuilding, covers: "property" };
const TENANCY: Tab = { href: "/contracts", zh: "租务", en: "Tenancy", icon: IconContract, covers: "tenancy" };
const PAYMENTS: Tab = { href: "/payments/review", zh: "收款", en: "Payments", icon: IconWallet, covers: "payments" };
const MONEY: Tab = { href: "/finance", zh: "财务", en: "Finance", icon: IconPie, covers: "money" };
const MORE: Tab = { href: "/more", zh: "更多", en: "More", icon: IconGrid, covers: "rest" };
const TEAM: Tab = { href: "/more", zh: "团队", en: "Team", icon: IconUsers, covers: "rest" };

const TABS = BOTTOM_NAV === 1 ? [HOME, PROPERTY, TENANCY, PAYMENTS, MORE] : [PROPERTY, TENANCY, PAYMENTS, MONEY, TEAM];

/**
 * Phone-only bottom navigation for Boss/Admin, laid out by the same groups as the side menu.
 * The tab of the group you're in stays lit on every page of that group — 报修 or a contract
 * keeps 租务 lit — and a page in a group without its own tab lights 更多 (团队). The badge on a
 * tab adds up the alerts of its group's pages.
 */
export default function MobileTabBar({ alerts, hrefs }: { alerts: Record<string, number>; hrefs: string[] }) {
  const pathname = usePathname();
  const { t } = useLanguage();

  const page = pathname === "/dashboard" ? null : menuHrefFor(pathname, hrefs);
  const group = page ? navMeta(page).group : null;
  const activeTab =
    pathname === "/dashboard"
      ? TABS.find((tab) => tab.covers === "home")
      : TABS.find((tab) => tab.covers === group) ?? TABS.find((tab) => tab.covers === "rest");

  const badgeFor = (tab: Tab) =>
    tab.covers === "home"
      ? 0
      : Object.entries(alerts).reduce((sum, [href, n]) => {
          const g = navMeta(href).group;
          const mine = tab.covers === "rest" ? !TAB_GROUPS.includes(g) : g === tab.covers;
          return mine ? sum + (n || 0) : sum;
        }, 0);

  return (
    <nav
      aria-label={t("主要导航", "Main navigation")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200/80 bg-white/95 backdrop-blur md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="mx-auto grid max-w-lg grid-cols-5">
        {TABS.map((tab) => {
          const active = tab === activeTab;
          const badge = badgeFor(tab);
          const Icon = tab.icon;
          return (
            <Link
              key={tab.zh}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center gap-px pb-1 pt-1.5 text-[10.5px] font-medium ${active ? "text-brand" : "text-gray-500"}`}
            >
              <span className={`relative flex h-6 w-12 items-center justify-center rounded-full transition-colors ${active ? "bg-brand-light" : ""}`}>
                <Icon size={20} />
                {badge > 0 && (
                  <span className="absolute -top-1 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white">
                    {badge > 99 ? "99+" : badge}
                  </span>
                )}
              </span>
              <span>{t(tab.zh, tab.en)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
