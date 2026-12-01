"use client";

import { useEffect, useState } from "react";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { IconCheck } from "@/components/icons";
import { compareBuilding } from "@/lib/buildingNames";
import { DEPOSIT_PLANS, DEPOSIT_PLAN_KEYS, depositPlanLines, depositPlanOf, depositPlanSummary, type DepositPlanKey } from "@/lib/contractDefaults";

interface B {
  id: string;
  name: string;
  code: string | null;
  depositPlan: string | null;
  units: number;
}

/**
 * 押金规则 — which set of deposits and fees each building's new contracts and quotes start
 * from (Boss / Admin). The Agent still sees the amounts filled in and can change one when a
 * deal is different. Only new contracts follow it; contracts already opened keep their figures.
 */
export default function DepositPlansSheet({ onClose }: { onClose: () => void }) {
  const { t, locale } = useLanguage();
  const toast = useToast();
  const [list, setList] = useState<B[] | null>(null);
  const [plans, setPlans] = useState<Record<string, DepositPlanKey>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/buildings")
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        if (!d.success) return toast.danger(d.message);
        const rows = (d.buildings as B[]).sort((a, b) => compareBuilding(a.name, b.name));
        setList(rows);
        setPlans(Object.fromEntries(rows.map((b) => [b.id, depositPlanOf(b.depositPlan).key])));
      })
      .catch(() => live && toast.danger(t("读取失败", "Couldn't load")));
    return () => {
      live = false;
    };
  }, [t, toast]);

  async function save() {
    if (!list) return;
    setSaving(true);
    try {
      const res = await fetch("/api/buildings/deposit-plans", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plans: list.map((b) => ({ id: b.id, depositPlan: plans[b.id] ?? "STANDARD" })) }),
      });
      const d = await res.json().catch(() => ({ success: false, message: t("系统出错", "System error") }));
      if (!d.success) return toast.danger(d.message);
      toast.success(d.message);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const lang = locale === "en" ? "en" : "zh";
  const name = (k: DepositPlanKey) => (k === "STANDARD" ? `${t("标准", "Standard")}：${depositPlanSummary(DEPOSIT_PLANS[k], lang)}` : depositPlanSummary(DEPOSIT_PLANS[k], lang));

  return (
    <Sheet
      open
      onClose={() => !saving && onClose()}
      title={t("押金规则", "Deposit rules")}
      tall
      footer={
        <button type="button" onClick={save} disabled={saving || !list} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
          <IconCheck size={18} />
          {saving ? t("保存中...", "Saving...") : t("保存", "Save")}
        </button>
      }
    >
      <div className="mb-3 rounded-lg bg-indigo-50 px-3 py-2 text-xs leading-relaxed text-indigo-900">
        <p>
          {t(
            "每个楼盘选一套。Agent 开新合同、管理层报价，押金和费用都会按这里自动算（车位不算）；金额不对 Agent 还是可以自己改。已经开好的合同不变。",
            "Pick one for each building. New contracts and quotes fill in the deposits and fees from it (carpark not included); the Agent can still change an amount that's wrong. Contracts already opened don't change."
          )}
        </p>
        <ul className="mt-1.5 space-y-1">
          {DEPOSIT_PLAN_KEYS.map((k) => (
            <li key={k}>
              <b>{name(k)}</b>
              <span className="block text-indigo-800/80">
                {depositPlanLines(DEPOSIT_PLANS[k])
                  .map((l) => l.en)
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      </div>
      {!list ? (
        <p className="py-6 text-center text-sm text-gray-400">{t("读取中...", "Loading...")}</p>
      ) : list.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-400">{t("还没有楼盘。", "No buildings yet.")}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {list.map((b) => (
            <li key={b.id} className="py-2.5">
              <div className="mb-1 flex items-baseline gap-1.5">
                <span className="truncate text-sm font-medium text-gray-800">{b.name}</span>
                {b.code && <span className="shrink-0 font-mono text-[11.5px] font-semibold text-indigo-700">{b.code}</span>}
                <span className="shrink-0 text-[11.5px] text-gray-400">· {t(`${b.units} 个单位`, `${b.units} unit${b.units === 1 ? "" : "s"}`)}</span>
              </div>
              <select
                className="input w-full text-sm"
                value={plans[b.id] ?? "STANDARD"}
                onChange={(e) => setPlans((p) => ({ ...p, [b.id]: e.target.value as DepositPlanKey }))}
                aria-label={t(`${b.name} 的押金规则`, `Deposit rules for ${b.name}`)}
              >
                {DEPOSIT_PLAN_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {name(k)}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
