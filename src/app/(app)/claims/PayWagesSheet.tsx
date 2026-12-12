"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Modal from "@/components/Modal";
import PayCodeBox, { usePayCode } from "@/components/PayCodeBox";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtMoney } from "@/lib/format";
import { todayMY } from "@/lib/tenure";
import { PAYOUT_METHODS } from "@/lib/commissionPayout";
import { paidDayError, wagesTotal } from "@/lib/repairWages";
import { Place, type PayeeRow, type WageJob } from "./MaintenanceWages";

/**
 * 按人出工钱 (docs/RULES.md 第 31 条): one person's 待出钱 repairs, all ticked (or only the one the
 * 报修页 「出工钱」 came from); payment date (not later than today) and which account → one transfer
 * → one 付款单 MNTyymmnn.
 */
export default function PayWagesSheet({
  payee,
  jobs,
  only,
  onClose,
  onPaid,
}: {
  payee: PayeeRow;
  jobs: WageJob[];
  only?: string;
  onClose: () => void;
  onPaid: () => void;
}) {
  const toast = useToast();
  const router = useRouter();
  const { t } = useLanguage();
  const today = todayMY();
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(only ? [only] : jobs.map((j) => j.requestCode)));
  const [form, setForm] = useState({ paidAt: today, method: "转账", paidFrom: "" });
  const [busy, setBusy] = useState(false);
  const picked = jobs.filter((j) => ticked.has(j.requestCode));
  const total = wagesTotal(picked.map((j) => j.cost ?? 0));
  const dayErr = paidDayError(form.paidAt, today);
  // The 付款单 number for this payment — shown first, it goes in the bank transfer reference.
  const payCode = usePayCode("repair", form.paidAt);

  function toggle(code: string) {
    setTicked((s) => {
      const n = new Set(s);
      if (n.has(code)) n.delete(code);
      else n.add(code);
      return n;
    });
  }

  async function pay() {
    if (!picked.length) return toast.warning(t("请至少勾一张报修", "Tick at least one repair"));
    if (dayErr) return toast.warning(dayErr);
    if (!form.paidFrom.trim()) return toast.warning(t("请填哪个户口付", "Which account was it paid from?"));
    setBusy(true);
    try {
      const res = await fetch("/api/repair-payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payeeKey: payee.key, requestCodes: picked.map((j) => j.requestCode), ...form, voucher: payCode.code ?? undefined }),
      });
      const data = await res.json().catch(() => ({ success: false, message: t("系统出错，请稍后再试", "System error — please try again later") }));
      if (data.success) {
        toast.success(data.message);
        onPaid();
        router.push(`/repair-vouchers/${data.payoutCode}`);
      } else toast.warning(data.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} wide>
      <h3 className="text-lg font-bold text-brand">{t("出工钱", "Pay repair wages")}</h3>
      <div className="mb-3 text-sm text-gray-600">
        <b>{payee.name}</b>
        {payee.kind !== "CONTRACTOR" && payee.contractorName && ` · ${payee.contractorName}`}
        {payee.code && <span className="text-gray-400"> · {payee.code}</span>}
        <div className="text-xs text-gray-500">
          {payee.bankName} · {payee.bankAccountName} · {payee.bankAccountNumber}
        </div>
      </div>

      <div className="mb-3">
        <PayCodeBox code={payCode.code} error={payCode.error} />
      </div>
      <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
        {jobs.map((j) => (
          <label key={j.requestCode} className="flex cursor-pointer items-start gap-2.5 px-3 py-2 text-sm hover:bg-gray-50">
            <input type="checkbox" className="mt-1" checked={ticked.has(j.requestCode)} onChange={() => toggle(j.requestCode)} />
            <span className="min-w-0 flex-1">
              <span className="text-xs text-gray-400">
                {j.requestCode} · <Place j={j} /> · {t("完成", "Done")} {fmtDate(j.completedAt)}
              </span>
              <span className="block truncate">{j.title}</span>
              {j.basis && <span className="text-xs text-gray-500">{j.basis === "RECEIPT" ? t("照收据", "per receipt") : t("照报价", "per quotation")}</span>}
            </span>
            <span className="font-semibold">{fmtMoney(j.cost ?? 0)}</span>
          </label>
        ))}
      </div>
      <div className="mt-2 flex justify-between px-1 text-sm">
        <span className="text-gray-500">{t(`勾了 ${picked.length} 张`, `${picked.length} ticked`)}</span>
        <span>
          {t("合计", "Total")} <b className="text-base">{fmtMoney(total)}</b>
        </span>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="mb-1 block text-sm text-gray-600">{t("付款日期", "Payment date")}</span>
          <input className="input" type="date" max={today} value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} />
          {dayErr && <span className="mt-0.5 block text-xs text-red-600">{dayErr}</span>}
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-gray-600">{t("付款方式", "Method")}</span>
          <select className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
            {PAYOUT_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {t(m.value, m.en)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-gray-600">{t("哪个户口付", "Paid from (account)")}</span>
          <input className="input" maxLength={80} value={form.paidFrom} onChange={(e) => setForm({ ...form, paidFrom: e.target.value })} />
        </label>
      </div>
      <p className="mt-2 text-xs text-gray-500">
        {t(
          "一次出钱 = 1 次转账 = 1 张付款单。支出已经算在完成那个月，不会再算一次；出了钱工钱就不能改。按错了在活动记录按「恢复」。",
          "One payment = one transfer = one voucher. The expense is already in the month the job was done and isn't counted again; the wage can't be changed after. Undo from the activity log."
        )}
      </p>

      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-semibold text-gray-600">
          {t("取消", "Cancel")}
        </button>
        <button type="button" disabled={busy || !picked.length || !!dayErr || !payCode.code} onClick={pay} className="btn-primary px-4 py-2 text-sm disabled:opacity-40">
          {busy ? t("处理中…", "Working…") : t(`出钱 ${fmtMoney(total)}`, `Pay ${fmtMoney(total)}`)}
        </button>
      </div>
    </Modal>
  );
}
