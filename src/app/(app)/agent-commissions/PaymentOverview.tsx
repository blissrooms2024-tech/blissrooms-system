"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/LanguageProvider";
import { CardTitle } from "@/components/PageUI";
import { fmtDate, fmtMoney } from "@/lib/format";
import { myDay, todayMY } from "@/lib/tenure";
import { payoutTotal } from "@/lib/commissionPayout";

export interface OverviewRow {
  agentId: string;
  agentName: string;
  commAmount: number;
  commStatus: "Paid" | "Pending" | "Waiting";
  commPaidAt: string | null;
}

interface Receipt {
  payoutCode: string;
  paidAt: string;
  agentId: string;
  agentName: string;
  count: number;
  total: number;
}

type Sums = { n: number; amt: number[] };
const sum = (s: Sums) => payoutTotal(s.amt);

/**
 * Payment Overview (docs/RULES.md 第 6 条): one line per Agent — 待发, 等入住/押金, 本月已发, 今年已发 —
 * and the 佣金 Receipts, filtered by Agent and month. `reload` changes after every payout.
 */
export default function PaymentOverview({
  rows,
  reload,
  canPay,
  onPayAgent,
}: {
  rows: OverviewRow[];
  reload: number;
  canPay: boolean;
  onPayAgent: (agentId: string) => void;
}) {
  const { t } = useLanguage();
  const today = todayMY();
  const [agentFilter, setAgentFilter] = useState("");
  const [month, setMonth] = useState("");
  const [receipts, setReceipts] = useState<Receipt[] | null>(null);

  useEffect(() => {
    const q = new URLSearchParams();
    if (agentFilter) q.set("agentId", agentFilter);
    if (month) q.set("month", month);
    fetch(`/api/commission-payouts?${q}`)
      .then((r) => r.json())
      .then((d) => setReceipts(d.success ? d.receipts : []))
      .catch(() => setReceipts([]));
  }, [agentFilter, month, reload]);

  const byAgent = new Map<string, { name: string; pending: Sums; waiting: Sums; month: Sums; year: Sums }>();
  for (const r of rows) {
    const a = byAgent.get(r.agentId) ?? {
      name: r.agentName,
      pending: { n: 0, amt: [] },
      waiting: { n: 0, amt: [] },
      month: { n: 0, amt: [] },
      year: { n: 0, amt: [] },
    };
    const add = (s: Sums) => {
      s.n++;
      s.amt.push(r.commAmount);
    };
    if (r.commStatus === "Pending") add(a.pending);
    else if (r.commStatus === "Waiting") add(a.waiting);
    else {
      const paid = myDay(r.commPaidAt) ?? "";
      if (paid.slice(0, 7) === today.slice(0, 7)) add(a.month);
      if (paid.slice(0, 4) === today.slice(0, 4)) add(a.year);
    }
    byAgent.set(r.agentId, a);
  }
  const agents = [...byAgent].sort((x, y) => x[1].name.localeCompare(y[1].name));
  const cell = (s: Sums) =>
    s.n ? (
      <>
        <div className="font-semibold tabular-nums">{fmtMoney(sum(s))}</div>
        <div className="text-xs text-gray-500">{t(`${s.n} 笔`, `${s.n}`)}</div>
      </>
    ) : (
      <span className="text-gray-300">—</span>
    );

  return (
    <div className="card">
      <CardTitle title={t("Payment Overview", "Payment Overview")} sub={t("每个 Agent 的佣金，和发出去的 Receipt", "Commission per agent, and the receipts paid out")} />

      <div className="-mx-1 mb-4 overflow-x-auto px-1">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="bg-gray-50 text-left text-gray-600">
              <th className="px-2.5 py-1.5 font-semibold">Agent</th>
              <th className="px-2.5 py-1.5 font-semibold">{t("待发", "To pay")}</th>
              <th className="px-2.5 py-1.5 font-semibold">{t("等入住/押金", "Waiting")}</th>
              <th className="px-2.5 py-1.5 font-semibold">{t("本月已发", "Paid this month")}</th>
              <th className="px-2.5 py-1.5 font-semibold">{t("今年已发", "Paid this year")}</th>
              {canPay && <th className="px-2.5 py-1.5" />}
            </tr>
          </thead>
          <tbody>
            {agents.map(([id, a]) => (
              <tr key={id} className="border-b border-gray-100 align-top">
                <td className="px-2.5 py-1.5 font-medium">{a.name}</td>
                <td className="px-2.5 py-1.5 text-amber-700">{cell(a.pending)}</td>
                <td className="px-2.5 py-1.5 text-gray-700">{cell(a.waiting)}</td>
                <td className="px-2.5 py-1.5 text-green-700">{cell(a.month)}</td>
                <td className="px-2.5 py-1.5 text-green-700">{cell(a.year)}</td>
                {canPay && (
                  <td className="px-2.5 py-1.5 text-right">
                    {a.pending.n > 0 && (
                      <button
                        onClick={() => onPayAgent(id)}
                        className="whitespace-nowrap rounded-md bg-amber-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-600"
                      >
                        {t("按人发放", "Pay agent")}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-gray-700">{t("Receipt", "Receipts")}</span>
        <select value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} className="input w-auto">
          <option value="">{t("全部 Agent", "All agents")}</option>
          {agents.map(([id, a]) => (
            <option key={id} value={id}>
              {a.name}
            </option>
          ))}
        </select>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="input w-auto" aria-label={t("月份", "Month")} />
        {(agentFilter || month) && (
          <button
            className="text-sm text-gray-500 underline"
            onClick={() => {
              setAgentFilter("");
              setMonth("");
            }}
          >
            {t("清除", "Clear")}
          </button>
        )}
      </div>
      <ReceiptTable receipts={receipts} showAgent />
    </div>
  );
}

/** The Receipts, newest first — shared with the Agent's own 我的佣金 page. */
export function ReceiptTable({ receipts, showAgent }: { receipts: Receipt[] | null; showAgent?: boolean }) {
  const { t } = useLanguage();
  if (!receipts) return <div className="py-3 text-sm text-gray-400">{t("载入中...", "Loading...")}</div>;
  if (!receipts.length) return <div className="py-3 text-sm text-gray-400">{t("还没有 Receipt", "No receipts yet")}</div>;
  return (
    <ul className="divide-y divide-gray-100">
      {receipts.map((r) => (
        <li key={r.payoutCode}>
          <Link href={`/commission-receipts/${r.payoutCode}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:bg-gray-50">
            <span className="min-w-0">
              <span className="font-semibold text-brand">{r.payoutCode}</span>
              <span className="text-gray-500">
                {" "}
                · {fmtDate(r.paidAt)}
                {showAgent && ` · ${r.agentName}`} · {t(`${r.count} 笔`, `${r.count}`)}
              </span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums">{fmtMoney(r.total)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
