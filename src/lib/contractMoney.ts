import { prisma } from "@/lib/prisma";
import { computeBillBreakdown, depositTotals, type BillBreakdown } from "@/lib/billBreakdown";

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
        select: { contractId: true, type: true, amountDue: true, amountPaid: true, status: true },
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
