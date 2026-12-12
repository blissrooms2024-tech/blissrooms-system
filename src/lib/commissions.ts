import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { computeBillBreakdown, depositsOwed as owedOn } from "@/lib/billBreakdown";
import { COMPANY } from "@/lib/config";
import {
  CLOSED_STATUSES,
  COMMISSION_AUTO_FROM,
  COMMISSION_DEPOSIT_TYPES,
  commissionView,
  type CommissionView,
} from "@/lib/commission";

/**
 * Every contract with an agent commission — the new ones the automatic rule covers (see
 * lib/commission.ts) and the older ones Admin typed an amount into — with where each stands.
 * The one place this is worked out, so the Admin 佣金 page, the payout, the Agent's own page and
 * the contract page always agree.
 */

/** New contracts the automatic rule covers, as a database filter (kept in step with
 * autoCommissionApplies). */
function autoCandidates(): Prisma.ContractWhereInput {
  const from = new Date(`${COMMISSION_AUTO_FROM}T00:00:00+08:00`);
  return {
    agentName: { not: COMPANY.NAME },
    renewedFromContractId: null,
    OR: [
      // 取消 + 没收 Booking: half a month, whenever it was booked.
      { bookingForfeitedAt: { not: null } },
      {
        status: { not: "DRAFT" },
        AND: [
          // Moved in, or the tenancy starts, on or after the cut-off (an early move-in still counts).
          { OR: [{ moveInDate: { gte: from } }, { commencementDate: { gte: from } }] },
          // Not a legacy import (those went straight to ACTIVE with no digital signature).
          { OR: [{ agentSignature: { not: null } }, { tenantSignature: { not: null } }, { status: { in: ["PENDING_APPROVE", "PENDING_SIGN"] } }] },
        ],
      },
    ],
  };
}

const SELECT = {
  id: true,
  contractCode: true,
  tenantName: true,
  agentId: true,
  agentName: true,
  status: true,
  moveInDate: true,
  commencementDate: true,
  expiredDate: true,
  tenureMonths: true,
  roomRental: true,
  securityDeposit: true,
  utilitiesDeposit: true,
  adminFee: true,
  accessCardDeposit: true,
  carparkRental: true,
  prorataAmount: true,
  commAmount: true,
  commStatus: true,
  commPaidAt: true,
  commPayoutCode: true,
  bookingForfeitedAt: true,
  createdAt: true,
  room: { select: { roomCode: true, isCarpark: true } },
  agent: { select: { name: true, userCode: true } },
} satisfies Prisma.ContractSelect;

export type CommissionRow = Prisma.ContractGetPayload<{ select: typeof SELECT }> & { commission: CommissionView };

/** Commissions on the contracts matching `where` (e.g. one agent's, or one contract), newest
 * contract first. A commission still waiting on a contract that has since ended is left out. */
export async function loadCommissions(where: Prisma.ContractWhereInput = {}): Promise<CommissionRow[]> {
  const auto = await prisma.contract.findMany({ where: { AND: [where, autoCandidates()] }, select: SELECT });
  const typed = await prisma.contract.findMany({
    where: { AND: [where, { commAmount: { not: null } }, { id: { notIn: auto.map((c) => c.id) } }] },
    select: SELECT,
  });

  // How far each new contract has got: move-in form done, deposits paid.
  const open = auto.filter((c) => c.commStatus !== "Paid").map((c) => c.id);
  const [deposits, moveIns] = open.length
    ? await Promise.all([
        prisma.payment.findMany({
          where: { contractId: { in: open }, type: { in: [...COMMISSION_DEPOSIT_TYPES] } },
          select: { contractId: true, type: true, amountDue: true, amountPaid: true, status: true, dueDate: true, paymentCode: true },
        }),
        prisma.moveInOutForm.findMany({ where: { contractId: { in: open }, type: "MOVE_IN" }, select: { contractId: true } }),
      ])
    : [[], []];
  const movedIn = new Set(moveIns.map((f) => f.contractId));

  const rows: CommissionRow[] = [];
  for (const [list, gated] of [
    [auto, true],
    [typed, false],
  ] as const) {
    for (const c of list) {
      let depositsOwed = 0;
      if (gated && c.commStatus !== "Paid") {
        depositsOwed = owedOn(computeBillBreakdown(c, deposits.filter((p) => p.contractId === c.id), c.room.isCarpark));
      }
      const commission = commissionView(c, gated, { movedIn: movedIn.has(c.id), depositsOwed });
      if (!commission) continue;
      if (commission.state === "WAITING" && CLOSED_STATUSES.includes(c.status)) continue;
      rows.push({ ...c, commission });
    }
  }
  return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** The same, for one contract (null = no commission on it). */
export async function loadCommission(contractId: string) {
  const [row] = await loadCommissions({ id: contractId });
  return row ?? null;
}

/** "PAID" | "READY" | "WAITING" → the commStatus strings the pages already use. */
export const commStatusOf = (v: CommissionView) => (v.state === "PAID" ? "Paid" : v.state === "READY" ? "Pending" : "Waiting");
