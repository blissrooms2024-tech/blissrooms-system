/**
 * Which month a payment counts in — docs/RULES.md 第 20 条 (Chloe 10/12/2026). One rule for the
 * 单位月报, P&L, 财务总览, 收入报表 and 会计导出, so their numbers always agree:
 *  - 房租、车位: the month of the bill (Payment.periodMonth) — December's rent paid early in
 *    November counts in December; paid late in January, still December;
 *  - everything else (押金、门卡押、Admin Fee、水电、罚款 …), and rent recorded without a bill
 *    month: the month the money came in (paidDate);
 *  - a 「预付租金抵扣」 row (the first full month, already paid at signing) isn't money received
 *    — the advance paid at signing is — so it counts nowhere (else that month is counted twice).
 * Pure (no database), so tests/rules.test.ts can pin it.
 */
import type { Prisma } from "@/generated/prisma/client";
import { ADVANCE_METHOD } from "@/lib/rentSchedule";

/** Counted by the month of the bill, not the day paid. */
export const BY_BILL_MONTH_TYPES = ["RENTAL", "CARPARK"] as const;

const isMonth = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}$/.test(s);

type IncomeRow = { type: string; periodMonth?: string | null; paidDate?: Date | string | null; method?: string | null };

/** "YYYY-MM" this payment counts in; null = not counted (no date, or an advance-month marker). */
export function incomeMonth(p: IncomeRow): string | null {
  if (p.method === ADVANCE_METHOD) return null;
  if ((BY_BILL_MONTH_TYPES as readonly string[]).includes(p.type) && isMonth(p.periodMonth)) return p.periodMonth;
  if (!p.paidDate) return null;
  return new Date(p.paidDate).toISOString().slice(0, 7);
}

/** Months from..to inclusive ("YYYY-MM"). */
function monthList(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Prisma `where` for the Paid payments that may count in from..to ("YYYY-MM"; both null = all
 * time). Over-fetches a little — always keep only the rows `inIncomeRange` says yes to. */
export function incomeWhere(from: string | null, to: string | null): Prisma.PaymentWhereInput {
  const notAdvance: Prisma.PaymentWhereInput = { OR: [{ method: null }, { method: { not: ADVANCE_METHOD } }] };
  if (!from || !to) return { status: "Paid", ...notAdvance };
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  const start = new Date(Date.UTC(fy, fm - 1, 1));
  const end = new Date(Date.UTC(ty, tm, 1));
  return {
    status: "Paid",
    AND: [notAdvance, { OR: [{ paidDate: { gte: start, lt: end } }, { type: { in: [...BY_BILL_MONTH_TYPES] }, periodMonth: { in: monthList(from, to) } }] }],
  };
}

/** Does this payment count in from..to ("YYYY-MM"; both null = all time)? */
export function inIncomeRange(p: IncomeRow, from: string | null, to: string | null): boolean {
  const m = incomeMonth(p);
  if (m === null) return false;
  return !from || !to || (m >= from && m <= to);
}
