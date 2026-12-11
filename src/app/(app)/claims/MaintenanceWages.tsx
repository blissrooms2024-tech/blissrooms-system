"use client";

import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import ConfirmDialog from "@/components/ConfirmDialog";
import RoomRef, { UnitRef } from "@/components/RoomRef";
import { fmtDate, fmtMoney } from "@/lib/format";

export interface Wage {
  requestCode: string;
  title: string;
  roomCode: string | null;
  propertyCode: string | null;
  worker: string;
  workerType: string | null;
  cost: number;
  completedAt: string | null;
  paidAt: string | null;
  month: string | null;
}

/** 报销页「维修工钱」(docs/RULES.md 第 21 条): repair wages that count as expenses, 待出钱 first.
 * Boss / Admin / 会计 read it; Admin can record 出工钱 here. */
export default function MaintenanceWages({ wages, canPay, search, onChanged }: { wages: Wage[]; canPay: boolean; search: string; onChanged: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [paying, setPaying] = useState<Wage | null>(null);
  const [busy, setBusy] = useState(false);
  const q = search.trim().toLowerCase();
  const list = q
    ? wages.filter((w) => [w.requestCode, w.title, w.worker, w.roomCode, w.propertyCode].some((s) => (s ?? "").toLowerCase().includes(q)))
    : wages;

  async function pay(w: Wage) {
    setBusy(true);
    try {
      const d = await fetch(`/api/maintenance/${w.requestCode}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markCostPaid: true }),
      })
        .then((r) => r.json())
        .catch(() => ({ success: false, message: t("系统出错，请稍后再试", "System error — please try again later") }));
      if (d.success) {
        toast.success(t(`${w.requestCode} 已出工钱 ${fmtMoney(w.cost)}`, `${w.requestCode} paid ${fmtMoney(w.cost)}`));
        onChanged();
      } else toast.warning(d.message);
    } finally {
      setBusy(false);
      setPaying(null);
    }
  }

  if (list.length === 0) return <div className="rounded-xl bg-white p-8 text-center text-sm text-gray-400 shadow-sm">{t("没有维修工钱", "No repair wages")}</div>;

  return (
    <>
      <div className="grid gap-3 lg:grid-cols-2">
        {list.map((w) => (
          <div key={w.requestCode} className="rounded-xl bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs text-gray-400">
                  {w.requestCode} · {t("完成", "Done")} {fmtDate(w.completedAt)}
                </div>
                <div className="text-lg font-bold">{fmtMoney(w.cost)}</div>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${w.paidAt ? "bg-teal-50 text-teal-700" : "bg-amber-100 text-amber-800"}`}>
                {w.paidAt ? t("已出钱", "Paid") : t("待出钱", "To pay")}
              </span>
            </div>
            <dl className="mt-2 grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1 text-sm">
              <dt className="text-gray-500">{t("单位", "Unit")}</dt>
              <dd>{w.roomCode ? <RoomRef roomCode={w.roomCode} fallback /> : w.propertyCode ? <UnitRef propertyCode={w.propertyCode} fallback /> : "-"}</dd>
              <dt className="text-gray-500">{t("做什么", "Job")}</dt>
              <dd className="min-w-0 break-words">{w.title}</dd>
              <dt className="text-gray-500">{t("师傅", "Worker")}</dt>
              <dd>
                {w.worker || "-"}
                {w.workerType && <span className="text-xs text-gray-400"> · {w.workerType === "IN_HOUSE" ? t("员工", "staff") : t("外包", "outsourced")}</span>}
              </dd>
              <dt className="text-gray-500">P&L</dt>
              <dd>{w.month ?? <span className="text-amber-700">{t("没有单位，没算进 P&L", "No unit — not in P&L")}</span>}</dd>
              {w.paidAt && (
                <>
                  <dt className="text-gray-500">{t("出钱", "Paid on")}</dt>
                  <dd>{fmtDate(w.paidAt)}</dd>
                </>
              )}
            </dl>
            {canPay && !w.paidAt && (
              <button disabled={busy} onClick={() => setPaying(w)} className="btn-primary mt-3 w-full py-2.5">
                {t("出工钱", "Pay wage")}
              </button>
            )}
          </div>
        ))}
      </div>
      {paying && (
        <ConfirmDialog
          open
          title={t("出工钱", "Pay wage")}
          message={t(
            `${paying.requestCode} · ${paying.worker || "-"} · ${fmtMoney(paying.cost)}\n记下今天已经付了。支出已经算在 ${paying.month ?? "—"}，不会再算一次；出了钱工钱就不能改。`,
            `${paying.requestCode} · ${paying.worker || "-"} · ${fmtMoney(paying.cost)}\nRecords it as paid today. The expense is already in ${paying.month ?? "—"} and won't be counted again; the wage can't be changed after this.`
          )}
          confirmLabel={t("确定出钱", "Mark paid")}
          onConfirm={() => pay(paying)}
          onCancel={() => setPaying(null)}
        />
      )}
    </>
  );
}
