import { COMPANY } from "@/lib/config";
import { DEPOSIT_ITEMS } from "@/lib/billBreakdown";
import { monthsBetween, myDay } from "@/lib/tenure";

/**
 * Agent 佣金规则（老板 2026-11-29 定；2026-12-02 改成车位也算）:
 * - 佣金 = 合约月数 ÷ 12 × 月租（房租 + 车位）：一年合约 = 1 个月租金，8 个月 = 8/12，3 个月 = 3/12。
 * - 特别情况可以手动改金额（「Agent 佣金」页的「改金额」，或「编辑合同」）；填 0 = 这张没有佣金。
 * - 只有新租客的新合同才有：公司自己开的、续约的、旧合同导入的都没有。
 * - 入住日或租约开始日其中一个在 2026-12-01 或以后就自动算（老板 2026-12-10 定：租约 1/12 开始、
 *   提早几天入住的也算，例如 CT-0091 入住 28/11、租约 1/12）。
 * - 租客做完入住检查（Move-in 表），押金（押金、水电押金、门卡押金）全部付清以后，
 *   才变成「待发」；在那之前是「等入住/押金」，不能发放。
 * - 填了金额就用填的；没填就照上面自动算。
 * - 租客取消、按「取消 + 没收 Booking」（老板 2026-12-02 定）：Agent 拿半个月租金（(房租 + 车位) ÷ 2，没有上限），
 *   马上「待发」，不用等入住和押金；不管哪天订的都算（公司开的、续约的、旧合同导入的还是没有）。
 *
 * Only contracts that move in or start on or after COMMISSION_AUTO_FROM get the automatic amount,
 * so a commission already paid outside the system never shows up again as owed. An older contract
 * still gets one the old way: Admin types the amount in, and it's payable straight away.
 *
 * Pure — imported by the edit-contract form as well as the server.
 */
export const COMMISSION_AUTO_FROM = "2026-12-01";
/** The move-in deposits that all have to be paid before a commission can go out — the same
 * 押金 list every page uses (lib/billBreakdown.ts DEPOSIT_ITEMS). */
export const COMMISSION_DEPOSIT_TYPES = DEPOSIT_ITEMS;
/** Contract states that end before move-in can ever happen — a commission still waiting on
 * these will never become payable, so it isn't listed. */
export const CLOSED_STATUSES = ["TERMINATED", "MOVED_OUT", "EXPIRED", "RENEWED"];

type DateLike = Date | string | null | undefined;

/** The Malaysian calendar day of a stored date, whichever way the column was written. */
export const myDate = (d: DateLike) => myDay(d);

export interface CommissionTerms {
  agentName: string;
  renewedFromContractId?: string | null;
  agentSignature?: string | null;
  tenantSignature?: string | null;
  status: string;
  moveInDate?: DateLike;
  commencementDate?: DateLike;
  expiredDate?: DateLike;
  tenureMonths?: number | null;
  roomRental: unknown;
  /** Counts in the commission like the room rent (Chloe, 2 Dec 2026). */
  carparkRental?: unknown;
  /** 取消 + 没收 Booking (lib/billBreakdown isBookingForfeited). */
  bookingForfeitedAt?: DateLike;
}

/** Legacy imports went straight to ACTIVE without either digital signature. (A booking cancelled
 * before anyone signed has no signature either — that one isn't legacy.) */
export const isLegacyContract = (c: CommissionTerms) =>
  !c.bookingForfeitedAt && !c.agentSignature && !c.tenantSignature && !["DRAFT", "PENDING_APPROVE", "PENDING_SIGN"].includes(c.status);

/** 租客取消、Booking 没收：Agent 拿半个月租金。 */
export const FORFEIT_COMMISSION_MONTHS = 0.5;

/** The commission on a cancelled booking: half of one month's rent, room + carpark (Chloe,
 * 2 Dec 2026). No cap — it goes by the rent, not by how much booking was kept. */
export function forfeitCommission(c: Pick<CommissionTerms, "roomRental" | "carparkRental">): number {
  return Math.round(commissionRent(c) * FORFEIT_COMMISSION_MONTHS * 100) / 100;
}

/** Does this contract get the automatic commission? */
export function autoCommissionApplies(c: CommissionTerms): boolean {
  if (c.agentName === COMPANY.NAME || c.renewedFromContractId || isLegacyContract(c)) return false;
  // A cancelled booking earns its half month whenever it was booked.
  if (c.bookingForfeitedAt) return true;
  // Moving in or the tenancy starting on/after the cut-off is enough: a tenancy from 1/12 counts
  // even when the tenant moved in a few days early (Chloe, 10 Dec 2026).
  return [myDate(c.moveInDate), myDate(c.commencementDate)].some((d) => !!d && d >= COMMISSION_AUTO_FROM);
}

/** Contract length in months: the 租期 on the contract (what the tenant signed), or — when it
 * was never filled in — worked out from the dates by the one rule in lib/tenure.ts. */
export function tenureOf(c: Pick<CommissionTerms, "tenureMonths" | "commencementDate" | "expiredDate">): number | null {
  if (c.tenureMonths) return c.tenureMonths;
  const start = myDay(c.commencementDate);
  const end = myDay(c.expiredDate);
  const months = start && end ? monthsBetween(start, end) : 0;
  return months > 0 ? months : null;
}

/** One month's rent as the commission counts it: room + carpark. */
export const commissionRent = (c: Pick<CommissionTerms, "roomRental" | "carparkRental">) =>
  (Number(c.roomRental) || 0) + (Number(c.carparkRental) || 0);

/** The automatic amount: months ÷ 12 × one month's rent, room + carpark (a contract of unknown
 * length counts as a year). */
export function autoCommission(c: Pick<CommissionTerms, "roomRental" | "carparkRental" | "tenureMonths" | "commencementDate" | "expiredDate">) {
  const months = tenureOf(c) ?? 12;
  return { amount: Math.round((commissionRent(c) * months * 100) / 12) / 100, months };
}

export type CommissionState = "PAID" | "READY" | "WAITING";

export interface CommissionView {
  amount: number;
  /** Worked out by the rule (no amount typed in). */
  auto: boolean;
  /** The contract length the automatic amount was worked out from (null when typed in). */
  months: number | null;
  /** What the rule gives, for a new contract — shown when someone changes the amount by hand
   * (null for an older contract, which has no automatic amount). */
  autoAmount: number | null;
  state: CommissionState;
  /** The tenant cancelled and the booking was kept: half a month, payable straight away. */
  forfeited: boolean;
  /** What a WAITING one is still waiting for. */
  signed: boolean;
  movedIn: boolean;
  depositsOwed: number;
}

/**
 * Where a contract's commission stands. `gated` = it's one of the new contracts the rule
 * covers, so it only becomes payable after move-in and every deposit; an older contract with an
 * amount typed in is payable straight away. Returns null when there's no commission at all —
 * including an amount set to 0 by hand (a paid one always stays, whatever its amount).
 */
export function commissionView(
  c: CommissionTerms & { commAmount: unknown; commStatus: string | null },
  gated: boolean,
  progress: { movedIn: boolean; depositsOwed: number }
): CommissionView | null {
  const typed = c.commAmount !== null && c.commAmount !== undefined;
  if (!typed && !gated) return null;
  if (typed && Number(c.commAmount) === 0 && c.commStatus !== "Paid") return null;
  const forfeited = !!c.bookingForfeitedAt;
  const rule = forfeited ? { amount: forfeitCommission(c), months: FORFEIT_COMMISSION_MONTHS } : autoCommission(c);
  const amount = typed ? Number(c.commAmount) : rule.amount;
  const signed = !["DRAFT", "PENDING_APPROVE", "PENDING_SIGN"].includes(c.status);
  const base = {
    amount,
    auto: !typed,
    months: typed ? null : rule.months,
    autoAmount: gated ? rule.amount : null,
    forfeited,
    signed,
    ...progress,
  };
  if (c.commStatus === "Paid") return { ...base, state: "PAID" };
  // A cancelled booking: the booking money is already kept, so its half month can go out now.
  const ready = !gated || forfeited || (signed && progress.movedIn && progress.depositsOwed <= 0);
  return { ...base, state: ready ? "READY" : "WAITING" };
}
