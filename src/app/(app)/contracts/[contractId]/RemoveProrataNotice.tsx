"use client";

import { useState } from "react";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtMoney } from "@/lib/format";

interface Plan {
  contractCode: string;
  commencementDate: string | null;
  moveInDate: string | null;
  prorataAmount: number;
  signingTotalNow: number;
  signingTotalAfter: number;
  relabel: { paymentCode: string; amount: number }[];
  cancel: { paymentCode: string; amount: number }[];
  money: { before: { due: number; paid: number; outstanding: number }; after: { due: number; paid: number; outstanding: number } };
  blocked: string | null;
}

/**
 * A Pro-rata on a contract whose move-in is inside the first full month (docs/RULES.md 第 3 条):
 * e.g. the tenancy starts on the 1st and the tenant moved in on the 2nd — that month is already
 * the advance, so the agreement shouldn't carry a Pro-rata line. Admin removes it here, after
 * seeing exactly what changes.
 */
export default function RemoveProrataNotice({
  contractCode,
  commencementDate,
  moveInDate,
  prorataAmount,
  onDone,
}: {
  contractCode: string;
  commencementDate: string | null;
  moveInDate: string | null;
  prorataAmount: number;
  onDone: () => void;
}) {
  const { t } = useLanguage();
  const toast = useToast();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);

  async function open() {
    setBusy(true);
    const res = await fetch(`/api/contracts/${contractCode}/remove-prorata`).then((r) => r.json()).catch(() => null);
    setBusy(false);
    if (!res?.success) return toast.danger(res?.message ?? t("系统出错，请稍后再试", "System error — please try again later"));
    if (res.plan.blocked) return toast.danger(res.plan.blocked);
    setPlan(res.plan);
  }

  async function confirm() {
    setPlan(null);
    setBusy(true);
    const res = await fetch(`/api/contracts/${contractCode}/remove-prorata`, { method: "POST" }).then((r) => r.json()).catch(() => null);
    setBusy(false);
    if (res?.success) {
      toast.success(res.message);
      onDone();
    } else {
      toast.danger(res?.message ?? t("系统出错，请稍后再试", "System error — please try again later"));
    }
  }

  const same = plan && JSON.stringify(plan.money.before) === JSON.stringify(plan.money.after);

  return (
    <div className="card border border-amber-200 bg-amber-50/70">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 text-sm text-gray-800">
          <div className="font-semibold text-amber-900">{t("这份合同不应该有 Pro-rata", "This contract shouldn't have a pro-rata")}</div>
          <p className="mt-1 leading-relaxed">
            {t(
              `开始日 ${fmtDate(commencementDate)}、入住 ${fmtDate(moveInDate)}：入住日在第一个完整的月里面，那个月已经是预付租金。合约上现在多印了一行 Pro-rata ${fmtMoney(prorataAmount)}。`,
              `Starts ${fmtDate(commencementDate)}, moved in ${fmtDate(moveInDate)}: the move-in is inside the first full month, which the advance already pays. The agreement still prints a pro-rata of ${fmtMoney(prorataAmount)}.`
            )}
          </p>
        </div>
        <button type="button" className="btn-primary shrink-0 text-sm" disabled={busy} onClick={open}>
          {busy ? t("处理中...", "Working...") : t("移除 Pro-rata", "Remove pro-rata")}
        </button>
      </div>

      <ConfirmDialog
        open={!!plan}
        title={t(`移除 ${contractCode} 的 Pro-rata`, `Remove the pro-rata on ${contractCode}`)}
        confirmLabel={t("移除", "Remove")}
        onConfirm={confirm}
        onCancel={() => setPlan(null)}
        message={
          plan && (
            <ul className="list-disc space-y-1 pl-5 text-left text-sm">
              <li>
                {t(
                  `合约上的 Pro-rata ${fmtMoney(plan.prorataAmount)} 拿掉；签约总额 ${fmtMoney(plan.signingTotalNow)} → ${fmtMoney(plan.signingTotalAfter)}`,
                  `The agreement drops the pro-rata of ${fmtMoney(plan.prorataAmount)}; signing total ${fmtMoney(plan.signingTotalNow)} → ${fmtMoney(plan.signingTotalAfter)}`
                )}
              </li>
              {plan.relabel.map((b) => (
                <li key={b.paymentCode}>
                  {t(
                    `${b.paymentCode}（${fmtMoney(b.amount)} 已付）的说明改成「预付租金（第一个月）」，钱不变`,
                    `${b.paymentCode} (${fmtMoney(b.amount)}, paid) is relabelled as the first month's rent — the money stays`
                  )}
                </li>
              ))}
              {plan.cancel.map((b) => (
                <li key={b.paymentCode}>
                  {t(`${b.paymentCode}（${fmtMoney(b.amount)} 还没付）取消`, `${b.paymentCode} (${fmtMoney(b.amount)}, unpaid) is cancelled`)}
                </li>
              ))}
              <li>
                {same
                  ? t(
                      `总款 ${fmtMoney(plan.money.before.due)} / 已收 ${fmtMoney(plan.money.before.paid)} / 还欠 ${fmtMoney(plan.money.before.outstanding)}，都不变`,
                      `Total ${fmtMoney(plan.money.before.due)} / paid ${fmtMoney(plan.money.before.paid)} / owed ${fmtMoney(plan.money.before.outstanding)} — unchanged`
                    )
                  : t(
                      `还欠 ${fmtMoney(plan.money.before.outstanding)} → ${fmtMoney(plan.money.after.outstanding)}`,
                      `Owed ${fmtMoney(plan.money.before.outstanding)} → ${fmtMoney(plan.money.after.outstanding)}`
                    )}
              </li>
              <li>{t("按错可以在活动记录「恢复」", "Pressed by mistake? Restore it from the activity log")}</li>
            </ul>
          )
        }
      />
    </div>
  );
}
