"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ClaimVoucherDocument from "@/components/ClaimVoucherDocument";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtMoney } from "@/lib/format";
import type { ClaimVoucherData } from "@/lib/claimServer";

export default function ClaimVoucherClient({ code }: { code: string }) {
  const toast = useToast();
  const { t } = useLanguage();
  const [v, setV] = useState<ClaimVoucherData | null>(null);
  const [error, setError] = useState("");
  const printAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch(`/api/claim-vouchers/${encodeURIComponent(code)}`)
      .then((res) => res.json())
      .then((d) => (d.success ? setV(d.voucher) : setError(d.message)))
      .catch(() => setError(t("出错，请稍后再试", "Something went wrong, please try again later")));
  }, [code, t]);

  function print() {
    if (!printAreaRef.current) return;
    const w = window.open("", "_blank");
    if (!w) {
      toast.warning(t("浏览器拦截了弹出式窗口，请允许弹窗后再试一次", "Your browser blocked the pop-up window — please allow pop-ups and try again"));
      return;
    }
    w.document.write(
      `<html><head><title>Payment Voucher ${code} - Bliss Rooms</title><meta charset="utf-8">` +
        `<style>body{margin:0;padding:34px;max-width:820px;margin:auto;}@media print{@page{margin:14mm;}}</style>` +
        `</head><body>${printAreaRef.current.innerHTML}</body></html>`
    );
    w.document.close();
    setTimeout(() => w.print(), 400);
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      toast.success(t(`已复制 ${code}`, `Copied ${code}`));
    } catch {
      toast.warning(t("复制不到，请自己抄下编号", "Couldn't copy — please write the number down"));
    }
  }

  if (error) return <div className="card text-sm text-red-600">{error}</div>;
  if (!v) return <div className="card text-sm text-gray-500">{t("载入中...", "Loading...")}</div>;

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <Link href="/claims" className="text-sm text-brand hover:underline">
              ← {t("报销", "Claims")}
            </Link>
            <h1 className="text-lg font-semibold text-gray-900">
              {t("报销付款单", "Claim payment voucher")} {v.voucherCode}
            </h1>
            <div className="text-sm text-gray-500">
              {v.payee.name} · {t(`${v.lines.length} 笔报销`, `${v.lines.length} claims`)} · {fmtMoney(v.total)}
              {v.paidFrom && ` · ${t("从", "from")} ${v.paidFrom}`}
              {v.paidByName && ` · ${t(`${v.paidByName} 记录`, `recorded by ${v.paidByName}`)}`}
            </div>
          </div>
          <div className="flex w-full gap-2 sm:w-auto">
            <button onClick={copyCode} className="flex-1 rounded-lg bg-brand-light px-4 py-2.5 text-sm font-semibold text-brand sm:flex-none sm:py-2">
              {t("复制编号", "Copy number")}
            </button>
            <button onClick={print} className="flex-1 rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-800 sm:flex-none sm:py-2">
              🖨️ {t("打印 / 存 PDF", "Print / Save PDF")}
            </button>
          </div>
        </div>
        <div className="-mx-1 overflow-x-auto px-1">
          <div ref={printAreaRef} className="min-w-[620px]">
            <ClaimVoucherDocument v={v} />
          </div>
        </div>
      </div>
    </div>
  );
}
