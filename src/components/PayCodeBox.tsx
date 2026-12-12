"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";

export type PayCodeKind = "claim" | "repair" | "commission";

/** The number this payment will get (ECF / MNT / ACC + 年月 + 第几张, src/lib/payCode.ts), for the
 *  pay page to show before paying. Changes with the payment month. */
export function usePayCode(kind: PayCodeKind, paidAt: string): { code: string | null; error: string } {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(paidAt) ? paidAt : "";
  const [got, setGot] = useState<{ day: string; code: string | null; error: string }>({ day: "", code: null, error: "" });
  useEffect(() => {
    if (!day) return;
    let live = true;
    fetch(`/api/pay-codes/next?kind=${kind}&date=${day}`)
      .then((r) => r.json())
      .then((d) => {
        if (live) setGot({ day, code: d.success ? d.code : null, error: d.success ? "" : d.message || "拿不到编号" });
      })
      .catch(() => {
        if (live) setGot({ day, code: null, error: "网络不稳，拿不到编号，请关掉再打开" });
      });
    return () => {
      live = false;
    };
  }, [kind, day]);
  return got.day === day && day ? { code: got.code, error: got.error } : { code: null, error: "" };
}

/** 出钱之前先给编号 (Chloe 12/12/2026): the bank transfer reference carries it, so the bank
 *  statement can be matched to the 付款单 later (对账). Recording the payment uses exactly it. */
export default function PayCodeBox({ code, error }: { code: string | null; error: string }) {
  const { t } = useLanguage();
  const toast = useToast();
  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast.success(t(`已复制 ${code}`, `Copied ${code}`));
    } catch {
      toast.warning(t("复制不到，请自己抄下编号", "Couldn't copy — please write the number down"));
    }
  }
  return (
    <div className="rounded-xl border-2 border-violet-200 bg-violet-50 px-3 py-2.5">
      <div className="text-xs font-semibold text-brand">{t("银行转账 reference 写这个编号（以后对账用）", "Put this number in the bank transfer reference (to match it later)")}</div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="font-mono text-xl font-bold tracking-wide text-gray-900">{code ?? (error ? "—" : t("拿编号中…", "Getting the number…"))}</span>
        {code && (
          <button type="button" onClick={copy} className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white">
            {t("复制", "Copy")}
          </button>
        )}
      </div>
      {error ? (
        <div className="mt-1 text-xs text-red-600">{error}</div>
      ) : (
        <div className="mt-1 text-[11px] text-gray-500">{t("按确认时，付款单就用这个编号。", "The voucher gets this number when you confirm.")}</div>
      )}
    </div>
  );
}
