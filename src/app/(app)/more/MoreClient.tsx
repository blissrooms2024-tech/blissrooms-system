"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ActionTile from "@/components/ActionTile";
import ChangePasswordModal from "@/components/ChangePasswordModal";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { IconBank, IconBook, IconChevronRight, IconCopy, IconEye, IconGlobe, IconLock, IconLogout, IconUser } from "@/components/icons";
import { OPEN_VIEW_AS } from "@/components/ViewAsSheet";
import { AGENT_MORE_GROUPS, NAV_GROUPS, TENANT_NAV_GROUPS, navMeta, plainLabel, TONE_CLASS, type NavIcon } from "@/components/navMeta";
import { startWelcomeTour } from "@/components/AgentTour";
import { SupportList } from "@/components/SupportContact";
import { MENUS } from "@/lib/menus";
import { COMPANY, ROLE_LABELS } from "@/lib/config";
import { ROLE_HOME } from "@/lib/roleHome";

type Group = { key: string; zh: string; en: string; hrefs: string[] };

/** 更多's groups for a role: Boss / Admin by page area, tenants by 租约 / 付款 / 居住服务, Agents by
 * 租房 / 佣金 / 团队 (plus the tenant groups when they also rent a room). Anything left over goes
 * under 其他, so no page is ever missing. */
function moreGroups(role: string, hrefs: string[], alsoTenant: boolean): Group[] {
  const byMeta = (defs: { key: string; zh: string; en: string }[]) =>
    defs.map((g) => ({ ...g, hrefs: hrefs.filter((h) => navMeta(h).group === g.key) }));
  const tenantHrefs = new Set(MENUS.TENANT.map((m) => m.href));
  const groups: Group[] =
    role === "AGENT"
      ? [
          ...AGENT_MORE_GROUPS.map((g) => ({ ...g, hrefs: g.hrefs.filter((h) => hrefs.includes(h)) })),
          ...(alsoTenant ? byMeta(TENANT_NAV_GROUPS).map((g) => ({ ...g, hrefs: g.hrefs.filter((h) => tenantHrefs.has(h)) })) : []),
        ]
      : byMeta(role === "TENANT" ? TENANT_NAV_GROUPS : NAV_GROUPS);
  const used = new Set(groups.flatMap((g) => g.hrefs));
  const rest = hrefs.filter((h) => !used.has(h));
  return [...groups, ...(rest.length ? [{ key: "rest", zh: "其他", en: "Other", hrefs: rest }] : [])].filter((g) => g.hrefs.length);
}

type User = { name: string; email: string; role: string; userCode: string };

function Row({ icon: Icon, label, href, onClick, right }: { icon: NavIcon; label: string; href?: string; onClick?: () => void; right?: ReactNode }) {
  const body = (
    <>
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${TONE_CLASS.slate}`}>
        <Icon size={19} />
      </span>
      <span className="min-w-0 flex-1 text-sm text-gray-800">{label}</span>
      {right ?? <IconChevronRight size={18} className="text-gray-300" />}
    </>
  );
  const cls = "flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50";
  if (href)
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={cls}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

export default function MoreClient({ user, isAlsoTenant = false, viewing = false }: { user: User; isAlsoTenant?: boolean; viewing?: boolean }) {
  const { t, locale, setLocale } = useLanguage();
  const toast = useToast();
  const router = useRouter();
  const [showPw, setShowPw] = useState(false);
  const [badges, setBadges] = useState<Record<string, number>>({});

  const manager = user.role === "BOSS" || user.role === "ADMIN";
  const tenantPages = user.role === "TENANT" || isAlsoTenant;

  useEffect(() => {
    let live = true;
    if (manager) {
      Promise.all([
        fetch("/api/admin/sidebar-alerts").then((r) => r.json()).catch(() => null),
        fetch("/api/maintenance/summary").then((r) => r.json()).catch(() => null),
      ]).then(([a, m]) => {
        if (!live) return;
        setBadges({
          "/contracts": a?.success ? a.pendingApprove : 0,
          "/payments/review": a?.success ? a.pendingReview : 0,
          "/users": a?.success ? a.pendingUsers : 0,
          "/claims": a?.success ? a.pendingClaims : 0,
          "/maintenance": m?.success ? m.openCount : 0,
        });
      });
    } else if (tenantPages) {
      // The tenant's red counts — the same ones the bottom bar shows.
      fetch("/api/contracts/my-cards")
        .then((r) => r.json())
        .then((d) => {
          if (!live || !d?.success) return;
          type C = { unpaidBillCount: number; openMaintenanceCount: number; warningLetterCount: number; isLegacy: boolean; agentSigned: boolean; tenantSigned: boolean; pendingAmendmentCount?: number };
          const cards: C[] = d.cards;
          const sum = (f: (c: C) => number) => cards.reduce((n, c) => n + f(c), 0);
          setBadges({
            "/my-bills": sum((c) => c.unpaidBillCount),
            "/my-maintenance": sum((c) => c.openMaintenanceCount),
            "/my-warnings": sum((c) => c.warningLetterCount),
            "/my-tenancy": sum((c) => (!c.isLegacy && c.agentSigned && !c.tenantSigned ? 1 : 0) + (c.pendingAmendmentCount ?? 0)),
          });
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [manager, tenantPages]);

  // The bottom bar's 首页 isn't repeated here.
  const home = user.role === "AGENT" ? "/agent-dashboard" : (ROLE_HOME[user.role] ?? "/dashboard");
  const menu = [...(MENUS[user.role] ?? []), ...(isAlsoTenant ? MENUS.TENANT : [])].filter((m, i, all) => m.href !== home && m.href !== "/my-home" && all.findIndex((x) => x.href === m.href) === i);
  const labelOf = new Map(menu.map((m) => [m.href, m]));
  const groups = moreGroups(user.role, menu.map((m) => m.href), isAlsoTenant);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  async function copyBank() {
    try {
      await navigator.clipboard.writeText(`${COMPANY.NAME}\n${COMPANY.BANK}\n${COMPANY.ACC_NO}`);
      toast.success(t("户口资料已复制", "Bank details copied"));
    } catch {
      toast.warning(t("复制失败，请手动复制", "Couldn't copy — please copy it manually"));
    }
  }

  return (
    <div className="app-type mx-auto max-w-xl space-y-5">
      <Link href="/profile" className="flex items-center gap-3.5 rounded-3xl bg-white p-4 shadow-sm hover:bg-gray-50">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand font-display text-2xl font-semibold text-white">
          {user.name.trim().charAt(0).toUpperCase() || "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-gray-900">{user.name}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
            <span className="rounded-full bg-brand-light px-2 py-0.5 font-medium text-brand">{ROLE_LABELS[user.role] ?? user.role}</span>
            <span className="font-display">{user.userCode}</span>
          </span>
          {user.email && <span className="mt-0.5 block truncate text-xs text-gray-400">{user.email}</span>}
        </span>
        <IconChevronRight size={20} className="shrink-0 text-gray-300" />
      </Link>

      {groups.map((g) => (
        <section key={g.key}>
          <h2 className="mb-1.5 px-1 text-sm font-semibold text-gray-500">{t(g.zh, g.en)}</h2>
          <div className="grid grid-cols-4 gap-x-1 gap-y-2 rounded-3xl bg-white p-2 shadow-sm sm:grid-cols-5">
            {g.hrefs.map((href) => {
              const m = labelOf.get(href)!;
              const meta = navMeta(href);
              return (
                <ActionTile
                  key={href}
                  href={href}
                  icon={meta.icon}
                  tone={meta.tone}
                  label={plainLabel(locale === "en" ? m.labelEn : m.label)}
                  badge={badges[href]}
                />
              );
            })}
          </div>
        </section>
      ))}

      {!manager && (
        <section>
          <h2 className="mb-1.5 px-1 text-sm font-semibold text-gray-500">{t("联系客服", "Support")}</h2>
          <div className="rounded-3xl bg-white p-3 shadow-sm">
            <SupportList compact />
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-1.5 px-1 text-sm font-semibold text-gray-500">{t("设置", "Settings")}</h2>
        <div className="divide-y divide-gray-100 overflow-hidden rounded-3xl bg-white shadow-sm">
          {(manager || viewing) && (
            <Row
              icon={IconEye}
              label={viewing ? t("切换视角（换人 / 退出）", "View as (switch / exit)") : t("切换视角（看 Agent / 租客的画面）", "View as an Agent or tenant")}
              onClick={() => window.dispatchEvent(new Event(OPEN_VIEW_AS))}
            />
          )}
          <Row icon={IconUser} label={t("我的资料", "My profile")} href="/profile" />
          {!viewing && <Row icon={IconLock} label={t("修改密码", "Change password")} onClick={() => setShowPw(true)} />}
          {(user.role === "AGENT" || user.role === "TENANT") && <Row icon={IconBook} label={t("新手导览", "Tour")} onClick={() => startWelcomeTour()} />}
          <Row
            icon={IconGlobe}
            label={t("语言", "Language")}
            right={
              <span className="flex rounded-xl bg-gray-100 p-0.5 text-xs font-semibold">
                {(["zh", "en"] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLocale(l)}
                    aria-pressed={locale === l}
                    className={`rounded-[10px] px-3 py-1.5 ${locale === l ? "bg-white text-brand shadow-sm" : "text-gray-500"}`}
                  >
                    {l === "zh" ? "中文" : "English"}
                  </button>
                ))}
              </span>
            }
          />
          <div className="flex items-start gap-3 px-4 py-3">
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${TONE_CLASS.slate}`}>
              <IconBank size={19} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-gray-800">{t("公司户口", "Company bank account")}</span>
              <span className="mt-1 block text-xs leading-relaxed text-gray-500">
                {COMPANY.NAME}
                <br />
                {COMPANY.BANK}
                <br />
                <span className="font-display text-sm font-semibold tracking-wide text-gray-900">{COMPANY.ACC_NO}</span>
              </span>
            </span>
            <button type="button" onClick={copyBank} className="flex shrink-0 items-center gap-1 rounded-xl bg-brand-light px-3 py-2 text-xs font-semibold text-brand">
              <IconCopy size={15} />
              {t("复制", "Copy")}
            </button>
          </div>
        </div>
      </section>

      <button
        type="button"
        onClick={logout}
        className="flex w-full items-center justify-center gap-2 rounded-3xl bg-white py-3.5 text-sm font-semibold text-rose-600 shadow-sm hover:bg-rose-50"
      >
        <IconLogout size={18} />
        {t("登出", "Log out")}
      </button>

      <p className="pb-2 text-center text-xs text-gray-400">
        {COMPANY.NAME} · {COMPANY.REG_NO}
      </p>

      {showPw && <ChangePasswordModal onClose={() => setShowPw(false)} />}
    </div>
  );
}
