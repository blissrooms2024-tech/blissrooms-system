import { prisma } from "@/lib/prisma";
import type { Prisma, Payment } from "@/generated/prisma/client";
import { OPEN_BILL_STATUSES, openBillsOf, type OpenBill } from "@/lib/openBills";

export type OpenBillRow = OpenBill<Payment> & { contractCode: string };

/** Every bill still owed (lib/openBills.ts), for the contracts `contractWhere` picks — oldest due
 * date first. Each contract's whole payment history is read, so a bill already covered by money
 * recorded another way is left out, exactly as on the contract's own page. */
export async function loadOpenBills(contractWhere: Prisma.ContractWhereInput = {}): Promise<OpenBillRow[]> {
  const contracts = await prisma.contract.findMany({
    where: {
      ...contractWhere,
      payments: { some: { status: { in: [...OPEN_BILL_STATUSES] }, dueDate: { not: null } } },
    },
    select: {
      contractCode: true,
      securityDeposit: true,
      utilitiesDeposit: true,
      adminFee: true,
      accessCardDeposit: true,
      carparkRental: true,
      roomRental: true,
      bookingForfeitedAt: true,
      room: { select: { isCarpark: true } },
      payments: true,
    },
  });
  const out: OpenBillRow[] = [];
  for (const c of contracts) {
    for (const b of openBillsOf(c, c.payments, c.room.isCarpark)) out.push({ ...b, contractCode: c.contractCode });
  }
  return out.sort((a, b) => (a.payment.dueDate?.getTime() ?? 0) - (b.payment.dueDate?.getTime() ?? 0));
}

/** Past its due date, not yet sent a slip (or its slip was rejected) — the 逾期 count. */
export const isOverdueOpen = (b: OpenBillRow, today: Date) =>
  b.payment.status !== "PENDING_REVIEW" && !!b.payment.dueDate && b.payment.dueDate < today;
