import { UTILITY_KINDS, type UtilityKind } from "@/lib/utilitySplit";

/**
 * 冷气月结 — aircon billed monthly from month-end meter readings, with any top-up left on the
 * smart meter deducted from the first bills (PR #8). Built and tested, but held back until the
 * owner has met the team and told every tenant. Flip to `true` to turn it on.
 *
 * While it's off nothing about aircon changes:
 * - every room stays on prepaid top-up, and tenants still see 「冷气充值」;
 * - 抄表开单 bills electricity and the washer & dryer only — an aircon meter can't be
 *   registered, any aircon meter already in the database is left out of every month's bills,
 *   and no prepaid balance is used or changed.
 */
export const AIRCON_MONTHLY_BILLING: boolean = false;

/** The usage charges 抄表开单 bills right now. */
export const BILLED_KINDS: UtilityKind[] = UTILITY_KINDS.filter((k) => AIRCON_MONTHLY_BILLING || k !== "AC");

export const AIRCON_MONTHLY_OFF = "冷气月结还没开放，冷气照旧预付充值。";
