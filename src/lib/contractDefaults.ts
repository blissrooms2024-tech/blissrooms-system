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
 *    month end: 15 Oct 2026 for 12 months → 31 Oct 2027).
 *  - Pro-rata, when ticked: move-in day to the end of that month × (monthly rent ÷ days in that
 *    month), due on the move-in day. The Agent only gives the move-in date.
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
  /** Agent ticked 有 Pro-rata: charge from the move-in day to the end of that month. */
  prorata?: boolean;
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
  /** Last day of the pro-rata period (end of the move-in month). */
  prorataEnd: string;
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

  // Pro-rata (only when the Agent ticks it): from the move-in day to the END of that month,
  // each day at monthly rent ÷ days in that month. Move in 15 Oct → 15–31 Oct = 17 days ×
  // rent/31. The Agent only gives the move-in date — no days to count by hand.
  const monthly = room + carpark;
  let days = 0;
  let monthDays = 30;
  let prorataEnd = "";
  if (i.prorata && moveIn !== null) {
    const d = new Date(moveIn);
    monthDays = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    days = monthDays - d.getUTCDate() + 1;
    prorataEnd = isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), monthDays));
  }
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
    prorataEnd,
    prorataDueDate: days > 0 ? i.moveInDate : "",
  };
}

/** "2450" / "2450.5" — a number as an input value, without trailing zeros. */
export function numText(n: number): string {
  if (!Number.isFinite(n)) return "";
  return String(round2(n));
}
