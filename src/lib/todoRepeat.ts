/** 每月重复的待办 — the month rules, shared by the page, the API and the 8am job. Nothing here
 * touches the database. Months are "YYYY-MM", days "YYYY-MM-DD" (Malaysian calendar). */

export const monthOf = (day: string) => day.slice(0, 7);

export function nextMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

const lastDayOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** The day it's due in a month: `dayOfMonth`, or the month's last day when the month is shorter.
 * 31 号 in February 2027 → 2027-02-28. */
export function repeatDueDay(month: string, dayOfMonth: number) {
  return `${month}-${String(Math.min(dayOfMonth, lastDayOf(month))).padStart(2, "0")}`;
}

/** First month a new repeat is given out: this month if its day hasn't passed yet, otherwise
 * next month. Made on 9/12 for the 14th → December; for the 3rd → January. */
export function firstRepeatMonth(today: string, dayOfMonth: number) {
  const month = monthOf(today);
  return repeatDueDay(month, dayOfMonth) >= today ? month : nextMonth(month);
}

/** Should it be given out today? Active, its first month has come, and not given out this month. */
export function repeatDueNow(r: { active: boolean; startMonth: string; lastMonth: string | null }, today: string) {
  const month = monthOf(today);
  return r.active && month >= r.startMonth && r.lastMonth !== month;
}

export const dayOfMonthError = (d: number) => (Number.isInteger(d) && d >= 1 && d <= 31 ? null : "每个月几号：1 到 31");
