import { ADVANCE_METHOD } from "@/lib/rentSchedule";

/** Method on the deposit rows a renewal writes on the new contract: the deposits paid on the old
 * contract, moved over (docs/RULES.md 第 2、5 条). Same money as the old contract's rows. */
export const CARRY_OVER_METHOD = "续约带过来 Carried Over";

/** Paid rows that are not money coming in: a renewal's carried-over deposits (the cash is the old
 * contract's) and the 预付租金抵扣 marker (the cash is the booking). They count on the contract's
 * own 总款 / 已收, but never as income, collected cash or a second deposit held. */
export const NOT_NEW_CASH_METHODS = [CARRY_OVER_METHOD, ADVANCE_METHOD];

export const isNewCash = (p: { method?: string | null }) => !p.method || !NOT_NEW_CASH_METHODS.includes(p.method);

/** Prisma where for "real money in". `notIn` alone drops rows with no method, hence the OR. */
export const NEW_CASH_WHERE = { OR: [{ method: null }, { method: { notIn: NOT_NEW_CASH_METHODS } }] };

/** Contract statuses that don't hold their own deposits yet / any more: a renewal not signed yet
 * (the old contract still holds them) and a contract that was renewed (the new one holds them). */
const NOT_HOLDING = new Set(["DRAFT", "PENDING_APPROVE", "PENDING_SIGN"]);

/** Whether a Paid deposit row counts towards 押金在手 — each deposit counted once, on the
 * contract that holds it now. */
export function holdsDeposit(p: { method?: string | null; contract: { status: string } }): boolean {
  if (p.contract.status === "RENEWED") return false;
  if (p.method === CARRY_OVER_METHOD && NOT_HOLDING.has(p.contract.status)) return false;
  return true;
}
