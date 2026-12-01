"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { paymentTypeLabelLocale } from "@/lib/config";
import { fmtMoney, fmtDate } from "@/lib/format";
import { useLanguage } from "@/components/LanguageProvider";

interface Row {
  paymentCode: string;
  amountDue: number;
  amountPaid: number;
  status: string;
  dueDate: string | null;
  paidDate: string | null;
  notes: string | null;
}
interface DuplicateGroup {
  contractCode: string;
  tenantName: string;
  type: string;
  periodMonth: string | null;
  totalAmountDue: number;
  /** Why it's flagged, in words (Chinese). */
  reason?: string;
  rows: Row[];
}

export default function DuplicateCheckClient() {
  const { locale, t } = useLanguage();
  const [duplicates, setDuplicates] = useState<DuplicateGroup[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/contracts/duplicate-bills-check");
      const data = await res.json();
      if (!data.success) {
        setError(data.message);
        return;
      }
      setDuplicates(data.duplicates);
    } catch {
      setError(t("出错，请稍后再试", "Something went wrong — please try again later"));
    }
  }, [t]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="rounded-xl bg-white p-5 shadow-sm">
        <div className="mb-3.5 flex items-center justify-between">
          <h3 className="text-base font-semibold text-brand">🔍 {t("重复账单检查", "Duplicate Bill Check")}</h3>
          <Link href="/contracts" className="text-sm text-gray-500 hover:underline">
            ← {t("返回合同清单", "Back to Contracts")}
          </Link>
        </div>
        <div className="mb-3.5 rounded-lg bg-brand-light/40 p-3.5 text-sm text-gray-600">
          {t(
            "找出：① 已收比应收多（多数是同一笔钱记了 2 次，例如租客的交易单批准了，Agent 也记了收款）；② 押金 / Admin Fee 的账单加起来比合同多；③ 同一个月的房租 / 车位账单加起来比月租多。同一个项目分几次付（booking + balance、一张账单分 2 次付）是正常的，不会列出来。点进合同的「收款」查看，确认哪一笔是多出来的再处理。这里只是检查，不会自动改动任何资料。",
            "Finds: ① an item with more paid than due (usually the same money recorded twice, e.g. the tenant's slip approved and the Agent's payment too); ② deposit / admin fee bills adding up to more than the contract; ③ one month's rent / carpark bills adding up to more than the monthly amount. Paying one item in parts (booking + balance, a bill paid in two) is normal and isn't listed. Open the contract's 收款 to see which one is extra before fixing it. This page is read-only — it never changes anything itself."
          )}
        </div>

        {error && <div className="text-sm text-red-600">{error}</div>}
        {!duplicates && !error && <div className="text-sm text-gray-500">{t("检查中...", "Checking...")}</div>}
        {duplicates && duplicates.length === 0 && (
          <div className="py-8 text-center text-sm text-gray-400">✅ {t("没有发现重复账单", "No duplicate bills found")}</div>
        )}

        {duplicates && duplicates.length > 0 && (
          <div className="mb-2 text-xs text-gray-500">{t(`共 ${duplicates.length} 组重复`, `${duplicates.length} groups total`)}</div>
        )}
        {duplicates && duplicates.length > 0 && (
          <div className="space-y-3">
            {duplicates.map((g, i) => (
              <div key={i} className="rounded-lg border border-red-200 bg-red-50/40 p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <Link href={`/contracts/${g.contractCode}`} className="font-semibold text-brand hover:underline">
                      {g.contractCode}
                    </Link>{" "}
                    · {g.tenantName} ·{" "}
                    <span className="font-semibold">{paymentTypeLabelLocale(g.type, null, locale)}</span>
                    {g.periodMonth ? ` (${g.periodMonth})` : ""}
                  </div>
                  <div className="text-sm font-semibold text-red-600">
                    {g.reason ?? `${g.rows.length} ${t("笔, 合计", "rows, total")} ${fmtMoney(g.totalAmountDue)}`}
                  </div>
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-gray-500">
                      <th className="py-1 pr-2">{t("账单号", "Bill #")}</th>
                      <th className="py-1 pr-2">{t("应收", "Due")}</th>
                      <th className="py-1 pr-2">{t("已收", "Paid")}</th>
                      <th className="py-1 pr-2">{t("状态", "Status")}</th>
                      <th className="py-1 pr-2">{t("到期日", "Due Date")}</th>
                      <th className="py-1 pr-2">{t("付款日", "Paid Date")}</th>
                      <th className="py-1">{t("备注", "Notes")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => (
                      <tr key={r.paymentCode} className="border-t border-red-100">
                        <td className="py-1 pr-2">{r.paymentCode}</td>
                        <td className="py-1 pr-2">{fmtMoney(r.amountDue)}</td>
                        <td className="py-1 pr-2">{fmtMoney(r.amountPaid)}</td>
                        <td className="py-1 pr-2">{r.status}</td>
                        <td className="py-1 pr-2">{fmtDate(r.dueDate)}</td>
                        <td className="py-1 pr-2">{fmtDate(r.paidDate)}</td>
                        <td className="py-1">{r.notes || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
