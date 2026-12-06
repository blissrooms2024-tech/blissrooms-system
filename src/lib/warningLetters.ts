/**
 * 警告信 — docs/RULES.md 第 8 条. The formal 「拖欠房租」 letter is one text, used both by Admin's
 * hand-written letters (contract page → 警告信) and by the daily job's automatic ones:
 *  - 第一封 on day 2 of overdue rent (the 7th), with a deadline of day 5 (the 10th);
 *  - 最后警告 on day 5 (the 10th), with a deadline 3 days later (the 13th) — Admins are told the
 *    same day to consider termination (never done automatically).
 * A 备注 in 未清账单 doesn't stop them (same as the fine). Chloe 7/12/2026.
 */
import { addDays } from "@/lib/tenure";
import { fmtDate, fmtMoney } from "@/lib/format";
import { RENT_ARREARS } from "@/lib/config";

export type RentLetterStage = "FIRST" | "FINAL";

/** triggeredBy on the WarningLetter row — how the job knows which letter it already sent. */
export const AUTO_LETTER_TRIGGER: Record<RentLetterStage, string> = { FIRST: "system-cron", FINAL: "system-cron-final" };

/** The day of overdue each automatic letter goes out on (1 = the first day late). */
export const autoLetterDay = (stage: RentLetterStage) => (stage === "FIRST" ? RENT_ARREARS.WARNING_LETTER_DAYS : RENT_ARREARS.FINAL_WARNING_DAYS);

/** Which automatic letter is due on this day of overdue, if any. A couple of days' slack, so a
 * day the job didn't run doesn't skip the letter (it is still sent once only). */
export function autoLetterStageFor(daysOverdue: number): RentLetterStage | null {
  const slack = 2;
  for (const stage of ["FINAL", "FIRST"] as const) {
    const d = autoLetterDay(stage);
    if (daysOverdue >= d && daysOverdue <= d + slack) return stage;
  }
  return null;
}

/** The pay-by date printed on the letter ("YYYY-MM-DD"). First letter: the day the final warning
 * would go out (due + 5 → the 10th). Final warning: 3 days after it is sent. */
export function letterDeadline(stage: RentLetterStage, dueDay: string, sentDay: string): string {
  return stage === "FIRST" ? addDays(dueDay, RENT_ARREARS.FINAL_WARNING_DAYS) : addDays(sentDay, RENT_ARREARS.FINAL_DEADLINE_DAYS);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-12" → "December 2026". */
export function monthName(period: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(period);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : period;
}

/** The formal letter, with [X] and [DEADLINE DATE] left for Admin to fill in by hand. */
export const OVERDUE_RENT_TEMPLATE = `In reference to the Tenancy Agreement, which was duly signed and acknowledged by you as the tenant, we regret to inform you that you have breached one of the agreed tenancy terms and house rules despite our repeated attempts to reach you.

Breach of Tenancy Clause
Term No. 1 states that rental payment shall be made by the 25th of every month (in advance of the actual month), or shall not be later than the 5th of the actual month, or such later day as may be agreed by BLISS ROOMS ENTERPRISE ("Bliss Rooms") in writing.

As stated in the Agreement, any breach of the terms, conditions, or house rules grants the Management the right to terminate, amend, or penalise the tenant/agreement immediately, with or without refund of the deposit, as stipulated in the Agreement. All tenants are required to comply fully with the said procedures and rules.

This breach concerns non-payment of [X] month's rental, despite our repeated attempts to contact you through phone calls, WhatsApp messages, and WhatsApp calls. To date, we have not received the outstanding rental payment nor any response from you. Therefore, the Management reserves the right to impose penalties or take further action without prejudice.

Please be informed that if payment is not received, or if you do not respond to us, by [DEADLINE DATE], BLISS ROOMS ENTERPRISE will have no choice but to proceed with the following actions:
• Block all access cards linked to this unit;
• Change the room door lock; and
• Forfeit the deposit(s) held under this tenancy.

We trust you understand the seriousness of this matter and urge you to settle the outstanding rental and contact our office immediately.

If payment has already been made, kindly disregard this letter and contact our office with proof of payment for our records.`;

/** The automatic letter: the template with the months, the amount still owed and the deadline
 * filled in; the final warning says so at the top. */
export function overdueRentLetter(opts: {
  stage: RentLetterStage;
  /** The overdue rent months, "YYYY-MM" (oldest first). */
  periods: string[];
  /** Rent really still owed on them (RM), not counting the fines. */
  rentOwed: number;
  /** "YYYY-MM-DD". */
  deadline: string;
}): string {
  const n = Math.max(opts.periods.length, 1);
  const months = opts.periods.length ? ` (${opts.periods.map(monthName).join(", ")})` : "";
  const what = `${n} month${n > 1 ? "s'" : "'s"} rental${months}, amounting to ${fmtMoney(opts.rentOwed)}, plus a late payment penalty of RM30.00 for each day of delayed payment`;
  let text = OVERDUE_RENT_TEMPLATE.replace("[X] month's rental", what).replace("[DEADLINE DATE]", fmtDate(opts.deadline));
  if (opts.stage === "FINAL") {
    text = `FINAL WARNING\nThis is our final notice. We have already issued you a warning letter for this outstanding rental and have not received payment.\n\n${text}`;
  }
  return text;
}

/** Who sent a letter, for the lists (Admin, tenant): the automatic ones say which stage. */
export function letterSenderLabel(l: { triggeredBy: string; sentBy: string }, t: (zh: string, en: string) => string): string {
  if (l.triggeredBy === AUTO_LETTER_TRIGGER.FINAL) return t("系统自动（最后警告）", "Automatic (final warning)");
  if (l.triggeredBy === AUTO_LETTER_TRIGGER.FIRST) return t("系统自动（房租逾期）", "Automatic (overdue rent)");
  return `Admin: ${l.sentBy}`;
}
