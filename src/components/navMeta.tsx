/**
 * Icon, colour and group for each management page, shared by the phone tab bar, the 更多 page
 * and the home quick actions so the same page always looks the same wherever it appears.
 * Colour follows the group (tenancy = violet, money = teal, team & system = slate).
 */
import type { ComponentType } from "react";
import {
  IconAlert,
  IconBed,
  IconBolt,
  IconBuilding,
  IconCalculator,
  IconCash,
  IconChart,
  IconClock,
  IconContract,
  IconHome,
  IconListCheck,
  IconMegaphone,
  IconNotes,
  IconPie,
  IconReceipt,
  IconReceiptCheck,
  IconRefresh,
  IconSignature,
  IconTicket,
  IconTrend,
  IconUser,
  IconUsers,
  IconWallet,
  IconWrench,
  IconBook,
  IconSnow,
  IconBox,
  IconDoorIn,
  IconHeadset,
  IconIdCard,
} from "./icons";

export type NavIcon = ComponentType<{ size?: number; className?: string }>;
export type Tone = "violet" | "teal" | "amber" | "rose" | "slate";
export type NavGroup = "property" | "tenancy" | "payments" | "money" | "team" | "lease" | "pay" | "living" | "sales" | "earn";

export const TONE_CLASS: Record<Tone, string> = {
  violet: "bg-brand-light text-brand",
  teal: "bg-teal-50 text-teal-700",
  amber: "bg-amber-50 text-amber-700",
  rose: "bg-rose-50 text-rose-600",
  slate: "bg-slate-100 text-slate-600",
};

const GROUP_TONE: Record<NavGroup, Tone> = {
  property: "amber",
  tenancy: "violet",
  payments: "teal",
  money: "teal",
  team: "slate",
  // Tenant groups — same colour logic: paperwork violet, money teal, living amber.
  lease: "violet",
  pay: "teal",
  living: "amber",
  // Agent groups.
  sales: "violet",
  earn: "teal",
};

/** The tenant's side menu / 更多 drawer groups (management's are NAV_GROUPS below). */
export const TENANT_NAV_GROUPS: { key: NavGroup; zh: string; en: string }[] = [
  { key: "lease", zh: "租约", en: "My tenancy" },
  { key: "pay", zh: "付款", en: "Payments" },
  { key: "living", zh: "居住服务", en: "Living here" },
];

/** The Agent's 更多 groups — listed by page, since 空房 / 合同 / 待办 are shared with management
 * pages that sit in management groups. */
export const AGENT_MORE_GROUPS: { key: NavGroup; zh: string; en: string; hrefs: string[] }[] = [
  { key: "sales", zh: "租房", en: "Sales", hrefs: ["/rooms", "/contracts", "/agent-tenants"] },
  // 报销 (expense claims) sits with the Agent's money pages once Agents can claim (报销 decisions, 2/12/2026).
  { key: "earn", zh: "佣金 · 报销", en: "Commission · Claims", hrefs: ["/agent-commission", "/agent-payslip", "/agent-report", "/claims"] },
  { key: "team", zh: "团队", en: "Team", hrefs: ["/todos", "/meetings"] },
];

/** How 更多 (and the menus) are grouped: the place first, then the work. */
export const NAV_GROUPS: { key: NavGroup; zh: string; en: string }[] = [
  { key: "property", zh: "楼盘", en: "Properties" },
  { key: "tenancy", zh: "租务", en: "Tenancy" },
  { key: "payments", zh: "收款", en: "Payments" },
  { key: "money", zh: "财务", en: "Finance" },
  { key: "team", zh: "团队", en: "Team" },
];

/** Groups with a bottom tab of their own on the phone (首页 · 楼盘 · 租务 · 收款 · 更多); every
 * other page — 财务, 团队, 我的资料 — lights 更多. */
export const TAB_GROUPS: NavGroup[] = ["property", "tenancy", "payments"];

/** The menu page a path sits under — the longest menu link it starts with, so a contract
 * (/contracts/CT-1) belongs to 合同 and a meter page (/utilities/PXC) to 抄表开单. */
export function menuHrefFor(pathname: string, hrefs: string[]) {
  let best: string | null = null;
  for (const h of hrefs) if ((pathname === h || pathname.startsWith(h + "/")) && (!best || h.length > best.length)) best = h;
  return best;
}

const meta = (icon: NavIcon, group: NavGroup) => ({ icon, group, tone: GROUP_TONE[group] });

export const NAV_META: Record<string, { icon: NavIcon; group: NavGroup; tone: Tone }> = {
  "/dashboard": meta(IconHome, "tenancy"),
  "/units": meta(IconBuilding, "property"),
  "/rooms": meta(IconBed, "property"),
  "/vacancy-update": meta(IconMegaphone, "property"),
  "/contracts": meta(IconContract, "tenancy"),
  "/contracts/new": meta(IconSignature, "tenancy"),
  "/contracts/renewal": meta(IconRefresh, "tenancy"),
  "/maintenance": meta(IconWrench, "tenancy"),
  "/technicians": meta(IconIdCard, "tenancy"),
  "/setups": meta(IconListCheck, "property"),
  "/purchases": meta(IconBox, "property"),
  "/warning-letters": meta(IconAlert, "tenancy"),
  "/vouchers": meta(IconTicket, "tenancy"),
  "/finance": meta(IconPie, "money"),
  "/pnl": meta(IconTrend, "money"),
  "/owner-reports": meta(IconReceipt, "money"),
  "/owners": meta(IconUsers, "property"),
  "/deposits-out": meta(IconWallet, "money"),
  "/accounting": meta(IconChart, "money"),
  "/revenue-report": meta(IconChart, "money"),
  "/payments/review": meta(IconWallet, "payments"),
  "/payments/outstanding": meta(IconReceipt, "payments"),
  "/payments/bulk": meta(IconMegaphone, "payments"),
  "/payments/utility-report": meta(IconChart, "payments"),
  "/utilities": meta(IconBolt, "payments"),
  "/agent-commissions": meta(IconCash, "money"),
  "/claims": meta(IconReceiptCheck, "money"),
  "/quote": meta(IconCalculator, "money"),
  "/activity": meta(IconClock, "team"),
  "/todos": meta(IconListCheck, "team"),
  "/meetings": meta(IconNotes, "team"),
  "/users": meta(IconUsers, "team"),
  "/profile": meta(IconUser, "team"),
  // Tenant pages
  "/my-home": meta(IconHome, "lease"),
  "/my-tenancy": meta(IconContract, "lease"),
  "/my-movein": meta(IconDoorIn, "lease"),
  "/my-moveout": meta(IconBox, "lease"),
  "/my-warnings": meta(IconAlert, "lease"),
  "/my-bills": meta(IconWallet, "pay"),
  "/my-aircon": meta(IconSnow, "pay"),
  "/my-vouchers": meta(IconTicket, "pay"),
  "/my-maintenance": meta(IconWrench, "living"),
  "/my-guide": meta(IconBook, "living"),
  "/support": meta(IconHeadset, "living"),
  // Agent pages
  "/agent-dashboard": meta(IconHome, "sales"),
  "/agent-tenants": meta(IconUsers, "sales"),
  "/agent-commission": meta(IconCash, "earn"),
  "/agent-payslip": meta(IconReceipt, "earn"),
  "/agent-report": meta(IconChart, "earn"),
};

export const navMeta = (href: string) => NAV_META[href] ?? meta(IconChart, "team");

/** Menu labels start with an emoji ("📈 损益表 P&L"); the icon replaces it in the new layouts. */
export const plainLabel = (label: string) => label.replace(/^[^\p{L}\p{N}]+/u, "").trim();
