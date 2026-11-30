"use client";

import { Fragment, type ReactNode } from "react";
import { fmtDate, fmtMoney } from "@/lib/format";
import { useT } from "@/components/LanguageProvider";
import { IconChevronLeft, IconChevronRight } from "@/components/icons";
import type { Overview, Period } from "./FinanceOverviewClient";
import RoomRef, { UnitRef } from "@/components/RoomRef";

const DEPOSIT_TYPES: Record<string, [string, string]> = {
  DEPOSIT: ["押金", "Security"],
  UTILITIES: ["水电押", "Utilities"],
  ACCESS_CARD: ["门卡押", "Access card"],
};

const shiftMonth = (ym: string, by: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

function Row({ label, value, strong, tone }: { label: ReactNode; value: number; strong?: boolean; tone?: "good" | "bad" }) {
  const color = tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-rose-600" : "text-gray-900";
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 ${strong ? "border-t border-gray-100 pt-2 font-semibold" : ""}`}>
      <span className={`min-w-0 text-[13.5px] ${strong ? "text-gray-900" : "text-gray-600"}`}>{label}</span>
      <span className={`shrink-0 text-[14px] tabular-nums ${color} ${strong ? "font-semibold" : "font-medium"}`}>{fmtMoney(value)}</span>
    </div>
  );
}

function Card({ title, total, children }: { title: string; total?: number; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-white px-4 py-3 shadow-sm">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-gray-900">{title}</h2>
        {total !== undefined && <span className="text-[15px] font-semibold tabular-nums text-gray-900">{fmtMoney(total)}</span>}
      </div>
      {children}
    </section>
  );
}

/** A tap-to-open list under a card: "看 12 笔收款". */
function More({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group mt-1 border-t border-gray-100 pt-2">
      <summary className="flex cursor-pointer list-none items-center justify-between py-1 text-[13px] font-medium text-brand [&::-webkit-details-marker]:hidden">
        {label}
        <IconChevronRight size={16} className="transition-transform group-open:rotate-90" />
      </summary>
      <ul className="mt-1 divide-y divide-gray-100">{children}</ul>
    </details>
  );
}

/** "a · b · c" for a mix of text and code pills; empty parts are skipped. */
function dots(parts: ReactNode[]) {
  return parts
    .filter((p) => p !== null && p !== undefined && p !== false && p !== "")
    .map((p, i) => (
      <Fragment key={i}>
        {i > 0 && " · "}
        {p}
      </Fragment>
    ));
}

/** "PXC-2503 [PXC2503] Pixel City 25-03" — a unit as it reads everywhere else. */
function UnitTitle({ code, name }: { code: string; name: string }) {
  return (
    <>
      {code} <UnitRef propertyCode={code} /> {name}
    </>
  );
}

function Line({ title, sub, amount }: { title: ReactNode; sub: ReactNode; amount: ReactNode }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <span className="min-w-0">
        <span className="block truncate text-[13.5px] font-medium text-gray-900">{title}</span>
        <span className="block text-[12px] leading-snug text-gray-500">{sub}</span>
      </span>
      <span className="shrink-0 text-[13.5px] font-medium tabular-nums text-gray-900">{amount}</span>
    </li>
  );
}

/**
 * 财务总览 on a phone: numbers you can read at a glance instead of the printed report squeezed
 * onto a small screen. The month (or year) is switched from a bar at the bottom, where a thumb
 * reaches; every list is folded away until it's asked for. Printing still uses the full report.
 */
export default function FinancePhone({
  data,
  error,
  period,
  setPeriod,
  month,
  setMonth,
  year,
  setYear,
  onPrint,
}: {
  data: Overview | null;
  error: string;
  period: Period;
  setPeriod: (p: Period) => void;
  month: string;
  setMonth: (m: string) => void;
  year: number;
  setYear: (y: number) => void;
  onPrint: () => void;
}) {
  const t = useT();
  const nowMonth = new Date().toISOString().slice(0, 7);
  const nowYear = new Date().getFullYear();
  const monthLabel = (() => {
    const [y, m] = month.split("-");
    return t(`${y}年${Number(m)}月`, new Date(Number(y), Number(m) - 1, 1).toLocaleString("en", { month: "short", year: "numeric" }));
  })();
  // The range on screen, named the way the bar shows it: "2026年11月", "2026年", "累计".
  const rangeLabel = period === "month" ? monthLabel : period === "year" ? t(`${year}年`, String(year)) : t("累计", "All time");

  return (
    <div className="app-type space-y-3 pb-16">
      <div className="flex items-start justify-between gap-3 px-1">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">{t("财务总览", "Finance overview")}</h1>
          <p className="text-[12.5px] text-gray-500">{t("现金流、应付和押金", "Cash flow, obligations and deposits")}</p>
        </div>
        {data && (
          <button type="button" onClick={onPrint} className="rounded-full bg-white px-3 py-1.5 text-[12.5px] font-medium text-gray-700 shadow-sm ring-1 ring-gray-200">
            {t("打印 / PDF", "Print / PDF")}
          </button>
        )}
      </div>

      {error && <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      {!data && !error && <p className="px-1 py-6 text-center text-sm text-gray-400">{t("载入中…", "Loading…")}</p>}

      {data && (
        <>
          <section className="rounded-2xl bg-white px-4 py-3.5 shadow-sm">
            <p className="text-[12.5px] text-gray-500">{t(`${rangeLabel} 净现金流（收 − 支）`, `${rangeLabel} · net cash flow (in − out)`)}</p>
            <p className={`mt-0.5 text-[28px] font-semibold leading-tight tabular-nums ${data.cashFlow.netCashFlow >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
              {fmtMoney(data.cashFlow.netCashFlow)}
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-gray-50 px-3 py-2">
                <p className="text-[11.5px] text-gray-500">{t("收进来", "Money in")}</p>
                <p className="text-[15px] font-semibold tabular-nums text-gray-900">{fmtMoney(data.cashFlow.income.total)}</p>
              </div>
              <div className="rounded-xl bg-gray-50 px-3 py-2">
                <p className="text-[11.5px] text-gray-500">{t("付出去", "Money out")}</p>
                <p className="text-[15px] font-semibold tabular-nums text-gray-900">{fmtMoney(data.cashFlow.outflow.total)}</p>
              </div>
            </div>
            <div className="mt-2">
              <Row label={t("营业收入（损益表，不含押金）", "Revenue (P&L, excl. deposits)")} value={data.cashFlow.income.revenueTotal} />
            </div>
          </section>

          <Card title={t("收入", "Money in")} total={data.cashFlow.income.total}>
            <Row label={t("房租", "Rent")} value={data.cashFlow.income.rental} />
            <Row label={t("押金（代收，要退的）", "Deposits (held, refundable)")} value={data.cashFlow.income.deposits} />
            <Row label={t("其他收费（Admin fee、车位、冷气、电费、罚款等）", "Other charges (admin fee, parking, aircon, electricity, late fees…)")} value={data.cashFlow.income.other} />
            {data.cashFlow.transactions.length > 0 ? (
              <More label={t(`看 ${data.cashFlow.transactions.length} 笔收款`, `See ${data.cashFlow.transactions.length} payment(s)`)}>
                {data.cashFlow.transactions.map((x, i) => (
                  <Line
                    key={i}
                    title={x.tenantName}
                    sub={dots([
                      fmtDate(x.paidDate),
                      x.roomCode || x.carparkCode ? (
                        <>
                          {x.roomCode || x.carparkCode} <RoomRef roomCode={x.roomCode || x.carparkCode} />
                        </>
                      ) : (
                        x.contractCode
                      ),
                      `${x.typeLabel}${x.periodMonth ? `（${x.periodMonth}）` : ""}`,
                      x.method,
                    ])}
                    amount={fmtMoney(x.amount)}
                  />
                ))}
              </More>
            ) : (
              <p className="pt-1 text-[12.5px] text-gray-400">{t("这段时间没有收款", "No payments in this period")}</p>
            )}
          </Card>

          <Card title={t("支出（已付）", "Money out (paid)")} total={data.cashFlow.outflow.total}>
            <Row label={t("Agent 佣金", "Agent commission")} value={data.cashFlow.outflow.commissionPaid} />
            <Row label={t("维修（报修工单）", "Repairs (work orders)")} value={data.cashFlow.outflow.maintenancePaid} />
            <Row label={t("楼盘支出（水电、Wifi、清洁等）", "Property costs (utilities, wifi, cleaning…)")} value={data.cashFlow.outflow.expensePaid} />
            {data.cashFlow.expenseTransactions.length > 0 && (
              <More label={t(`看 ${data.cashFlow.expenseTransactions.length} 笔楼盘支出`, `See ${data.cashFlow.expenseTransactions.length} property cost(s)`)}>
                {data.cashFlow.expenseTransactions.map((e, i) => (
                  <Line
                    key={i}
                    title={e.label}
                    sub={dots([
                      fmtDate(e.expenseDate),
                      e.propertyCode ? <UnitTitle code={e.propertyCode} name={e.propertyName} /> : t("公司开销", "Company overhead"),
                      e.notes,
                    ])}
                    amount={fmtMoney(e.amount)}
                  />
                ))}
              </More>
            )}
          </Card>

          <Card title={t("固定应付（预估）", "Fixed obligations (estimate)")} total={data.obligations.total}>
            <Row
              label={
                period === "year"
                  ? t(`Owner 租金（${data.obligations.monthsInRange} 个月）`, `Owner rent (${data.obligations.monthsInRange} months)`)
                  : period === "all"
                    ? t("Owner 租金（目前每月）", "Owner rent (per month now)")
                    : t(`Owner 租金（${monthLabel}）`, `Owner rent (${monthLabel})`)
              }
              value={data.obligations.ownerRentalObligation}
            />
            <Row label={t("Landlord 净额（已收 × (1 − 管理费)）", "Landlord net (collected × (1 − fee))")} value={data.obligations.landlordPayoutPeriod} />
            <p className="pb-1 pt-0.5 text-[11.5px] leading-snug text-gray-400">
              {t("按楼盘设定算出来的，不是已付款的记录。", "Worked out from each unit's settings — not a record of payments made.")}
            </p>
            {data.obligations.masterLeaseProperties.length + data.obligations.managedProperties.length > 0 && (
              <More label={t("看每个单位", "See each unit")}>
                {data.obligations.masterLeaseProperties.map((p) => (
                  <Line
                    key={`m-${p.propertyCode}`}
                    title={<UnitTitle code={p.propertyCode} name={p.name} />}
                    sub={[t("整租", "Master lease"), p.landlord, p.ownerDeposit !== null ? t(`押金 ${fmtMoney(p.ownerDeposit)}`, `deposit ${fmtMoney(p.ownerDeposit)}`) : null].filter(Boolean).join(" · ")}
                    amount={t(`${fmtMoney(p.ownerRentalAmount)}/月`, `${fmtMoney(p.ownerRentalAmount)}/mo`)}
                  />
                ))}
                {data.obligations.managedProperties.map((p) => (
                  <Line
                    key={`g-${p.propertyCode}`}
                    title={<UnitTitle code={p.propertyCode} name={p.name} />}
                    sub={[t("代管", "Managed"), p.landlord, t(`管理费 ${(p.feeRate * 100).toFixed(1)}%`, `fee ${(p.feeRate * 100).toFixed(1)}%`), t(`已收 ${fmtMoney(p.collected)}`, `collected ${fmtMoney(p.collected)}`)]
                      .filter(Boolean)
                      .join(" · ")}
                    amount={fmtMoney(p.payout)}
                  />
                ))}
              </More>
            )}
          </Card>

          <Card title={t("押金（截至今天）", "Deposits (as of today)")}>
            <Row label={t(`租客押金，我们拿着（${data.deposits.tenant.heldContractCount} 份合同）`, `Tenant deposits we hold (${data.deposits.tenant.heldContractCount} contracts)`)} value={data.deposits.tenant.totalHeld} />
            <Row label={t("已付 Owner 押金（会退给我们）", "Owner deposits we paid (refundable)")} value={data.deposits.owner.total} />
            <Row label={t("净押金部位（Owner 押金 − 租客押金）", "Net deposit position (owner − tenant)")} value={data.deposits.netExposure} strong tone={data.deposits.netExposure >= 0 ? "good" : "bad"} />
            <More label={t("按类型、按单位看", "By type and by unit")}>
              {Object.entries(data.deposits.tenant.byType).map(([type, v]) => (
                <Line
                  key={type}
                  title={DEPOSIT_TYPES[type] ? t(DEPOSIT_TYPES[type][0], DEPOSIT_TYPES[type][1]) : type}
                  sub={v.forfeited > 0 ? t(`已没收 ${fmtMoney(v.forfeited)}`, `forfeited ${fmtMoney(v.forfeited)}`) : t("持有中", "held")}
                  amount={fmtMoney(v.held)}
                />
              ))}
              {data.deposits.tenant.byProperty.map((p) => (
                <Line key={p.propertyCode} title={<UnitTitle code={p.propertyCode} name={p.name} />} sub={t("租客押金持有中", "Tenant deposits held")} amount={fmtMoney(p.amount)} />
              ))}
            </More>
          </Card>

          <Card title={t("借贷分类汇总（会计用）", "Debit & credit summary (for the accounts)")}>
            <More label={t("打开", "Open")}>
              <Line title={t("现金 / 银行（借方）", "Cash / bank (debit)")} sub={t("这段时间收进来的全部", "Everything received in the period")} amount={fmtMoney(data.cashFlow.income.total)} />
              <Line title={t("房租（贷方）", "Rental income (credit)")} sub={t("营业收入", "Revenue")} amount={fmtMoney(data.cashFlow.income.rental)} />
              <Line title={t("其他收费（贷方）", "Other income (credit)")} sub={t("营业收入", "Revenue")} amount={fmtMoney(data.cashFlow.income.other)} />
              <Line title={t("代收押金（贷方）", "Deposits payable (credit)")} sub={t("负债，以后要退", "A liability — to be refunded")} amount={fmtMoney(data.cashFlow.income.deposits)} />
            </More>
          </Card>
        </>
      )}

      {/* The period switch sits just above the tab bar, where a thumb reaches. */}
      <div
        className="fixed inset-x-0 z-20 border-t border-gray-200/80 bg-white/95 px-3 py-2 backdrop-blur"
        style={{ bottom: "calc(51px + env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2">
          <div className="flex rounded-full bg-gray-100 p-0.5" role="group" aria-label={t("时间范围", "Period")}>
            {(["month", "year", "all"] as Period[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                aria-pressed={period === p}
                className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold ${period === p ? "bg-white text-brand shadow-sm" : "text-gray-500"}`}
              >
                {p === "month" ? t("月", "Month") : p === "year" ? t("年", "Year") : t("累计", "All")}
              </button>
            ))}
          </div>
          {period === "all" ? (
            <span className="pr-2 text-[13px] font-medium text-gray-500">{t("从开始到今天", "Since the start")}</span>
          ) : (
            <div className="flex items-center">
              <button
                type="button"
                aria-label={t("上一个", "Previous")}
                onClick={() => (period === "month" ? setMonth(shiftMonth(month, -1)) : setYear(year - 1))}
                className="rounded-full p-2 text-gray-600 active:bg-gray-100"
              >
                <IconChevronLeft size={18} />
              </button>
              <label className="relative block min-w-[5.5rem] text-center text-[14px] font-semibold tabular-nums text-gray-900">
                {period === "month" ? monthLabel : t(`${year}年`, String(year))}
                {period === "month" && (
                  <input
                    type="month"
                    value={month}
                    max={nowMonth}
                    onChange={(e) => e.target.value && setMonth(e.target.value)}
                    aria-label={t("选月份", "Pick a month")}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                )}
              </label>
              <button
                type="button"
                aria-label={t("下一个", "Next")}
                disabled={period === "month" ? month >= nowMonth : year >= nowYear}
                onClick={() => (period === "month" ? setMonth(shiftMonth(month, 1)) : setYear(year + 1))}
                className="rounded-full p-2 text-gray-600 active:bg-gray-100 disabled:text-gray-300"
              >
                <IconChevronRight size={18} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
