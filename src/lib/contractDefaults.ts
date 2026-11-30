/**
 * Default money + date figures for a brand-new contract, worked out from the listing price and
 * the move-in date. The new-contract form fills these in automatically; the Agent only types a
 * figure when the deal is different (and can switch back to the automatic one any time).
 *
 * Same rules as the quick quotation (QUOTE_DEFAULTS in quote.ts), so a quote sent on WhatsApp
 * and the contract opened afterwards come out the same:
 *  - Security deposit = 2 months of room rent (carpark not included)
 *  - Utilities deposit = 0.5 month of room rent
 *  - Access card RM100 · Admin fee RM200 · 12-month tenure
 *  - The tenancy start date is picked by the Agent (any day — not guessed from move-in);
 *    expiry is start + tenure, rounded to the END of that month (contracts always end on a
 *    month end: 15 Oct 2026 for 12 months → 31 Oct 2027). Pro-rata rent is ticked and its days typed by the Agent, due on the move-in day. Move-in dates
 *    often shift, so the Agent can type the number of pro-rata days instead; the amount is then
 *    days × (monthly rent ÷ days in that month).
 */
import { QUOTE_DEFAULTS, addMonthsDay, isoDay, parseDay } from "./quote";

const DAY = 24 * 3600 * 1000;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface ContractDefaultsInput {
  roomRental: number;
  carparkRental: number;
  /** YYYY-MM-DD, may be empty. */
  moveInDate: string;
  /** YYYY-MM-DD, may be empty — when empty the default (1st of next month) is used. */
  commencementDate: string;
  tenureMonths: number;
  /** Agent-entered pro-rata days; null/undefined = count them from move-in to tenancy start. */
  prorataDays?: number | null;
}

export interface ContractDefaults {
  securityDeposit: number;
  utilitiesDeposit: number;
  accessCardDeposit: number;
  adminFee: number;
  tenureMonths: number;
  commencementDate: string;
  expiredDate: string;
  prorataAmount: number;
  prorataDays: number;
  /** Days in the month the pro-rata days are charged against (the daily rate's divisor). */
  prorataMonthDays: number;
  prorataDueDate: string;
}

export const CONTRACT_DEFAULT_RULES = {
  securityMonths: QUOTE_DEFAULTS.securityMonths,
  utilitiesMonths: QUOTE_DEFAULTS.utilitiesMonths,
  accessCard: QUOTE_DEFAULTS.accessCardSets * QUOTE_DEFAULTS.accessCardPerSet,
  adminFee: QUOTE_DEFAULTS.adminFee,
  tenureMonths: QUOTE_DEFAULTS.tenureMonths,
};

export function computeContractDefaults(i: ContractDefaultsInput): ContractDefaults {
  const room = Number.isFinite(i.roomRental) && i.roomRental > 0 ? i.roomRental : 0;
  const carpark = Number.isFinite(i.carparkRental) && i.carparkRental > 0 ? i.carparkRental : 0;
  const tenure = Number.isFinite(i.tenureMonths) && i.tenureMonths > 0 ? i.tenureMonths : CONTRACT_DEFAULT_RULES.tenureMonths;

  const moveIn = parseDay(i.moveInDate);
  // The tenancy start is never guessed from move-in (a tenant can move in on the 2nd with the
  // tenancy starting on the 1st) — the Agent picks it.
  const commencementDate = i.commencementDate && parseDay(i.commencementDate) !== null ? i.commencementDate : "";
  const start = commencementDate ? parseDay(commencementDate) : null;

  // Expiry always lands on a month end: start + tenure − 1 day, then to the end of that month.
  // 15 Oct 2026 + 12 months → 31 Oct 2027; 1 Dec 2026 + 12 months → 30 Nov 2027.
  let expiredDate = "";
  if (start !== null) {
    const last = new Date(parseDay(addMonthsDay(commencementDate, Math.round(tenure)))! - DAY);
    expiredDate = isoDay(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 0));
  }

  // Pro-rata: days from move-in up to (not including) the tenancy start — or the Agent's own
  // count — each charged at monthly rent ÷ days in that month (the month before the tenancy
  // starts). Capped at ~3 months so a typo'd year can't produce a huge bill.
  const monthly = room + carpark;
  let countedDays = 0;
  if (moveIn !== null && start !== null && start > moveIn && (start - moveIn) / DAY <= 92) {
    countedDays = Math.round((start - moveIn) / DAY);
  }
  const manualDays = i.prorataDays;
  const days =
    manualDays !== null && manualDays !== undefined && Number.isFinite(manualDays) && manualDays >= 0
      ? Math.min(Math.round(manualDays), 92)
      : countedDays;
  const refDay = start !== null ? start - DAY : moveIn;
  const monthDays =
    refDay !== null
      ? (() => {
          const d = new Date(refDay);
          return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
        })()
      : 30;
  const prorata = monthly > 0 ? (monthly / monthDays) * days : 0;

  return {
    securityDeposit: round2(CONTRACT_DEFAULT_RULES.securityMonths * room),
    utilitiesDeposit: round2(CONTRACT_DEFAULT_RULES.utilitiesMonths * room),
    accessCardDeposit: CONTRACT_DEFAULT_RULES.accessCard,
    adminFee: CONTRACT_DEFAULT_RULES.adminFee,
    tenureMonths: tenure,
    commencementDate,
    expiredDate,
    prorataAmount: round2(prorata),
    prorataDays: days,
    prorataMonthDays: monthDays,
    prorataDueDate: days > 0 ? i.moveInDate || new Date().toLocaleDateString("en-CA") : "",
  };
}

/** "2450" / "2450.5" — a number as an input value, without trailing zeros. */
export function numText(n: number): string {
  if (!Number.isFinite(n)) return "";
  return String(round2(n));
}
