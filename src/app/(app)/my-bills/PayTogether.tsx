"use client";

import { useState } from "react";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { paymentTypeLabelLocale } from "@/lib/config";
import { fmtMoney } from "@/lib/format";
import { readAsDataURL, isOversized } from "@/lib/imageUpload";
import FilePicker from "@/components/FilePicker";

export interface WaitingBill {
  id: string;
  type: string;
  customLabel: string | null;
  periodMonth: string | null;
  amountDue: number;
  status: string;
}

/**
 * 一起付 — pay several bills (e.g. this month's rent + car park) with one bank transfer and upload
 * one slip. Shown when 2+ bills are waiting for a slip. Every bill is ticked by default; untick
 * any you're not paying now. Each bill stays its own record; Admin reviews them as one.
 */
export default function PayTogether({ contractCode, bills, onDone }: { contractCode: string; bills: WaitingBill[]; onDone: () => void }) {
  const { locale, t } = useLanguage();
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(bills.map((b) => b.id)));
  const [busy, setBusy] = useState(false);
  // How much they transferred in total — required, so Admin checks it against the bank.
  const [amount, setAmount] = useState("");
  const amountN = Number(amount);

  const chosen = bills.filter((b) => picked.has(b.id));
  const total = Math.round(chosen.reduce((s, b) => s + b.amountDue, 0) * 100) / 100;

  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function upload(file: File) {
    if (chosen.length < 2) {
      toast.warning(t("一起付要选 2 张或以上；只付 1 张请在下面那张账单上传。", "Pick 2 or more bills — for just one, upload on that bill below."));
      return;
    }
    if (!(amountN > 0)) {
      toast.warning(t("请先填转了多少钱", "Please enter how much you transferred first"));
      return;
    }
    if (isOversized(file)) {
      toast.warning(t("文件太大(超过3MB)，请压缩", "File too large (over 3MB) — please compress it"));
      return;
    }
    setBusy(true);
    try {
      const dataUrl = await readAsDataURL(file);
      const res = await fetch(`/api/contracts/${contractCode}/bills/pay-together`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentIds: chosen.map((b) => b.id), dataUrl, amount: amountN }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        onDone();
      } else toast.danger(data.message);
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-3 rounded-xl border-2 border-brand/25 bg-brand-light/30 p-3">
      <h2 className="text-[15px] font-semibold text-gray-900">{t("一起付", "Pay together")}</h2>
      <p className="mt-0.5 text-xs text-gray-600">
        {t("一次转账付几张账单（例如房租 + 车位），只要上传一张收据。", "Paid several bills (e.g. rent + car park) in one transfer? Upload one slip for all of them.")}
      </p>
      <ul className="mt-2 divide-y divide-gray-100 rounded-lg bg-white">
        {bills.map((b) => (
          <li key={b.id}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-brand" checked={picked.has(b.id)} onChange={() => toggle(b.id)} />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-gray-800">{paymentTypeLabelLocale(b.type, b.customLabel, locale)}</span>
                {b.periodMonth && <span className="ml-1.5 text-xs text-gray-400">({b.periodMonth})</span>}
                {b.status === "REJECTED" && <span className="ml-1.5 text-xs font-medium text-rose-600">{t("被拒绝，要重新上传", "rejected — re-upload")}</span>}
              </span>
              <span className="shrink-0 tabular-nums text-gray-700">{fmtMoney(b.amountDue)}</span>
            </label>
          </li>
        ))}
        <li className="flex items-center justify-between px-3 py-2.5 text-sm font-semibold">
          <span>{t(`总额（${chosen.length} 张）`, `Total (${chosen.length})`)}</span>
          <span className="tabular-nums text-brand">{fmtMoney(total)}</span>
        </li>
      </ul>
      <p className="mt-2 text-xs text-gray-600">
        {t(`请转账 ${fmtMoney(total)}，然后：`, `Transfer ${fmtMoney(total)}, then:`)}
      </p>
      <label className="mt-1 block text-xs text-gray-600">
        {t("1. 你转了多少钱？（照银行收据填）", "1. How much did you transfer? (as on the bank slip)")}
        <div className="mt-1 flex items-center gap-1.5">
          <span className="text-sm text-gray-500">RM</span>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={total.toFixed(2)}
            className="h-10 w-36 rounded-lg border border-gray-200 bg-white px-2.5 text-base tabular-nums focus:border-brand focus:outline-none sm:text-sm"
          />
        </div>
      </label>
      {amountN > 0 && Math.round(amountN * 100) !== Math.round(total * 100) && (
        <p className="mt-1 text-xs text-amber-700">
          {amountN < total
            ? t(`比总额少 ${fmtMoney(total - amountN)}，先付最旧的账单，剩下的之后要再付。`, `${fmtMoney(total - amountN)} less than the total — the oldest bills are paid first; the rest is still due.`)
            : t(`比总额多 ${fmtMoney(amountN - total)}，多出的先付你其他还没付的账单（例如迟交罚款），再有剩就抵下次账单。`, `${fmtMoney(amountN - total)} more than the total — the extra pays your other unpaid bills (e.g. late penalties) first, then your next bills.`)}
        </p>
      )}
      <p className="mt-1.5 text-xs text-gray-600">{t("2. 选收据图片", "2. Choose the slip")}</p>
      <FilePicker
        className="mt-1"
        accept="image/*,application/pdf"
        disabled={busy || chosen.length < 2 || !(amountN > 0)}
        onFiles={(f) => f[0] && upload(f[0])}
      />
      {busy && <p className="mt-1 text-xs text-gray-500">{t("上传中…", "Uploading…")}</p>}
    </div>
  );
}
