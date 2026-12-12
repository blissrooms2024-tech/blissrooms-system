"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import RepairVoucherDocument from "@/components/RepairVoucherDocument";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtMoney } from "@/lib/format";
import type { VoucherData } from "@/lib/repairWagesServer";

export default function RepairVoucherClient({ payoutCode }: { payoutCode: string }) {
  const toast = useToast();
  const { t } = useLanguage();
  const [r, setR] = useState<VoucherData | null>(null);
  const [error, setError] = useState("");
  const printAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch(`/api/repair-payouts/${encodeURIComponent(payoutCode)}`)
      .then((res) => res.json())
      .then((d) => (d.success ? setR(d.voucher) : setError(d.message)))
      .catch(() => setError(t("出错，请稍后再试", "Something went wrong, please try again later")));
  }, [payoutCode, t]);

  function print() {
    if (!printAreaRef.current) return;
    const w = window.open("", "_blank");
    if (!w) {
      toast.warning(t("浏览器拦截了弹出式窗口，请允许弹窗后再试一次", "Your browser blocked the pop-up window — please allow pop-ups and try again"));
      return;
    }
    w.document.write(
      `<html><head><title>Payment Voucher ${payoutCode} - Bliss Rooms</title><meta charset="utf-8">` +
        `<style>body{margin:0;padding:34px;max-width:820px;margin:auto;}@media print{@page{margin:14mm;}}</style>` +
        `</head><body>${printAreaRef.current.innerHTML}</body></html>`
    );
    w.document.close();
    setTimeout(() => w.print(), 400);
  }

  if (error) return <div className="card text-sm text-red-600">{error}</div>;
  if (!r) return <div className="card text-sm text-gray-500">{t("载入中...", "Loading...")}</div>;

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <Link href="/claims?tab=wages" className="text-sm text-brand hover:underline">
              ← {t("维修工钱", "Repair wages")}
            </Link>
            <h1 className="text-lg font-semibold text-gray-900">
              {t("维修工钱付款单", "Repair payment voucher")} {r.payoutCode}
            </h1>
            <div className="text-sm text-gray-500">
              {r.payeeName} · {t(`${r.lines.length} 张报修`, `${r.lines.length} repairs`)} · {fmtMoney(r.total)}
              {r.paidFrom && ` · ${t("从", "from")} ${r.paidFrom}`} · {t(`${r.createdByName} 出钱`, `paid by ${r.createdByName}`)}
            </div>
          </div>
          <button onClick={print} className="w-full rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-800 sm:w-auto sm:py-2">
            🖨️ {t("打印 / 存 PDF", "Print / Save PDF")}
          </button>
        </div>
        <div className="-mx-1 overflow-x-auto px-1">
          <div ref={printAreaRef} className="min-w-[620px]">
            <RepairVoucherDocument v={r} />
          </div>
        </div>
      </div>
    </div>
  );
}
