"use client";

import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { CardTitle, PageTitle, PillSwitch } from "@/components/PageUI";

const SHEETS: [string, string, string, string][] = [
  ["汇总", "Summary", "收入、成本、净利润（跟 P&L 一样），押金、佣金、维修工钱合计", "Revenue, costs and net (same as P&L), deposits, commission and repairs totals"],
  ["收款明细", "Receipts", "每一笔已确认的收款：日期、编号、Room code、租客、项目；分成收入 / 押金 / 预收", "Every confirmed payment, split into revenue / deposit / advance"],
  ["支出明细", "Expenses", "每一笔支出：单位、类别、金额；报销的有报销人、店名、单据号和单据照片链接", "Every expense; claims include who, merchant, receipt no. and receipt links"],
  ["押金负债", "Deposits", "期末还拿着多少租客的押金（欠租客的钱，不是收入），哪些合约已结束要确认退了没有", "Deposits held at the end of the period (owed to tenants), and which to check were refunded"],
  ["Agent 佣金 CP58", "Agent commission (CP58)", "每个 Agent 全年拿多少（CP58，3 月 31 日前给）；超过 RM100,000 的标出来（明年扣 2%，107D）", "Per agent for the year (CP58); over RM100,000 flagged (2% withholding next year, s.107D)"],
  ["维修工钱", "Repairs pay", "付给师傅和外包的维修费，每人合计", "Repair payouts to in-house workers and contractors, per person"],
];

export default function AccountingClient() {
  const { t } = useLanguage();
  const thisYear = new Date().getFullYear();
  const [mode, setMode] = useState<"year" | "month">("year");
  const [year, setYear] = useState(thisYear);
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const href = mode === "year" ? `/api/accounting/export?year=${year}` : `/api/accounting/export?month=${month}`;
  const years = Array.from({ length: 5 }, (_, i) => thisYear - i);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageTitle
        title={t("会计导出", "Accounting export")}
        subtitle={t("做账、报税用的 Excel：一个文件，几张表", "One Excel for the books and the tax return")}
      />

      <div className="card space-y-3 p-4">
        <CardTitle title={t("期间", "Period")} sub={t("Enterprise 报税（Form B / P）按公历年", "An enterprise files Form B / P by calendar year")} />
        <PillSwitch
          label={t("期间", "Period")}
          value={mode}
          onChange={setMode}
          items={[
            { key: "year" as const, label: t("全年", "Whole year") },
            { key: "month" as const, label: t("一个月", "One month") },
          ]}
        />
        {mode === "year" ? (
          <select className="input max-w-[10rem]" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        ) : (
          <input type="month" className="input max-w-[12rem]" value={month} onChange={(e) => setMonth(e.target.value)} />
        )}
        <div>
          <a href={href} className="btn-primary inline-block">
            {t("下载 Excel", "Download Excel")}
          </a>
        </div>
      </div>

      <div className="card p-4">
        <CardTitle title={t("里面有什么", "What's inside")} />
        <ul className="mt-2 space-y-2.5 text-sm">
          {SHEETS.map(([zh, en, dzh, den]) => (
            <li key={zh}>
              <b className="text-gray-900">{t(zh, en)}</b>
              <p className="text-gray-500">{t(dzh, den)}</p>
            </li>
          ))}
        </ul>
      </div>

      <p className="px-1 text-xs text-gray-400">
        {t(
          "住宅出租不用收 SST；年营业额 RM300 万以下不强制 e-Invoice（2026 年 9 月 1 日起）。最后以 LHDN 为准。",
          "Residential rental is outside SST; e-Invoice isn't required under RM3 million a year (from 1 Sep 2026). LHDN has the final word."
        )}
      </p>
    </div>
  );
}
