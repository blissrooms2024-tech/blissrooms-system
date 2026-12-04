/**
 * 会计 — docs/RULES.md 第 20 条. The bookkeeping rules behind 会计导出 (the Excel the accountant
 * files the books and taxes from). Pure functions only, so tests/rules.test.ts can lock them;
 * src/lib/accountingExport.ts reads the database and builds the workbook with them.
 *
 * Malaysian rules this follows (checked 4/12/2026 — the final word is LHDN's own pages):
 *  - Residential rental is outside SST, so no service tax is charged on rent.
 *  - Refundable deposits are money owed back to the tenant (a liability), not income.
 *  - Commission paid to an individual agent goes on Form CP58 (given to the agent by 31 March).
 *    An agent paid more than RM100,000 by the company in one year: from the next year the
 *    company withholds 2% of what it pays them (section 107D).
 *  - An enterprise (Form B / P) reports by calendar year, so the export defaults to a whole year.
 */
import { isDepositLiabilityType } from "./config";

/** Section 107D: more than this paid to one agent in a year → withhold 2% the next year. */
export const WHT_107D_THRESHOLD = 100_000;
export const WHT_107D_RATE = 0.02;

export function needsWht107D(paidInYear: number): boolean {
  return paidInYear > WHT_107D_THRESHOLD;
}

/** What a received payment is in the books. */
export type ReceiptClass = "REVENUE" | "DEPOSIT" | "ADVANCE";
export function receiptClass(type: string): ReceiptClass {
  if (type === "CREDIT") return "ADVANCE";
  return isDepositLiabilityType(type) ? "DEPOSIT" : "REVENUE";
}
export const RECEIPT_CLASS_LABELS: Record<ReceiptClass, string> = {
  REVENUE: "收入 Revenue",
  DEPOSIT: "押金（负债）Deposit held",
  ADVANCE: "预收 Advance",
};

/** The deposits (押金、水电押金、门卡押金) a contract's tenant has paid: still owed back to them? */
export type DepositState = "HELD" | "CHECK_REFUND" | "FORFEITED" | "CARRIED_OVER";
export const DEPOSIT_TYPES = ["DEPOSIT", "UTILITIES", "ACCESS_CARD"] as const;

export function depositState(c: { status: string; bookingForfeitedAt?: Date | string | null }): DepositState {
  // 取消 + 没收 Booking: kept by the company, nothing to refund (RULES 第 5 条).
  if (c.bookingForfeitedAt) return "FORFEITED";
  // Renewed: the deposits were carried into the new contract (a "续约带过来" payment there).
  if (c.status === "RENEWED") return "CARRIED_OVER";
  // Ended: refund within 30 working days of the keys (RULES 第 12 条) — the system has no refund
  // record yet, so the accountant checks it was paid back.
  if (["MOVED_OUT", "TERMINATED", "EXPIRED"].includes(c.status)) return "CHECK_REFUND";
  return "HELD";
}
export const DEPOSIT_STATE_LABELS: Record<DepositState, string> = {
  HELD: "还拿着（欠租客）",
  CHECK_REFUND: "合约已结束：确认退了没有",
  FORFEITED: "已没收（不用退，算收入）",
  CARRIED_OVER: "续约带到新合同",
};
/** Still on the books as owed to tenants (the 押金负债 total). */
export const depositOwed = (s: DepositState) => s === "HELD" || s === "CHECK_REFUND";

/** The period to export: a whole year (default, for Form B / P) or one month. */
export function accountingRange(sp: { year?: string | null; month?: string | null }, now = new Date()):
  | { from: string; to: string; label: string }
  | { error: string } {
  if (sp.month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month)) return { error: "月份格式不对, 要 YYYY-MM" };
    return { from: sp.month, to: sp.month, label: sp.month };
  }
  const year = sp.year ? Number(sp.year) : now.getFullYear();
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return { error: "年份不对" };
  return { from: `${year}-01`, to: `${year}-12`, label: String(year) };
}

/** [start, end) of a YYYY-MM range — the same month boundaries as the P&L, so the totals match. */
export function rangeBounds(from: string, to: string): { start: Date; end: Date } {
  const [ty, tm] = to.split("-").map(Number);
  return { start: new Date(`${from}-01T00:00:00.000Z`), end: new Date(Date.UTC(ty, tm, 1)) };
}

/** Sum per key, to the sen. */
export function totalsBy<T>(rows: T[], key: (r: T) => string, amount: (r: T) => number): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(key(r), Math.round(((out.get(key(r)) ?? 0) + amount(r)) * 100) / 100);
  return out;
}
