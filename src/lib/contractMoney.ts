import { prisma } from "@/lib/prisma";
import { billsStillOwed, computeBillBreakdown, depositTotals, isBreakdownItem, type BillBreakdown } from "@/lib/billBreakdown";

/**
 * 总款 / 已收 / 还欠 and 押金 for a set of contracts, in one query — for every page, whoever is
 * looking (Admin, Agent or tenant), so the same contract never shows two different 还欠.
 * Never use Contract.totalOutstanding for this: it's the move-in-day snapshot printed on the
 * agreement, not what's owed now (docs/RULES.md「还欠」).
 */

interface ContractForMoney {
  id: string;
  securityDeposit: unknown;
  utilitiesDeposit: unknown;
  adminFee: unknown;
  accessCardDeposit: unknown;
  carparkRental: unknown;
  roomRental: unknown;
  /** Pro-rata on the agreement — owed on top of the advance (lib/billBreakdown). */
  prorataAmount: unknown;
  /** 取消 + 没收 Booking — nothing more is owed (lib/billBreakdown). */
  bookingForfeitedAt: Date | string | null;
  room: { isCarpark: boolean };
}

export interface ContractMoney extends BillBreakdown {
  depositDue: number;
  depositPaid: number;
  /** 押金还欠 (押金 + 水电押金 + 门卡押金). */
  depositsOwed: number;
}

export async function loadContractMoney(contracts: ContractForMoney[]): Promise<Map<string, ContractMoney>> {
  const ids = contracts.map((c) => c.id);
  const payments = ids.length
    ? await prisma.payment.findMany({
        where: { contractId: { in: ids } },
        select: { contractId: true, type: true, amountDue: true, amountPaid: true, status: true, dueDate: true, paymentCode: true },
      })
    : [];
  const byContract = new Map<string, typeof payments>();
  for (const p of payments) {
    const list = byContract.get(p.contractId);
    if (list) list.push(p);
    else byContract.set(p.contractId, [p]);
  }
  const out = new Map<string, ContractMoney>();
  for (const c of contracts) {
    const b = computeBillBreakdown(c, byContract.get(c.id) ?? [], c.room.isCarpark);
    const d = depositTotals(b);
    out.set(c.id, { ...b, depositDue: d.due, depositPaid: d.paid, depositsOwed: d.owed });
  }
  return out;
}

/** The same, for one contract. */
export async function loadOneContractMoney(c: ContractForMoney): Promise<ContractMoney> {
  return (await loadContractMoney([c])).get(c.id)!;
}

/** Of these unpaid bills, the ones whose money was already recorded another way (收款 that didn't
 * pick the bill, the booking receipt, the 预收余额 …): nothing is really
 * owed on them, so they get no late fee, reminder or warning letter. Returns their ids. */
export async function alreadyPaidBillIds(bills: { id: string; contractId: string; type: string; paymentCode: string }[]): Promise<Set<string>> {
  const owed = await stillOwedOnBills(bills);
  return new Set([...owed].filter(([, rm]) => rm === 0).map(([id]) => id));
}

/** What's really still owed on each of these unpaid bills, in RM (billsStillOwed) — keyed by id.
 * Only move-in-package items (押金 … 房租) are worked out; any other bill (电费, 其他 …) isn't in
 * the map: all of it is owed. */
export async function stillOwedOnBills(bills: { id: string; contractId: string; type: string; paymentCode: string }[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const contractIds = [...new Set(bills.filter((b) => isBreakdownItem(b.type)).map((b) => b.contractId))];
  if (!contractIds.length) return out;
  const [contracts, payments] = await Promise.all([
    prisma.contract.findMany({ where: { id: { in: contractIds } }, include: { room: { select: { isCarpark: true } } } }),
    prisma.payment.findMany({
      where: { contractId: { in: contractIds } },
      select: { contractId: true, type: true, amountDue: true, amountPaid: true, status: true, dueDate: true, paymentCode: true },
    }),
  ]);
  for (const c of contracts) {
    const owed = billsStillOwed(c, payments.filter((p) => p.contractId === c.id), c.room.isCarpark);
    for (const b of bills) {
      if (b.contractId !== c.id) continue;
      const sen = owed.get(b.paymentCode);
      if (sen !== undefined) out.set(b.id, sen / 100);
    }
  }
  return out;
}
