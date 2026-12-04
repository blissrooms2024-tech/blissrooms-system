"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLanguage } from "./LanguageProvider";
import { IconBed, IconChart, IconContract, IconGrid, IconHome, IconReceipt, IconTrend, IconWallet } from "./icons";

type Tab = { href: string; zh: string; en: string; icon: typeof IconHome; also?: string[] };

/** The Agent's everyday pages; everything else (Tenant 进度, Payslip, 待办, 会议…) is under 更多. */
export const AGENT_TABS: Tab[] = [
  { href: "/agent-dashboard", zh: "首页", en: "Home", icon: IconHome, also: ["/agent-report"] },
  { href: "/rooms", zh: "空房", en: "Rooms", icon: IconBed },
  { href: "/contracts", zh: "合同", en: "Contracts", icon: IconContract },
  { href: "/agent-commission", zh: "佣金", en: "Commission", icon: IconWallet, also: ["/agent-payslip"] },
];

/** 会计's everyday pages (docs/RULES.md 第 15、20 条): 首页 · 导出 · P&L · 报销 · 更多. */
export const ACCOUNTANT_TABS: Tab[] = [
  { href: "/finance", zh: "首页", en: "Home", icon: IconHome },
  { href: "/accounting", zh: "导出", en: "Export", icon: IconChart },
  { href: "/pnl", zh: "P&L", en: "P&L", icon: IconTrend },
  { href: "/claims", zh: "报销", en: "Claims", icon: IconReceipt },
];

/**
 * Phone-only bottom navigation for Agents (and, with `tabs`, 会计): 首页 · 空房 · 合同 · 佣金 · 更多.
 * 更多 opens the 更多 page (/more) — the same page every role has (docs/RULES.md 第 15 条).
 */
export default function AgentTabBar({ tabs = AGENT_TABS }: { tabs?: Tab[] }) {
  const pathname = usePathname();
  const { t } = useLanguage();
  const hit = (href: string) => pathname === href || pathname.startsWith(href + "/");
  const active = tabs.find((tab) => hit(tab.href) || tab.also?.some(hit));

  const cell = (selected: boolean, Icon: typeof IconHome, label: string) => (
    <>
      <span className={`relative flex h-6 w-12 items-center justify-center rounded-full transition-colors ${selected ? "bg-brand-light" : ""}`}>
        <Icon size={20} />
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
        {tabs.map((tab) => {
          const selected = tab === active;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              data-tour={`nav-${tab.href}`}
              aria-current={selected ? "page" : undefined}
              className={`flex flex-col items-center gap-px pb-1 pt-1.5 text-[10.5px] font-medium ${selected ? "text-brand" : "text-gray-500"}`}
            >
              {cell(selected, tab.icon, t(tab.zh, tab.en))}
            </Link>
          );
        })}
        <Link
          href="/more"
          data-tour="nav-more"
          aria-current={!active && pathname === "/more" ? "page" : undefined}
          className={`flex flex-col items-center gap-px pb-1 pt-1.5 text-[10.5px] font-medium ${!active ? "text-brand" : "text-gray-500"}`}
        >
          {cell(!active, IconGrid, t("更多", "More"))}
        </Link>
      </div>
    </nav>
  );
}
