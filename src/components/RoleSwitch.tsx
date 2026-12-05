"use client";

import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { IconBox, IconBuilding, IconReceipt, IconCheck, IconChevronRight, IconHome, IconListCheck, IconPie, IconUsers, IconWrench } from "@/components/icons";

/** 身份 — what each identity is for, on the 选身份 page and in 切换身份 (docs/RULES.md 第 16 条). */
export const ROLE_META: Record<string, { zh: string; en: string; zhDesc: string; enDesc: string; Icon: typeof IconHome }> = {
  BOSS: { zh: "老板 Boss", en: "Boss", zhDesc: "股东：报表、批报销、付款", enDesc: "Shareholder: reports, approve & pay claims", Icon: IconPie },
  ADMIN: { zh: "Admin", en: "Admin", zhDesc: "管理：合同、收款、楼盘、租务", enDesc: "Office: contracts, payments, properties", Icon: IconBuilding },
  ACCOUNTANT: { zh: "会计 Accountant", en: "Accountant", zhDesc: "做账报账：看财务、导出 Excel", enDesc: "Books & tax: finance reports, Excel export, claims", Icon: IconReceipt },
  AGENT: { zh: "Agent", en: "Agent", zhDesc: "空房、开合同、我的佣金", enDesc: "Vacant rooms, new contracts, commission", Icon: IconUsers },
  TENANT: { zh: "租客", en: "Tenant", zhDesc: "我的租约、账单、报修", enDesc: "My tenancy, bills, repairs", Icon: IconHome },
  WORKER: { zh: "员工 Worker", en: "Worker", zhDesc: "维修工作、报销", enDesc: "Repair jobs, claims", Icon: IconWrench },
  PURCHASER: { zh: "采购员", en: "Purchaser", zhDesc: "采购申请、记采购单、看装修进度", enDesc: "Purchase requests, receipts, setup progress", Icon: IconBox },
  RENOVATION: { zh: "装修部", en: "Renovation", zhDesc: "新单位进度：装修、家具、开放出租", enDesc: "New unit setup: renovation to open for rent", Icon: IconListCheck },
};

export function roleName(role: string, t: (zh: string, en: string) => string) {
  const m = ROLE_META[role];
  return m ? t(m.zh, m.en) : role;
}

/** One button per identity; picking one switches to it and opens its home page. */
export default function RoleSwitchList({ roles, current, onDone }: { roles: string[]; current?: string | null; onDone?: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [busy, setBusy] = useState("");

  async function pick(role: string) {
    if (busy) return;
    if (role === current) {
      onDone?.();
      return;
    }
    setBusy(role);
    try {
      const res = await fetch("/api/auth/switch-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const d = await res.json().catch(() => null);
      if (!d?.success) {
        toast.danger(d?.message ?? t("切换不了，请再试", "Couldn't switch — please try again"));
        setBusy("");
        return;
      }
      // A full load: every page, menu and cached number starts again as the new identity.
      window.location.assign(d.home ?? "/");
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
      setBusy("");
    }
  }

  return (
    <div className="space-y-2.5">
      {roles.map((r) => {
        const m = ROLE_META[r];
        const Icon = m?.Icon ?? IconUsers;
        const on = r === current;
        return (
          <button
            key={r}
            type="button"
            onClick={() => pick(r)}
            disabled={!!busy}
            className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3.5 text-left transition disabled:opacity-60 ${
              on ? "border-brand bg-brand/5" : "border-gray-200 bg-white hover:border-brand/50 hover:bg-gray-50"
            }`}
          >
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${on ? "bg-brand text-white" : "bg-violet-50 text-brand"}`}>
              <Icon size={22} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-gray-900">{m ? t(m.zh, m.en) : r}</span>
              <span className="block truncate text-sm text-gray-500">{m ? t(m.zhDesc, m.enDesc) : ""}</span>
            </span>
            {busy === r ? (
              <span className="text-sm text-gray-400">{t("进入中…", "Opening…")}</span>
            ) : on ? (
              <span className="flex items-center gap-1 text-sm font-medium text-brand">
                <IconCheck size={16} /> {t("使用中", "In use")}
              </span>
            ) : (
              <IconChevronRight size={18} className="text-gray-300" />
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Opens 切换身份 from anywhere (the top bar, 更多). */
export const OPEN_ROLE_SWITCH = "open-role-switch";

/** 切换身份 sheet: pick another of your identities; it opens that identity's home. */
export function RoleSwitchSheet({ open, onClose, roles, current }: { open: boolean; onClose: () => void; roles: string[]; current: string }) {
  const { t } = useLanguage();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      {/* Capped at the screen height with the list scrolling inside — with 8 identities the
          list is taller than a laptop screen. */}
      <div className="app-type relative flex max-h-[88dvh] w-full max-w-[440px] flex-col rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[90vh] sm:rounded-3xl">
        <div className="mb-1 flex shrink-0 items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">{t("切换身份", "Switch role")}</h2>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-gray-500 hover:bg-gray-100">
            {t("关闭", "Close")}
          </button>
        </div>
        <p className="mb-4 shrink-0 text-sm text-gray-500">
          {t("现在用的是「", "Now working as ")}
          {roleName(current, t)}
          {t("」。选别的身份就进那个身份的首页，只看到那个身份的功能。", ". Pick another to open its home page — you'll only see that role's pages.")}
        </p>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1">
          <RoleSwitchList roles={roles} current={current} onDone={onClose} />
        </div>
      </div>
    </div>
  );
}
