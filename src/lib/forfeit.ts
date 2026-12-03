/**
 * 取消 + 没收 Booking (docs/RULES.md 第 5、6 条) — the tenant cancels before moving in and the
 * money already received (the booking) is kept:
 *  - the contract ends (TERMINATED, bookingForfeitedAt set) and nothing more is owed on it — its
 *    unpaid bills go away, 总款 = 已收;
 *  - the room is free again;
 *  - the agent gets half a month's rent (room + carpark) as commission, payable straight away
 *    (lib/commission.ts forfeitCommission) — not for a company contract or a renewal;
 *  - the tenant and the agent get a formal notice by email (the route sends it).
 *
 * One check, used by the preview Admin sees before pressing and by the action itself.
 */
import { autoCommissionApplies, forfeitCommission, isLegacyContract, type CommissionTerms } from "./commission";
import { cents, rm } from "./billBreakdown";

/** A contract can be cancelled this way only before the tenant moves in. */
export const FORFEIT_FROM_STATUSES = ["DRAFT", "PENDING_APPROVE", "PENDING_SIGN", "ACTIVE"];

export interface ForfeitContract extends CommissionTerms {
  bookingForfeitedAt?: Date | string | null;
  renewedFromContractId?: string | null;
  commAmount: unknown;
  commStatus: string | null;
}

export interface ForfeitPayment {
  status: string;
  amountDue: unknown;
  amountPaid: unknown;
  dueDate?: Date | string | null;
}

/** The bills that go away with it: unpaid ones, including a bill whose slip was rejected (still
 * unpaid — same as the late-fee job). A rejected slip that isn't a bill is only a record. */
export const isForfeitCancelled = (p: { status: string; dueDate?: Date | string | null }) =>
  p.status === "PENDING" || (p.status === "REJECTED" && !!p.dueDate);
export const FORFEIT_CANCELLED_WHERE = { OR: [{ status: "PENDING" }, { status: "REJECTED", dueDate: { not: null } }] };

export interface ForfeitPlan {
  /** Can it be done now? `why` says what stops it. */
  ok: boolean;
  why: string | null;
  /** Money already received — kept. */
  received: number;
  /** Unpaid bills that go away with it. */
  cancel: { count: number; amount: number };
  /** The agent's commission after it (null = none: company contract, renewal, or set to 0). */
  commission: { amount: number; typed: boolean; paid: boolean } | null;
}

export function forfeitPlan(c: ForfeitContract, payments: ForfeitPayment[], movedIn: boolean): ForfeitPlan {
  const received = rm(payments.filter((p) => p.status === "Paid").reduce((s, p) => s + cents(p.amountPaid), 0));
  // A bill whose slip was rejected is still unpaid — it goes too (same as the late-fee job).
  const unpaid = payments.filter(isForfeitCancelled);
  const cancel = {
    count: unpaid.length,
    amount: rm(unpaid.reduce((s, p) => s + Math.max(cents(p.amountDue) - cents(p.amountPaid), 0), 0)),
  };
  const reviewing = payments.filter((p) => p.status === "PENDING_REVIEW").length;

  const typed = c.commAmount !== null && c.commAmount !== undefined ? Number(c.commAmount) : null;
  const paid = c.commStatus === "Paid";
  const after = { ...c, bookingForfeitedAt: c.bookingForfeitedAt ?? new Date() };
  const commission = paid
    ? { amount: typed ?? 0, typed: true, paid: true }
    : typed !== null
      ? typed > 0
        ? { amount: typed, typed: true, paid: false }
        : null
      : autoCommissionApplies(after)
        ? { amount: forfeitCommission(c), typed: false, paid: false }
        : null;

  const why = c.bookingForfeitedAt
    ? "这张合同已经取消过了"
    : !FORFEIT_FROM_STATUSES.includes(c.status)
      ? "这张合同已经结束，不能再取消"
      : c.renewedFromContractId
        ? "续约合同没有 Booking，不能用这个取消"
        : isLegacyContract(c)
          ? "旧合同导入的不能用这个取消，请用「终止+没收押金」"
          : movedIn
            ? "租客已经入住（有 Move-in 表），请用「终止+没收押金」或「搬出」"
            : reviewing
              ? `还有 ${reviewing} 张交易单等审核，请先审核完再取消`
              : received <= 0
                ? "系统里还没有收到 Booking，没有钱可以没收。请先在「收款」记下 Booking；如果真的没收到，直接删除合同就好"
                : null;
  return { ok: !why, why, received, cancel, commission };
}
