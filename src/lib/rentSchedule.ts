import { firstFullMonth, myDay } from "@/lib/tenure";

export type MonthlyRentAction = "skip" | "advance" | "bill";

/** Payment method on a month the advance (预付租金) already paid. */
export const ADVANCE_METHOD = "Booking Fee 抵扣";

/** "YYYY-MM" of a contract's first full month (the one the advance pays), or "" if it has no
 * start date. */
export function firstFullPeriod(commencementDate: Date | string | null | undefined): string {
  const start = myDay(commencementDate ?? null);
  return start ? firstFullMonth(start).slice(0, 7) : "";
}

/**
 * What the monthly rent run does for one contract and billing month (docs/RULES.md 第 1、8 条):
 *  - a month before the first full month → nothing: that part month is the Pro-rata;
 *  - the first full month, while the advance (预付租金, rent and carpark) hasn't been used yet →
 *    recorded as already paid by the advance, not billed;
 *  - any other month → a normal bill.
 * A contract with no start date keeps the old behaviour: the advance pays the first month billed.
 */
export function monthlyRentAction(o: {
  commencementDate: Date | string | null | undefined;
  periodMonth: string;
  advanceUnused: boolean;
}): MonthlyRentAction {
  const first = firstFullPeriod(o.commencementDate);
  if (first && o.periodMonth < first) return "skip";
  if (o.advanceUnused && (!first || o.periodMonth === first)) return "advance";
  return "bill";
}
