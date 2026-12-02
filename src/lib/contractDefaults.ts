/**
 * 新合同的默认金额和日期 — 开新合同（Agent）和报价（管理层）都用这一份，所以报价发出去、
 * 后来开的合同，算出来一定一样。规则写在 docs/RULES.md「押金和费用」「Pro-rata」。
 *  - 押金规则跟楼盘走（DEPOSIT_PLANS）：每个楼盘在「楼盘 → 押金规则」选一套，没选 = 标准
 *  - 押金和水电押金只按房租算（车位不算）· 预付租金 1 个月（房租 + 车位）· 租期 12 个月
 *  - 租约开始日由 Agent 自己选（任何一天，不从入住日猜）；到期日 = 开始日 + 租期，推到月尾
 *    （见 lib/tenure.ts contractExpiry）
 *  - Pro-rata（打勾才有）：入住日到那个月尾 × (月租 ÷ 那个月的天数)，入住日要付
 *
 * The new-contract form fills these in; the Agent only types a figure when the deal is
 * different (and can switch back to the automatic one any time).
 */
import { contractExpiry, firstFullMonth, isoDay, parseDay } from "./tenure";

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
  /** The room's building's 押金规则 (Building.depositPlan); none = 标准. */
  depositPlan?: string | null;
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

/**
 * 押金规则 — 每个楼盘用其中一套（Building.depositPlan，Boss / Admin 在「楼盘 → 押金规则」选，
 * 没选 = 标准）。老板 1/12/2026 定：
 *  - 标准（其他楼盘）：押金 1 个月 · 水电押金半个月 · Admin Fee RM200
 *  - Pixel City、Nikka City：押金 2 个月 · 水电押金半个月 · Admin Fee RM250
 *  - Midah Ria、1 World：押金 2 个月 · 不收水电押金 · Admin Fee RM200
 *  全部：预付租金 1 个月 · 门卡 RM100 一套。押金、水电押金只按房租算（车位不算）。
 */
export type DepositPlanKey = "STANDARD" | "TWO_MONTHS" | "TWO_MONTHS_NO_UTILITIES";

export interface DepositPlan {
  key: DepositPlanKey;
  /** 押金 = this × room rent. */
  securityMonths: number;
  /** 水电押金 = this × room rent (0 = not charged). */
  utilitiesMonths: number;
  /** 预付租金 = this × (room + carpark rent). */
  advanceMonths: number;
  accessCardSets: number;
  accessCardPerSet: number;
  adminFee: number;
}

export const DEPOSIT_PLANS: Record<DepositPlanKey, DepositPlan> = {
  STANDARD: { key: "STANDARD", securityMonths: 1, utilitiesMonths: 0.5, advanceMonths: 1, accessCardSets: 1, accessCardPerSet: 100, adminFee: 200 },
  TWO_MONTHS: { key: "TWO_MONTHS", securityMonths: 2, utilitiesMonths: 0.5, advanceMonths: 1, accessCardSets: 1, accessCardPerSet: 100, adminFee: 250 },
  TWO_MONTHS_NO_UTILITIES: {
    key: "TWO_MONTHS_NO_UTILITIES",
    securityMonths: 2,
    utilitiesMonths: 0,
    advanceMonths: 1,
    accessCardSets: 1,
    accessCardPerSet: 100,
    adminFee: 200,
  },
};

export const DEPOSIT_PLAN_KEYS = Object.keys(DEPOSIT_PLANS) as DepositPlanKey[];

/** A building's plan; anything unset or unknown is 标准. */
export function depositPlanOf(key: string | null | undefined): DepositPlan {
  return DEPOSIT_PLANS[key as DepositPlanKey] ?? DEPOSIT_PLANS.STANDARD;
}

const months = (n: number, zh: boolean) => (zh ? (n === 0.5 ? "半个月" : `${n} 个月`) : `${n} month${n === 1 ? "" : "s"}`);

/** A short name for a plan, by how it differs from 标准 — "押金 2 个月 · Admin Fee RM250". */
export function depositPlanSummary(p: DepositPlan, lang: "zh" | "en"): string {
  const zh = lang === "zh";
  const std = DEPOSIT_PLANS.STANDARD;
  const parts = [`${zh ? "押金" : "Deposit"} ${months(p.securityMonths, zh)}`];
  if (p.utilitiesMonths !== std.utilitiesMonths) {
    parts.push(p.utilitiesMonths > 0 ? `${zh ? "水电押金" : "Utilities"} ${months(p.utilitiesMonths, zh)}` : zh ? "不收水电押金" : "no utilities deposit");
  }
  if (p.adminFee !== std.adminFee) parts.push(`Admin Fee RM${p.adminFee}`);
  return parts.join(" · ");
}

/** The plan as the deposit list the team sends out ("2 months deposit (refundable)" …). */
export function depositPlanLines(p: DepositPlan): { en: string; zh: string }[] {
  const m = (n: number) => `${n} month${n === 1 ? "" : "s"}`;
  return [
    { en: `${m(p.securityMonths)} deposit (refundable)`, zh: `${p.securityMonths} 个月押金 (可退)` },
    { en: `${m(p.advanceMonths)} Advance Rental`, zh: `${p.advanceMonths} 个月预付租金` },
    ...(p.utilitiesMonths > 0 ? [{ en: `${p.utilitiesMonths} month utilities deposit (refundable)`, zh: `${months(p.utilitiesMonths, true)}水电押 (可退)` }] : []),
    { en: `Access card RM${p.accessCardPerSet}/set (refundable)`, zh: "门卡 (可退)" },
    { en: `Admin fee RM${p.adminFee} (non refundable)`, zh: "不可退" },
  ];
}

export const CONTRACT_DEFAULT_RULES = {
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

/**
 * Pro-rata is only for days before the first full month (docs/RULES.md 第 3 条). Moving in inside
 * the first full month — e.g. the tenancy starts on the 1st and the tenant moves in on the 2nd —
 * has none: that month is already the advance (预付租金), so a Pro-rata on top would charge it
 * twice. Without both dates there is nothing to check yet.
 */
export function prorataAllowed(commencementDate: string | null | undefined, moveInDate: string | null | undefined): boolean {
  if (!commencementDate || !moveInDate || parseDay(commencementDate) === null || parseDay(moveInDate) === null) return true;
  return moveInDate < firstFullMonth(commencementDate);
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

  // Pro-rata only when the Agent ticks it — the Agent only gives the move-in date — and only when
  // the move-in is before the first full month (prorataAllowed).
  const p = i.prorata && prorataAllowed(commencementDate, i.moveInDate) ? prorataFor(i.moveInDate, room + carpark) : null;

  const plan = depositPlanOf(i.depositPlan);
  return {
    securityDeposit: round2(plan.securityMonths * room),
    utilitiesDeposit: round2(plan.utilitiesMonths * room),
    accessCardDeposit: plan.accessCardSets * plan.accessCardPerSet,
    adminFee: plan.adminFee,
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
