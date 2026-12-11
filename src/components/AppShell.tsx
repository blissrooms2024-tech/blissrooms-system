"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import { MENUS } from "@/lib/menus";
import { NAV_GROUPS, TENANT_NAV_GROUPS, navMeta } from "./navMeta";
import { ROLE_LABELS } from "@/lib/config";
import { ROLE_HOME } from "@/lib/roleHome";
import ChangePasswordModal from "./ChangePasswordModal";
import LanguageToggle from "./LanguageToggle";
import { useLanguage } from "./LanguageProvider";
import LeaseExpiryReminder from "./LeaseExpiryReminder";
import MobileTabBar from "./MobileTabBar";
import AgentTabBar, { STAFF_TABS } from "./AgentTabBar";
import AgentTour, { startWelcomeTour } from "./AgentTour";
import GroupTabs from "./GroupTabs";
import { IconEye, IconHome } from "./icons";
import ViewAsSheet, { OPEN_VIEW_AS } from "./ViewAsSheet";
import SupportButton from "./SupportContact";
import TenantTabBar from "./TenantTabBar";
import TenantTour from "./TenantTour";
import { OccupantsGate } from "./OccupantsAsk";
import { tenantSetupPending, type SetupCard } from "./TenantSetup";
import { OPEN_ROLE_SWITCH, RoleSwitchSheet } from "@/components/RoleSwitch";

const MAINTENANCE_SEEN_KEY = "mtce_seen_resolved_at";
/** Short role names for the 切换视角 bar (zh, en). */
const VIEW_ROLE: Record<string, [string, string]> = { TENANT: ["租客", "Tenant"], AGENT: ["Agent", "Agent"], WORKER: ["员工", "Worker"] };

export interface CurrentUser {
  userCode: string;
  name: string;
  email: string;
  role: string;
  verified: boolean;
  /** Set while Boss / Admin is viewing as this user (切换视角) — who is really looking. */
  viewAsBy?: { name: string; role: string } | null;
}

export default function AppShell({
  user,
  roles = [],
  children,
}: {
  user: CurrentUser;
  /** Every identity the account has — more than one shows 切换身份 (docs/RULES.md 第 16 条). */
  roles?: string[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, t } = useLanguage();
  const [showChangePw, setShowChangePw] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mtceOpenCount, setMtceOpenCount] = useState(0);
  const [mtceHasUnseenCompleted, setMtceHasUnseenCompleted] = useState(false);
  const [warningCount, setWarningCount] = useState(0);
  const [sidebarAlerts, setSidebarAlerts] = useState<Record<string, number>>({});
  const [viewAsOpen, setViewAsOpen] = useState(false);
  const [roleSwitchOpen, setRoleSwitchOpen] = useState(false);
  // 切换身份: only for the person's own account (not while 切换视角).
  const canSwitchRole = roles.length > 1 && !user.viewAsBy;

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  // 切换视角 can be opened from anywhere (header, 更多, the bar itself).
  useEffect(() => {
    const open = () => setViewAsOpen(true);
    const openRoles = () => setRoleSwitchOpen(true);
    window.addEventListener(OPEN_VIEW_AS, open);
    window.addEventListener(OPEN_ROLE_SWITCH, openRoles);
    return () => {
      window.removeEventListener(OPEN_VIEW_AS, open);
      window.removeEventListener(OPEN_ROLE_SWITCH, openRoles);
    };
  }, []);

  async function exitViewAs() {
    const res = await fetch("/api/auth/view-as", { method: "DELETE" }).catch(() => null);
    const data = await res?.json().catch(() => null);
    // A full load, so menus, home and data all switch back together.
    window.location.assign(data?.home ?? "/");
  }

  const mtceHref = user.role === "TENANT" ? "/my-maintenance" : user.role === "ADMIN" || user.role === "BOSS" ? "/maintenance" : null;
  // Boss/Admin get the app-style phone layout: bottom tabs instead of the hamburger drawer,
  // with password/logout moved into 更多. Other roles keep the current layout for now.
  const appNav = user.role === "ADMIN" || user.role === "BOSS";
  // Agents get their own phone bottom bar (首页 · 空房 · 合同 · 佣金 · 更多) and the tour guide.
  const agentNav = user.role === "AGENT";
  // Tenants get the same kind of phone bar (首页 · 账单 · 报修 · 租约 · 更多), the 入住手续 guide
  // and a feature tour once their move-in paperwork is done.
  const tenantNav = user.role === "TENANT";
  // 会计 (首页 · 导出 · P&L · 报销), 采购员 (采购 · 进度 · 报修 · 报销), 装修部 (进度 · 采购 · 报修 ·
  // 报销) — each + 更多 (docs/RULES.md 第 15、20、23、24 条).
  const staffTabs = STAFF_TABS[user.role];
  const staffNav = !!staffTabs;
  // Every role with a phone bottom bar gets the same app header and the same 更多 page
  // (docs/RULES.md 第 15 条) — only roles without one (Worker) keep the drawer menu on the phone.
  const phoneBar = appNav || agentNav || tenantNav || staffNav;
  // The header's 🏠 goes to the same place as the bottom bar's 首页.
  const homeTab = agentNav ? "/agent-dashboard" : (ROLE_HOME[user.role] ?? "/dashboard");
  const [tenantSetupDone, setTenantSetupDone] = useState(false);

  useEffect(() => {
    if (!mtceHref) return;
    if (user.role === "TENANT") {
      // Visiting 报修 marks any completed cases as seen before we ask the server for counts,
      // so the teal dot clears on this same load instead of lagging a render behind.
      if (pathname.startsWith(mtceHref)) {
        localStorage.setItem(MAINTENANCE_SEEN_KEY, new Date().toISOString());
      }
      fetch("/api/contracts/maintenance-summary")
        .then((r) => r.json())
        .then((data) => {
          if (!data.success) return;
          setMtceOpenCount(data.openCount);
          const seenAt = localStorage.getItem(MAINTENANCE_SEEN_KEY);
          setMtceHasUnseenCompleted(!!data.latestResolvedAt && (!seenAt || data.latestResolvedAt > seenAt));
        });
    } else {
      fetch("/api/maintenance/summary")
        .then((r) => r.json())
        .then((data) => {
          if (data.success) setMtceOpenCount(data.openCount);
        });
    }
  }, [user.role, pathname, mtceHref]);

  useEffect(() => {
    if (user.role !== "TENANT") return;
    fetch("/api/contracts/warning-summary")
      .then((r) => r.json())
      .then((data) => {
        if (data.success) setWarningCount(data.count);
      });
  }, [user.role, pathname]);

  useEffect(() => {
    if (user.role !== "ADMIN" && user.role !== "BOSS") return;
    fetch("/api/admin/sidebar-alerts")
      .then((r) => r.json())
      .then((data) => {
        if (!data.success) return;
        setSidebarAlerts({
          "/contracts": data.pendingApprove,
          "/payments/review": data.pendingReview,
          "/users": data.pendingUsers,
          "/claims": data.pendingClaims,
        });
      });
  }, [user.role, pathname]);

  // Tenant tab-bar counts: unpaid bills, open repairs, a contract step waiting on them.
  useEffect(() => {
    if (user.role !== "TENANT") return;
    fetch("/api/contracts/my-cards")
      .then((r) => r.json())
      .then((data) => {
        if (!data.success) return;
        const cards: (SetupCard & { unpaidBillCount: number; openMaintenanceCount: number })[] = data.cards;
        setTenantSetupDone(!cards.some((c) => tenantSetupPending(c)));
        setSidebarAlerts({
          "/my-bills": cards.reduce((n, c) => n + c.unpaidBillCount, 0),
          "/my-maintenance": cards.reduce((n, c) => n + c.openMaintenanceCount, 0),
          "/my-tenancy": cards.filter((c) => !c.isLegacy && c.agentSigned && !c.tenantSigned).length,
        });
      })
      .catch(() => {});
  }, [user.role, pathname]);

  // Only the pages of the identity in use — the others are a 切换身份 away (docs/RULES.md 第 16 条).
  const menu = MENUS[user.role] ?? [];
  const menuWithProfile = [...menu, { href: "/profile", label: "👤 我的资料", labelEn: "👤 My Profile" }];

  const sidebarLinks = menuWithProfile.map((m) => {
    const active = pathname === m.href || pathname.startsWith(m.href + "/");
    const isMaintenance = m.href === mtceHref;
    const isWarnings = m.href === "/my-warnings";
    const alertCount = sidebarAlerts[m.href] ?? 0;
    return (
      <Link
        key={m.href}
        href={m.href}
        data-tour={`nav-${m.href}`}
        onClick={() => setMenuOpen(false)}
        className={`flex items-center justify-between gap-2 border-l-[3px] px-5 py-3 text-sm ${
          active
            ? "border-brand bg-brand-light font-semibold text-brand"
            : "border-transparent text-gray-700 hover:bg-gray-50"
        }`}
      >
        <span>{locale === "en" ? m.labelEn : m.label}</span>
        {isMaintenance && (
          <span className="flex items-center gap-1">
            {mtceHasUnseenCompleted && <span className="h-2 w-2 rounded-full bg-teal-500" />}
            {mtceOpenCount > 0 && (
              <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-yellow-400 px-1 text-[10px] font-bold text-yellow-900">
                {mtceOpenCount}
              </span>
            )}
          </span>
        )}
        {isWarnings && warningCount > 0 && (
          <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {warningCount}
          </span>
        )}
        {alertCount > 0 && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" title={String(alertCount)} />}
      </Link>
    );
  });

  // Boss / Admin: the side menu in labelled groups (the same groups as 更多 on the phone).
  // Everyone else keeps their short flat list.
  const tourButton = (
    <button
      key="tour"
      type="button"
      onClick={() => {
        setMenuOpen(false);
        startWelcomeTour();
      }}
      className="mt-2 flex w-full items-center border-l-[3px] border-t border-transparent border-t-gray-100 px-5 py-3 text-left text-sm text-gray-700 hover:bg-gray-50"
    >
      📖 {t("新手导览", "Tour")}
    </button>
  );

  const sidebarNav = (() => {
    // Tenant: 首页 on top, then 租约 / 付款 / 居住服务 groups, then profile + tour.
    if (tenantNav) {
      const linkFor = new Map(menuWithProfile.map((m, i) => [m.href, sidebarLinks[i]]));
      const used = new Set(["/my-home"]);
      const out = [linkFor.get("/my-home")];
      for (const g of TENANT_NAV_GROUPS) {
        const hrefs = menu.map((m) => m.href).filter((h) => !used.has(h) && navMeta(h).group === g.key);
        if (!hrefs.length) continue;
        hrefs.forEach((h) => used.add(h));
        out.push(
          <p key={`group-${g.key}`} className="px-5 pb-1 pt-4 text-[11.5px] font-semibold text-gray-400">
            {locale === "en" ? g.en : g.zh}
          </p>,
          ...hrefs.map((h) => linkFor.get(h))
        );
      }
      const rest = menuWithProfile.filter((m) => !used.has(m.href));
      out.push(<div key="group-rest" className="mt-3 border-t border-gray-100" />, ...rest.map((m) => linkFor.get(m.href)), tourButton);
      return out;
    }
    if (agentNav) return [...sidebarLinks, tourButton];
    if (user.role !== "BOSS" && user.role !== "ADMIN") return sidebarLinks;
    const linkFor = new Map(menuWithProfile.map((m, i) => [m.href, sidebarLinks[i]]));
    const used = new Set(["/dashboard"]);
    const out = [linkFor.get("/dashboard")];
    for (const g of NAV_GROUPS) {
      const hrefs = menu.map((m) => m.href).filter((h) => !used.has(h) && navMeta(h).group === g.key);
      if (!hrefs.length) continue;
      hrefs.forEach((h) => used.add(h));
      out.push(
        <p key={`group-${g.key}`} className="px-5 pb-1 pt-4 text-[11.5px] font-semibold text-gray-400">
          {locale === "en" ? g.en : g.zh}
        </p>,
        ...hrefs.map((h) => linkFor.get(h))
      );
    }
    const rest = menuWithProfile.filter((m) => !used.has(m.href));
    if (rest.length) out.push(<div key="group-rest" className="mt-3 border-t border-gray-100" />, ...rest.map((m) => linkFor.get(m.href)));
    return out;
  })();

  return (
    <div className="min-h-screen">
      <div
        className={`sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 bg-brand px-3 text-white sm:px-5 ${phoneBar ? "pb-2 md:pb-3" : "pb-3"}`}
        style={{ paddingTop: phoneBar ? "max(0.5rem, env(safe-area-inset-top))" : "max(0.75rem, env(safe-area-inset-top))" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setMenuOpen(true)}
            aria-label={t("打开菜单", "Open menu")}
            className={`rounded-lg p-1.5 hover:bg-white/15 ${phoneBar ? "hidden" : "md:hidden"}`}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
            </svg>
          </button>
          <Link href={homeTab} className="flex min-w-0 items-center gap-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/15">
              <IconHome size={17} />
            </span>
            <b className="truncate text-sm tracking-tight sm:text-base">Bliss Rooms</b>
          </Link>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-sm sm:gap-3">
          <span className="hidden truncate md:inline">
            {t("你好", "Hi")}, {user.name}
          </span>
          {canSwitchRole ? (
            <button
              type="button"
              onClick={() => setRoleSwitchOpen(true)}
              title={t("切换身份", "Switch role")}
              className="flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 text-xs font-semibold hover:bg-white/30"
            >
              {ROLE_LABELS[user.role] ?? user.role}
              <span aria-hidden>⇄</span>
              <span className="hidden md:inline">{t("切换身份", "Switch")}</span>
            </button>
          ) : (
            <span className="hidden rounded-full bg-white/20 px-2.5 py-0.5 text-xs sm:inline">
              {ROLE_LABELS[user.role] ?? user.role}
            </span>
          )}
          <LanguageToggle />
          {appNav && !user.viewAsBy && (
            <button
              onClick={() => setViewAsOpen(true)}
              className="hidden items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold hover:bg-white/25 md:flex"
            >
              <IconEye size={15} />
              {t("切换视角", "View as")}
            </button>
          )}
          {!user.viewAsBy && (
            <button
              onClick={() => setShowChangePw(true)}
              className={`rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/25 sm:px-3 ${phoneBar ? "hidden md:block" : ""}`}
            >
              {t("改密码", "Password")}
            </button>
          )}
          <button
            onClick={logout}
            className={`rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/25 sm:px-3 ${phoneBar ? "hidden md:block" : ""}`}
          >
            {t("登出", "Logout")}
          </button>
        </div>
        {user.viewAsBy && (
          // 切换视角 bar: stays in the sticky header, so it's never out of sight.
          <div role="status" className="flex w-full basis-full items-center gap-2 rounded-xl bg-amber-300 px-3 py-1.5 text-[12.5px] font-semibold text-amber-950">
            <IconEye size={16} className="shrink-0" />
            {/* A long name gets cut short, never "只能看". */}
            <span className="flex min-w-0 flex-1 items-center gap-1">
              <span className="truncate">
                {user.name}（{t(VIEW_ROLE[user.role]?.[0] ?? user.role, VIEW_ROLE[user.role]?.[1] ?? user.role)}）
              </span>
              <span className="shrink-0">· {t("只能看", "look only")}</span>
            </span>
            <button type="button" onClick={() => setViewAsOpen(true)} className="shrink-0 rounded-lg bg-amber-950/10 px-2.5 py-1 hover:bg-amber-950/20">
              {t("换人", "Switch")}
            </button>
            <button type="button" onClick={exitViewAs} className="shrink-0 rounded-lg bg-amber-950 px-2.5 py-1 text-amber-50 hover:bg-amber-900">
              {t("退出", "Exit")}
            </button>
          </div>
        )}
      </div>

      {!user.verified && (
        <div className="border-b border-yellow-400 bg-yellow-50 px-3 py-2.5 text-center text-sm text-yellow-800 sm:px-5">
          {t(
            "⚠️ 你的邮箱还没验证。请检查邮件点验证链接（或叫 Admin 重发）。",
            "⚠️ Your email isn't verified yet. Check your inbox for the verification link (or ask Admin to resend it)."
          )}
        </div>
      )}

      <div className="flex min-h-[calc(100vh-48px)]">
        <div className="hidden w-[190px] shrink-0 border-r border-gray-200 bg-white py-3.5 md:block">
          {sidebarNav}
          <SupportButton variant="inline" />
        </div>

        {menuOpen && (
          <div className="fixed inset-0 z-30 md:hidden">
            <div className="absolute inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
            <div className="absolute inset-y-0 left-0 w-[260px] max-w-[85vw] overflow-y-auto bg-white py-3.5 shadow-xl">
              <div className="flex items-center justify-between px-5 pb-3">
                <span className="text-sm font-semibold text-brand">🏠 Bliss Rooms</span>
                <button
                  onClick={() => setMenuOpen(false)}
                  aria-label={t("关闭菜单", "Close menu")}
                  className="rounded-lg p-1 text-gray-500 hover:bg-gray-100"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
              {sidebarNav}
              <SupportButton variant="inline" />
            </div>
          </div>
        )}

        <div
          className={`app-type min-w-0 flex-1 overflow-x-auto p-3 sm:p-5 ${
            appNav || staffNav
              ? "pb-[calc(4.75rem+env(safe-area-inset-bottom))] sm:pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-5"
              : agentNav || tenantNav
                ? "pb-[calc(7.5rem+env(safe-area-inset-bottom))] sm:pb-[calc(7.5rem+env(safe-area-inset-bottom))] md:pb-20"
                : ""
          }`}
        >
          {appNav && <GroupTabs menu={menu} alerts={sidebarAlerts} />}
          {children}
        </div>
      </div>

      {appNav && <MobileTabBar alerts={sidebarAlerts} hrefs={menu.map((m) => m.href)} />}
      {agentNav && <AgentTabBar />}
      {staffTabs && <AgentTabBar tabs={staffTabs} />}
      {agentNav && <AgentTour userCode={user.userCode} autoStart={!user.viewAsBy} />}
      {tenantNav && !pathname.startsWith("/agreement/") && (
        <TenantTabBar alerts={{ ...sidebarAlerts, "/my-warnings": warningCount }} />
      )}
      {/* Feature tour only after 入住手续 (IC → personal info → sign) — that comes first. */}
      {tenantNav && <TenantTour userCode={user.userCode} autoStart={!user.viewAsBy && tenantSetupDone} />}
      {showChangePw && <ChangePasswordModal onClose={() => setShowChangePw(false)} />}
      {(appNav || user.viewAsBy) && <ViewAsSheet open={viewAsOpen} onClose={() => setViewAsOpen(false)} />}
      {canSwitchRole && <RoleSwitchSheet open={roleSwitchOpen} onClose={() => setRoleSwitchOpen(false)} roles={roles} current={user.role} />}
      {/* Once per login: "your lease ends in N days — renew or move out?" */}
      {user.role === "TENANT" && <LeaseExpiryReminder />}
      {/* 几个人住 not answered yet → must answer before anything else (RULES 第 22 条). Not while
          staff look at a tenant's screen (只能看), nor on the agreement page. */}
      {tenantNav && !user.viewAsBy && !pathname.startsWith("/agreement/") && <OccupantsGate />}
    </div>
  );
}
