/**
 * Agent 佣金 按人发放 + Receipt — docs/RULES.md 第 6 条 (Chloe 10/12/2026).
 *
 * One transfer to one Agent can pay several commissions at once; each transfer is one 佣金
 * Receipt, numbered ACC + yy + mm + nn by the month it was paid in (ACC261201 = the 1st one paid
 * in December 2026). The rules that need no database live here, so the page, the API and the
 * tests all use the same ones.
 */
import { isBossUser } from "@/lib/roles";

/** Who can pay commissions out (and so make a Receipt): Boss, Admin. */
export function canPayCommissions(u: { role: string }): boolean {
  return u.role === "ADMIN" || isBossUser(u);
}

/** Who sees every Receipt: Boss, Admin, 会计 (look only). An Agent sees only their own. */
export function canSeeAllReceipts(u: { role: string }): boolean {
  return canPayCommissions(u) || u.role === "ACCOUNTANT";
}

/** The counter a month's Receipt numbers come from: "2026-12-10" → "ACC2612". */
export function payoutPrefix(paidDay: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(paidDay);
  if (!m) throw new Error(`Bad payment date: ${paidDay}`);
  return `ACC${m[1].slice(2)}${m[2]}`;
}

/** The nth Receipt of the payment month: ("2026-12-10", 1) → "ACC261201"; ("2027-01-05", 3) →
 *  "ACC270103". Past 99 in a month it just gets longer (ACC2612100) — never reused. */
export function payoutCode(paidDay: string, seq: number): string {
  return `${payoutPrefix(paidDay)}${String(seq).padStart(2, "0")}`;
}

/** The last day of the month before `today` ("2026-12-10" → "2026-11-30"). */
export function lastMonthEnd(today: string): string {
  const [y, m] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}

/** 按人发放 ticks a 待发 commission for you when its 租约开始日 is the end of last month or earlier
 *  (paid the month after the tenancy starts). Boss / Admin can still tick or untick any. */
export function tickedByDefault(startDay: string | null, today: string): boolean {
  return !!startDay && startDay <= lastMonthEnd(today);
}

/** Only the last 4 digits of the Agent's account go on a Receipt: "5123 4567 8901" → "8901". */
export function accountLast4(accountNo: string | null | undefined): string | null {
  const digits = (accountNo ?? "").replace(/\D/g, "");
  return digits ? digits.slice(-4) : null;
}

/** Sen-exact sum of the commissions on one Receipt. */
export function payoutTotal(amounts: number[]): number {
  return Math.round(amounts.reduce((s, a) => s + Math.round(a * 100), 0)) / 100;
}

export const PAYOUT_METHODS = [
  { value: "转账", en: "Bank transfer" },
  { value: "现金", en: "Cash" },
] as const;
