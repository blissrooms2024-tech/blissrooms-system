import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { rentForPeriod } from "@/lib/amendments";
import { signedAmendmentsByContract } from "@/lib/amendmentServer";
import { BREAKDOWN_ITEM_TYPES, ONE_TIME_ITEMS, computeBillBreakdown, contractAmount, isBill, cents, rm } from "@/lib/billBreakdown";
import { fmtMoney } from "@/lib/format";

/** Finds money recorded twice and bills that ask for more than the contract, by the same rule
 * every page uses for 总款 / 已收 / 还欠 (docs/RULES.md 第 5 条):
 *  - an item whose 已收 is more than its 应收 — usually the same payment recorded twice (the
 *    tenant's slip approved on top of the Agent's 收款, …);
 *  - a deposit / admin fee item billed for more than the contract's amount;
 *  - one month's rent or carpark billed for more than the monthly amount.
 * Several payment rows for one item are normal now (booking + balance, a bill paid in parts)
 * and are not flagged on their own. Read-only — never changes anything itself. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以看" }, { status: 403 });
  }

  const payments = await prisma.payment.findMany({
    where: { type: { in: [...BREAKDOWN_ITEM_TYPES] } },
    orderBy: { id: "asc" },
  });
  const contractIds = [...new Set(payments.map((p) => p.contractId))];
  const contracts = await prisma.contract.findMany({
    where: { id: { in: contractIds } },
    include: { room: { select: { isCarpark: true } } },
  });
  // A month's rent after any signed 合同修改 (docs/RULES.md 第 14 条) — the bills follow it.
  const amendmentsOf = await signedAmendmentsByContract(contractIds);

  const view = (p: (typeof payments)[number]) => ({
    paymentCode: p.paymentCode,
    amountDue: Number(p.amountDue),
    amountPaid: Number(p.amountPaid),
    status: p.status,
    dueDate: p.dueDate,
    paidDate: p.paidDate,
    notes: p.notes,
  });

  const duplicates: {
    contractCode: string;
    tenantName: string;
    type: string;
    periodMonth: string | null;
    totalAmountDue: number;
    reason: string;
    rows: ReturnType<typeof view>[];
  }[] = [];

  for (const c of contracts) {
    const mine = payments.filter((p) => p.contractId === c.id);
    const { breakdown } = computeBillBreakdown(c, mine, c.room.isCarpark);
    for (const b of breakdown) {
      const rows = mine.filter((p) => p.type === b.item);
      const base = { contractCode: c.contractCode, tenantName: c.tenantName, type: b.item };
      if (cents(b.paid) > cents(b.due)) {
        duplicates.push({
          ...base,
          periodMonth: null,
          totalAmountDue: b.due,
          reason: `已收 ${fmtMoney(b.paid)}，比应收 ${fmtMoney(b.due)} 多 ${fmtMoney(rm(cents(b.paid) - cents(b.due)))} — 可能同一笔钱记了 2 次`,
          rows: rows.filter((p) => p.status === "Paid").map(view),
        });
      }
      const refC = cents(contractAmount(c, b.item));
      if ((ONE_TIME_ITEMS as readonly string[]).includes(b.item)) {
        const bills = rows.filter(isBill);
        const billedC = bills.reduce((s, p) => s + cents(p.amountDue), 0);
        if (bills.length > 1 && billedC > refC) {
          duplicates.push({
            ...base,
            periodMonth: null,
            totalAmountDue: rm(billedC),
            reason: `账单加起来 ${fmtMoney(rm(billedC))}，比合同上的 ${fmtMoney(rm(refC))} 多`,
            rows: bills.map(view),
          });
        }
      } else if (b.item === "RENTAL" || b.item === "CARPARK") {
        const byMonth = new Map<string, typeof rows>();
        for (const p of rows.filter((p) => isBill(p) && p.periodMonth)) {
          byMonth.set(p.periodMonth!, [...(byMonth.get(p.periodMonth!) ?? []), p]);
        }
        for (const [month, bills] of byMonth) {
          const billedC = bills.reduce((s, p) => s + cents(p.amountDue), 0);
          const monthRent = rentForPeriod(c, amendmentsOf.get(c.id) ?? [], month);
          const monthC = cents(b.item === "CARPARK" ? monthRent.carpark : monthRent.room);
          if (bills.length > 1 && billedC > Math.max(refC, monthC)) {
            duplicates.push({
              ...base,
              periodMonth: month,
              totalAmountDue: rm(billedC),
              reason: `这个月的账单加起来 ${fmtMoney(rm(billedC))}，比月租 ${fmtMoney(rm(Math.max(refC, monthC)))} 多`,
              rows: bills.map(view),
            });
          }
        }
      }
    }
  }

  duplicates.sort((a, b) => a.contractCode.localeCompare(b.contractCode));
  return NextResponse.json({ success: true, duplicates });
}
