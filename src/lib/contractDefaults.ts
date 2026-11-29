/**
 * Default money + date figures for a brand-new contract, worked out from the listing price and
 * the move-in date. The new-contract form fills these in automatically; the Agent only types a
 * figure when the deal is different (and can switch back to the automatic one any time).
 *
 * Same rules as the quick quotation (QUOTE_DEFAULTS in quote.ts), so a quote sent on WhatsApp
 * and the contract opened afterwards come out the same:
 *  - Security deposit = 2 months of (room + carpark) rent
 *  - Utilities deposit = 0.5 month of room rent
 *  - Access card RM100 · Admin fee RM200 · 12-month tenure
 *  - Tenancy starts on the 1st of the month after move-in (or the move-in day if it's the 1st);
 *    the days in between are charged as pro-rata rent, due on the move-in day.
 */
import { QUOTE_DEFAULTS, addMonthsDay, defaultCommencement, isoDay, parseDay } from "./quote";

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
  const commencementDate = i.commencementDate && parseDay(i.commencementDate) !== null
    ? i.commencementDate
    : moveIn !== null
      ? defaultCommencement(i.moveInDate)
      : "";
  const start = commencementDate ? parseDay(commencementDate) : null;

  const expiredDate = start !== null ? isoDay(parseDay(addMonthsDay(commencementDate, Math.round(tenure)))! - DAY) : "";

  // Pro-rata: each day from move-in up to (not including) the tenancy start, at monthly rent ÷
  // days in that calendar month. Capped at ~3 months so a typo'd year can't produce a huge bill.
  let prorata = 0;
  let days = 0;
  const monthly = room + carpark;
  if (moveIn !== null && start !== null && start > moveIn && (start - moveIn) / DAY <= 92 && monthly > 0) {
    for (let t = moveIn; t < start; t += DAY) {
      const d = new Date(t);
      const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      prorata += monthly / dim;
      days++;
    }
  }

  return {
    securityDeposit: round2(CONTRACT_DEFAULT_RULES.securityMonths * monthly),
    utilitiesDeposit: round2(CONTRACT_DEFAULT_RULES.utilitiesMonths * room),
    accessCardDeposit: CONTRACT_DEFAULT_RULES.accessCard,
    adminFee: CONTRACT_DEFAULT_RULES.adminFee,
    tenureMonths: tenure,
    commencementDate,
    expiredDate,
    prorataAmount: round2(prorata),
    prorataDays: days,
    prorataDueDate: days > 0 ? i.moveInDate : "",
  };
}

/** "2450" / "2450.5" — a number as an input value, without trailing zeros. */
export function numText(n: number): string {
  if (!Number.isFinite(n)) return "";
  return String(round2(n));
}
