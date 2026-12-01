/**
 * 新合同的默认金额和日期 — 开新合同（Agent）和报价（管理层）都用这一份，所以报价发出去、
 * 后来开的合同，算出来一定一样。规则写在 docs/RULES.md「押金和费用」「Pro-rata」。
 *  - 押金 = 2 个月房租（车位不算）· 水电押金 = 半个月房租 · 门卡 RM100 · Admin Fee RM200
 *  - 预付租金 1 个月 · 租期 12 个月
 *  - 租约开始日由 Agent 自己选（任何一天，不从入住日猜）；到期日 = 开始日 + 租期，推到月尾
 *    （见 lib/tenure.ts contractExpiry）
 *  - Pro-rata（打勾才有）：入住日到那个月尾 × (月租 ÷ 那个月的天数)，入住日要付
 *
 * The new-contract form fills these in; the Agent only types a figure when the deal is
 * different (and can switch back to the automatic one any time).
 */
import { contractExpiry, isoDay, parseDay } from "./tenure";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface ContractDefaultsInput {
  roomRental: number;
  carparkRental: number;
  /** YYYY-MM-DD, may be empty. */
  moveInDate: string;
  /** YYYY-MM-DD, may be empty — stays empty (no expiry yet) until the Agent picks one. */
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

const ACCESS_CARD_SETS = 1;
const ACCESS_CARD_PER_SET = 100;

export const CONTRACT_DEFAULT_RULES = {
  /** 押金 = 2 个月房租（车位不算）. */
  securityMonths: 2,
  /** 水电押金 = 半个月房租. */
  utilitiesMonths: 0.5,
  /** 预付租金 = 1 个月（房租 + 车位）. */
  advanceMonths: 1,
  accessCardSets: ACCESS_CARD_SETS,
  accessCardPerSet: ACCESS_CARD_PER_SET,
  accessCard: ACCESS_CARD_SETS * ACCESS_CARD_PER_SET,
  adminFee: 200,
  tenureMonths: 12,
} as const;

export interface Prorata {
  days: number;
  /** Days in the move-in month — the daily rate is monthly rent ÷ this. */
  monthDays: number;
  /** Last day charged: the end of the move-in month. */
  end: string;
  amount: number;
}

/** Pro-rata rent for moving in on `moveInDate`: that day to the end of the month, each day at
 * monthly rent ÷ days in that month. Move in 15 Oct → 15–31 Oct = 17 days × rent/31. */
export function prorataFor(moveInDate: string, monthlyRent: number): Prorata | null {
  const moveIn = parseDay(moveInDate);
  if (moveIn === null) return null;
  const d = new Date(moveIn);
  const monthDays = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const days = monthDays - d.getUTCDate() + 1;
  const end = isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), monthDays));
  const amount = monthlyRent > 0 ? round2((monthlyRent / monthDays) * days) : 0;
  return { days, monthDays, end, amount };
}

export function computeContractDefaults(i: ContractDefaultsInput): ContractDefaults {
  const room = Number.isFinite(i.roomRental) && i.roomRental > 0 ? i.roomRental : 0;
  const carpark = Number.isFinite(i.carparkRental) && i.carparkRental > 0 ? i.carparkRental : 0;
  const tenure = Number.isFinite(i.tenureMonths) && i.tenureMonths > 0 ? i.tenureMonths : CONTRACT_DEFAULT_RULES.tenureMonths;

  // The tenancy start is never guessed from move-in (a tenant can move in on the 2nd with the
  // tenancy starting on the 1st) — the Agent picks it.
  const commencementDate = i.commencementDate && parseDay(i.commencementDate) !== null ? i.commencementDate : "";
  // Expiry always lands on a month end (lib/tenure.ts).
  const expiredDate = commencementDate ? contractExpiry(commencementDate, tenure) : "";

  // Pro-rata only when the Agent ticks it — the Agent only gives the move-in date.
  const p = i.prorata ? prorataFor(i.moveInDate, room + carpark) : null;

  return {
    securityDeposit: round2(CONTRACT_DEFAULT_RULES.securityMonths * room),
    utilitiesDeposit: round2(CONTRACT_DEFAULT_RULES.utilitiesMonths * room),
    accessCardDeposit: CONTRACT_DEFAULT_RULES.accessCard,
    adminFee: CONTRACT_DEFAULT_RULES.adminFee,
    tenureMonths: tenure,
    commencementDate,
    expiredDate,
    prorataAmount: p?.amount ?? 0,
    prorataDays: p?.days ?? 0,
    prorataMonthDays: p?.monthDays ?? 30,
    prorataEnd: p?.end ?? "",
    prorataDueDate: p && p.days > 0 ? i.moveInDate : "",
  };
}

/** "2450" / "2450.5" — a number as an input value, without trailing zeros. */
export function numText(n: number): string {
  if (!Number.isFinite(n)) return "";
  return String(round2(n));
}
