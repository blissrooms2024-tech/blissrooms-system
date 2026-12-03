/**
 * 合约日期和月数 — 全系统只用这一份：开新合同、编辑合同、续约、Agent 佣金、报价都从这里算。
 * 规则写在 docs/RULES.md「合约日期和月数」，改规则要三个一起改：这里、那份文件、tests/rules.test.ts。
 *
 * - 到期日 = 开始日 + 租期 − 1 天，再推到那个月最后一天（合约一定在月尾结束）：
 *   15/10/2026 租 12 个月 → 31/10/2027；1/12/2026 → 30/11/2027；2/12/2026 → 31/12/2027。
 * - 月数（反过来）：开始日是 1 号，开始的那个月算第 1 个月；不是 1 号，开始的那个月是
 *   Pro-rata，不算 —— 从下个月数起，数到到期日那个月：
 *   1/12/2026–30/11/2027 = 12；2/12/2026–31/12/2027 = 12；2/12/2026–1/12/2027 = 12。
 *   两个方向一定对得上：monthsBetween(s, contractExpiry(s, n)) === n。
 *
 * Every date here is a Malaysian calendar day written "YYYY-MM-DD"; turn a stored database date
 * into one with myDay() first. Pure — used by the browser and the server alike.
 */

const DAY = 86_400_000;

/** "YYYY-MM-DD" → UTC midnight in ms, or null when it isn't a real day. */
export function parseDay(s: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(t).getUTCDate() === Number(m[3]) ? t : null;
}

export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The Malaysian calendar day of a stored date. Older rows were written at Malaysian midnight
 * (16:00 UTC the day before), newer ones at UTC midnight — both come out as the right day. */
export function myDay(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : isoDay(t + 8 * 3600_000);
}

/** Today in Malaysia, "YYYY-MM-DD". */
export const todayMY = () => myDay(new Date())!;

/** Same day-of-month `n` months later, clamped to the month end (31 Jan + 1 → 28 Feb). */
export function addMonthsDay(day: string, n: number): string {
  const t = parseDay(day);
  if (t === null) return "";
  const d = new Date(t);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return isoDay(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
}

export function addDays(day: string, n: number): string {
  const t = parseDay(day);
  return t === null ? "" : isoDay(t + n * DAY);
}

/** The day after — a renewal starts the day after the old contract's expiry. */
export const dayAfter = (day: string) => addDays(day, 1);

/** Last day of the month `day` falls in. */
export function monthEnd(day: string): string {
  const t = parseDay(day);
  if (t === null) return "";
  const d = new Date(t);
  return isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

/** 到期日 for a tenancy of `months` months starting on `start` — always a month end.
 * "" when the start date or the months are missing. */
export function contractExpiry(start: string, months: number): string {
  if (parseDay(start) === null || !(months > 0)) return "";
  const dayBefore = addDays(addMonthsDay(start, Math.round(months)), -1);
  return monthEnd(dayBefore);
}

/** 租期月数 from the start and expiry dates — the exact reverse of contractExpiry. 0 when a date
 * is missing or the expiry is before the start. */
export function monthsBetween(start: string, end: string): number {
  const s = parseDay(start);
  const e = parseDay(end);
  if (s === null || e === null || e < s) return 0;
  const sd = new Date(s);
  const ed = new Date(e);
  const months =
    (ed.getUTCFullYear() - sd.getUTCFullYear()) * 12 + (ed.getUTCMonth() - sd.getUTCMonth()) + (sd.getUTCDate() === 1 ? 1 : 0);
  return Math.max(months, 0);
}

/** The first full calendar month of a tenancy — what the advance rental pays for: the start
 * month when the tenancy starts on the 1st, otherwise the month after (the start month is then
 * pro-rata). */
export function firstFullMonth(start: string): string {
  const t = parseDay(start);
  if (t === null) return "";
  const d = new Date(t);
  return d.getUTCDate() === 1 ? start : isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

/** Is a lease past its grace period on `today`? Expiry 31/12 with 5 days' grace → still open on
 * 5/1, past it on 6/1 (docs/RULES.md 第 12 条: the account is switched off on day 6). Login, the
 * daily switch-off and the manual run in Users all use this. No expiry = never past. */
export function pastExpiryGrace(expiry: Date | string | null | undefined, today: string, graceDays: number): boolean {
  const e = myDay(expiry);
  return !!e && today > addDays(e, graceDays);
}

/** A renewal's default dates: the day after the old expiry, for `months` months by the same
 * rule as a new contract (so it ends on a month end too). */
export function renewalDates(oldExpiry: Date | string | null | undefined, months: number): { start: string; end: string } {
  const start = dayAfter(myDay(oldExpiry) ?? todayMY());
  return { start, end: contractExpiry(start, months) };
}
