/**
 * 交租、逾期、罚款 — docs/RULES.md 第 8 条. What the daily overdue job (api/cron/late-fees) does
 * with a bill still unpaid after its due date; the new-bill email and the 账单 pages say the same
 * thing from here. Pure (no database), so tests/rules.test.ts can pin every rule.
 *
 * - 罚款只罚房租、车位：每份合同每天 RM30（合约：RM30 for each day of delayed payment），
 *   不管有几张单逾期。罚款单挂在那份合同最旧的一张逾期房租 / 车位单上。
 * - 其他逾期的单（押金、水电押金、门卡押金、Admin Fee、电费、干衣机、冷气、其他）只发提醒：
 *   逾期第 1 天，之后每 3 天一次。
 * - 合约已经结束（搬走、终止、续约了、到期了），或租客账号已经停用：不罚、不发信，
 *   剩下的钱退押金时扣（第 12 条）。
 */
import { FEES } from "@/lib/config";
import { myDay, parseDay } from "@/lib/tenure";

/** The only bills fined RM30 a day. */
export const PENALTY_TYPES: readonly string[] = ["RENTAL", "CARPARK"];

/** Contract statuses whose bills still get fines and reminders. Anything else has ended. */
export const LIVE_CONTRACT_STATUSES = ["PENDING_SIGN", "ACTIVE", "EXPIRING"] as const;

/** Reminder-only bills: day 1 overdue, then every 3 days (1, 4, 7, 10 …). */
export const REMIND_EVERY_DAYS = 3;

/** The fine, per contract per day. */
export const FINE_PER_DAY = FEES.LATE_PER_DAY;

export type OverdueAction = "FINE" | "REMIND" | "NONE";

/** What an overdue bill of this type gets: a daily fine, reminders, or nothing (a fine itself,
 * or a credit-balance row, which is never a bill). */
export function overdueActionFor(type: string): OverdueAction {
  if (type === "LATE_FEE" || type === "CREDIT") return "NONE";
  return PENALTY_TYPES.includes(type) ? "FINE" : "REMIND";
}

export const finedDaily = (type: string) => overdueActionFor(type) === "FINE";

/** Whole Malaysian calendar days from the due date to `today` ("YYYY-MM-DD"): 0 = due today,
 * 1 = the first day late. Null when there's no due date. */
export function daysOverdue(dueDate: Date | string | null | undefined, today: string): number | null {
  const due = parseDay(myDay(dueDate));
  const now = parseDay(today);
  if (due === null || now === null) return null;
  return Math.round((now - due) / 86_400_000);
}

/** Reminder-only bills get an email on these days overdue. */
export const remindToday = (days: number) => days >= 1 && (days - 1) % REMIND_EVERY_DAYS === 0;

/** Fines and reminders stop once the tenancy has ended: the contract isn't live any more, or the
 * system already switched the tenant's login off (lease over + 5 days, no renewal). */
export function overdueJobApplies(contract: { status: string }, tenant: { status: string } | null | undefined): boolean {
  return (LIVE_CONTRACT_STATUSES as readonly string[]).includes(contract.status) && !!tenant && tenant.status !== "DISABLED";
}

type FinableBill = { contractId: string; type: string; dueDate: Date | string | null; paymentCode: string };

/** Today's fines: one per contract, however many rent / carpark bills are late, tied to the
 * oldest of them — rent before carpark on the same day, then the lowest bill number, so
 * re-running picks the same one. Pass only bills that really are overdue and unpaid. */
export function billsToFine<T extends FinableBill>(overdue: T[]): T[] {
  const rank = (b: T) => PENALTY_TYPES.indexOf(b.type);
  const pick = new Map<string, { bill: T; due: number }>();
  for (const bill of overdue) {
    if (!finedDaily(bill.type)) continue;
    const due = parseDay(myDay(bill.dueDate));
    if (due === null) continue;
    const cur = pick.get(bill.contractId);
    const first =
      !cur ||
      due < cur.due ||
      (due === cur.due && (rank(bill) < rank(cur.bill) || (rank(bill) === rank(cur.bill) && bill.paymentCode < cur.bill.paymentCode)));
    if (first) pick.set(bill.contractId, { bill, due });
  }
  return [...pick.values()].map((p) => p.bill);
}

// ── 到期提醒（还没逾期）── docs/RULES.md 第 8 条 ─────────────────────────────────
/** Reminders before the fines start: 3 days before the due date (10am), on the due date at 10am,
 * and a last one on the due date at 10pm. Times are Malaysian (vercel.json runs the job at
 * 02:00 and 14:00 UTC). */
export const DUE_SOON_DAYS = 3;
export type ReminderSlot = "MORNING" | "NIGHT";
export type DueReminder = "SOON" | "TODAY" | "FINAL";

/** Which reminder a still-unpaid bill gets in this run; `days` = daysOverdue (negative = not due yet). */
export function dueReminderFor(days: number | null, slot: ReminderSlot): DueReminder | null {
  if (days === null) return null;
  if (slot === "MORNING") return days === -DUE_SOON_DAYS ? "SOON" : days === 0 ? "TODAY" : null;
  return days === 0 ? "FINAL" : null;
}

/** Bill statuses still waiting for the tenant's money (a rejected slip still needs paying). */
export const AWAITING_TENANT_STATUSES = ["PENDING", "REJECTED"] as const;

// ── 罚款加在同一张单上 ── docs/RULES.md 第 8 条（Chloe 7/12/2026）─────────────────────
/** An open fine bill the job made (LATE_FEE, still waiting for a slip). */
export type OpenFine = { id: string; paymentCode: string; amountDue: number };

/** Today's RM30 goes on the contract's one open fine bill, so the tenant pays all the days with
 * one transfer and one slip — not a bill (and an upload) a day. Older open fine bills from before
 * this rule are folded into it. No open fine bill (none yet, or the last one is paid / being
 * reviewed) → a new one. Keeps the oldest bill number, so re-runs pick the same one. */
export function fineBillPlan(open: OpenFine[], add: number): { keepId: string | null; amountDue: number; mergeIds: string[] } {
  const sorted = [...open].sort((a, b) => a.paymentCode.localeCompare(b.paymentCode));
  const totalC = sorted.reduce((s, f) => s + Math.round(f.amountDue * 100), 0) + Math.round(add * 100);
  return { keepId: sorted[0]?.id ?? null, amountDue: totalC / 100, mergeIds: sorted.slice(1).map((f) => f.id) };
}
