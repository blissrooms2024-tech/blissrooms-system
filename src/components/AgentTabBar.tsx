"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLanguage } from "./LanguageProvider";
import { IconBed, IconBox, IconChart, IconContract, IconGrid, IconHome, IconListCheck, IconReceipt, IconTrend, IconWallet, IconWrench } from "./icons";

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

/** 采购员 (docs/RULES.md 第 15、24 条): 采购 · 进度 · 报修 · 报销 · 更多. */
export const PURCHASER_TABS: Tab[] = [
  { href: "/purchases", zh: "采购", en: "Purchases", icon: IconBox },
  { href: "/setups", zh: "进度", en: "Setup", icon: IconListCheck },
  { href: "/maintenance", zh: "报修", en: "Repairs", icon: IconWrench },
  { href: "/claims", zh: "报销", en: "Claims", icon: IconReceipt },
];

/** 装修部 (docs/RULES.md 第 15、23 条): 进度 · 采购 · 报修 · 报销 · 更多. */
export const RENOVATION_TABS: Tab[] = [
  { href: "/setups", zh: "进度", en: "Setup", icon: IconListCheck },
  { href: "/purchases", zh: "采购", en: "Purchases", icon: IconBox },
  { href: "/maintenance", zh: "报修", en: "Repairs", icon: IconWrench },
  { href: "/claims", zh: "报销", en: "Claims", icon: IconReceipt },
];

/** The staff roles whose phone bar is just a set of tabs (no tour, no badges). */
export const STAFF_TABS: Record<string, Tab[]> = {
  ACCOUNTANT: ACCOUNTANT_TABS,
  PURCHASER: PURCHASER_TABS,
  RENOVATION: RENOVATION_TABS,
};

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
