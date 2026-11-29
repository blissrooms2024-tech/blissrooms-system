import { COMPANY } from "@/lib/config";

/**
 * Agent 佣金规则（老板 2026-11-29 定）:
 * - 一年合约 = 1 个月房租；半年合约（6 个月或以下）= 半个月房租。
 * - 只有新租客的新合同才有：公司自己开的、续约的、旧合同导入的都没有。
 * - 租客做完入住检查（Move-in 表），押金（押金、水电押金、门卡押金）全部付清以后，
 *   才变成「待发」；在那之前是「等入住/押金」，不能发放。
 * - Admin 在「编辑合同」填了金额，就用填的；没填就照上面自动算。
 *
 * Only contracts moving in on or after COMMISSION_AUTO_FROM get the automatic amount, so a
 * commission already paid outside the system never shows up again as owed. An older contract
 * still gets one the old way: Admin types the amount in, and it's payable straight away.
 *
 * Pure — imported by the edit-contract form as well as the server.
 */
export const COMMISSION_AUTO_FROM = "2026-12-01";
/** A contract this many months or shorter counts as 半年合约. */
export const HALF_YEAR_MONTHS = 6;
/** The move-in deposits that all have to be paid before a commission can go out. */
export const COMMISSION_DEPOSIT_TYPES = ["DEPOSIT", "UTILITIES", "ACCESS_CARD"] as const;
/** Contract states that end before move-in can ever happen — a commission still waiting on
 * these will never become payable, so it isn't listed. */
export const CLOSED_STATUSES = ["TERMINATED", "MOVED_OUT", "EXPIRED", "RENEWED"];

type DateLike = Date | string | null | undefined;

/** The Malaysian calendar day of a stored date, whichever way the column was written. */
export const myDate = (d: DateLike) => (d ? new Date(new Date(d).getTime() + 8 * 3600_000).toISOString().slice(0, 10) : null);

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
}

/** Legacy imports went straight to ACTIVE without either digital signature. */
export const isLegacyContract = (c: CommissionTerms) =>
  !c.agentSignature && !c.tenantSignature && !["DRAFT", "PENDING_APPROVE", "PENDING_SIGN"].includes(c.status);

/** Does this contract get the automatic commission? */
export function autoCommissionApplies(c: CommissionTerms): boolean {
  if (c.agentName === COMPANY.NAME || c.renewedFromContractId || isLegacyContract(c)) return false;
  const start = myDate(c.moveInDate ?? c.commencementDate);
  return !!start && start >= COMMISSION_AUTO_FROM;
}

/** Contract length in months: as entered, or worked out from the dates. */
export function tenureOf(c: Pick<CommissionTerms, "tenureMonths" | "commencementDate" | "expiredDate">): number | null {
  if (c.tenureMonths) return c.tenureMonths;
  if (c.commencementDate && c.expiredDate) {
    const days = (new Date(c.expiredDate).getTime() - new Date(c.commencementDate).getTime()) / 86_400_000 + 1;
    return Math.max(1, Math.round(days / 30.44));
  }
  return null;
}

/** The automatic amount: one month's rent, or half of it for a 半年合约. */
export function autoCommission(c: Pick<CommissionTerms, "roomRental" | "tenureMonths" | "commencementDate" | "expiredDate">) {
  const months = tenureOf(c);
  const half = months !== null && months <= HALF_YEAR_MONTHS;
  const rent = Number(c.roomRental) || 0;
  return { amount: Math.round(rent * (half ? 50 : 100)) / 100, half };
}

export type CommissionState = "PAID" | "READY" | "WAITING";

export interface CommissionView {
  amount: number;
  /** Worked out by the rule (nothing typed into 编辑合同). */
  auto: boolean;
  /** The automatic amount is half a month (半年合约). */
  half: boolean;
  state: CommissionState;
  /** What a WAITING one is still waiting for. */
  signed: boolean;
  movedIn: boolean;
  depositsOwed: number;
}

/**
 * Where a contract's commission stands. `gated` = it's one of the new contracts the rule
 * covers, so it only becomes payable after move-in and every deposit; an older contract with an
 * amount typed in is payable straight away. Returns null when there's no commission at all.
 */
export function commissionView(
  c: CommissionTerms & { commAmount: unknown; commStatus: string | null },
  gated: boolean,
  progress: { movedIn: boolean; depositsOwed: number }
): CommissionView | null {
  const typed = c.commAmount !== null && c.commAmount !== undefined;
  if (!typed && !gated) return null;
  const rule = autoCommission(c);
  const amount = typed ? Number(c.commAmount) : rule.amount;
  const signed = !["DRAFT", "PENDING_APPROVE", "PENDING_SIGN"].includes(c.status);
  const base = { amount, auto: !typed, half: !typed && rule.half, signed, ...progress };
  if (c.commStatus === "Paid") return { ...base, state: "PAID" };
  const ready = !gated || (signed && progress.movedIn && progress.depositsOwed <= 0);
  return { ...base, state: ready ? "READY" : "WAITING" };
}
