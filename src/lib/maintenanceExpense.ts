/**
 * 报修工钱进账 — docs/RULES.md 第 21 条 (Chloe 10/12/2026): like an approved 报销, a repair's cost
 * is a company expense once the job is done (审核通过 · 已完成) and its 工钱 is filled in — it shows
 * in 支出明细 / P&L / 单位月报 / 会计导出 for the month the job was completed, whether or not the
 * worker has been paid yet. 「出工钱」 only records that it was paid (the expense isn't counted again).
 *  - cost changed / job reopened / cancelled before it's paid → the expense follows (or goes);
 *  - once paid, the expense stays as it is (the cost can't be changed then either).
 * One Expense row per request, found by its note 「报修单 MR-xxxx …」 (the same tag P&L uses to
 * skip the older, unbooked payouts).
 */
import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { myDay } from "@/lib/tenure";
import { fmtDate } from "@/lib/format";
import { roomRefLabel } from "@/lib/roomRefServer";

type Req = {
  requestCode: string;
  status: string;
  cost: unknown;
  resolvedAt: Date | null;
  updatedAt: Date;
  costPaidAt: Date | null;
  propertyId: string | null;
};

/** Pure: should this request have its expense booked, and for which month ("YYYY-MM")? */
export function maintenanceExpensePlan(r: Req): { book: false } | { book: true; amount: number; month: string; day: Date } {
  const amount = r.cost == null ? 0 : Number(r.cost);
  // Done (审核通过), or paid out already (paying an unfinished job books it, as before).
  if ((r.status !== "COMPLETED" && !r.costPaidAt) || !(amount > 0) || !r.propertyId) return { book: false };
  const day = r.status === "COMPLETED" ? (r.resolvedAt ?? r.updatedAt) : r.costPaidAt!;
  return { book: true, amount, month: myDay(day)!.slice(0, 7), day };
}

/** The note on its Expense row. Starts 「报修单 MR-xxxx 」 — bookedLegacyRefs reads that. */
const tag = (code: string) => `报修单 ${code} `;
/** 「 (MNT261201)」 — the 付款单 that paid it (docs/RULES.md 第 31 条). */
const voucher = (r: { wagePayoutCode: string | null }) => (r.wagePayoutCode ? ` (${r.wagePayoutCode})` : "");

/** Book / update / remove one request's expense to match it. Returns a warning when it can't be
 * booked because the request has no unit. */
export async function syncMaintenanceExpense(requestCode: string, recordedBy: string): Promise<string> {
  const r = await prisma.maintenanceRequest.findUnique({
    where: { requestCode },
    include: { contract: { select: { room: { select: { propertyId: true } } } } },
  });
  const existing = await prisma.expense.findFirst({ where: { category: "MAINTENANCE", notes: { startsWith: tag(requestCode) } } });
  if (!r) {
    if (existing && !/已出钱/.test(existing.notes ?? "")) await prisma.expense.delete({ where: { id: existing.id } });
    return "";
  }
  // Paid out: what was booked is fixed in the books.
  if (existing && r.costPaidAt) {
    if (!/已出钱/.test(existing.notes ?? "")) {
      await prisma.expense.update({ where: { id: existing.id }, data: { notes: `${existing.notes!.replace(/ · 待出钱$/, "")} · 已出钱 ${fmtDate(r.costPaidAt.toISOString())}${voucher(r)}` } });
    }
    return "";
  }
  const propertyId = r.propertyId ?? r.contract?.room.propertyId ?? null;
  // Paid before this rule and never booked: book it in the month it was paid, as it was counted.
  const plan = maintenanceExpensePlan({ ...r, propertyId, ...(r.costPaidAt ? { status: "PAID_OUT", resolvedAt: null } : {}) });
  if (!plan.book) {
    if (existing) await prisma.expense.delete({ where: { id: existing.id } });
    const cost = r.cost == null ? 0 : Number(r.cost);
    return (r.status === "COMPLETED" || r.costPaidAt) && cost > 0 && !propertyId ? " | ⚠️ 这间房没有关联楼盘，没有登记支出" : "";
  }
  const who = `${r.workerType === "OUTSOURCED" ? "外包" : "员工"}: ${r.assignedTo ?? "-"}`;
  const paid = r.costPaidAt ? `已出钱 ${fmtDate(r.costPaidAt.toISOString())}${voucher(r)}` : "待出钱";
  const data = {
    propertyId,
    category: "MAINTENANCE" as const,
    customLabel: r.title,
    amount: plan.amount,
    periodMonth: plan.month,
    expenseDate: plan.day,
    notes: `${tag(r.requestCode)}(${await roomRefLabel(r.roomCode)}) — ${who} · ${paid}`,
  };
  if (existing) await prisma.expense.update({ where: { id: existing.id }, data });
  else await prisma.expense.create({ data: { ...data, expenseCode: await newId("EX"), recordedBy } });
  return "";
}

/** Every finished repair with a cost and no expense yet (from before this rule) — booked now. */
export async function syncAllMaintenanceExpenses(): Promise<number> {
  const [jobs, booked] = await Promise.all([
    prisma.maintenanceRequest.findMany({ where: { status: "COMPLETED", cost: { gt: 0 }, costPaidAt: null }, select: { requestCode: true } }),
    prisma.expense.findMany({ where: { category: "MAINTENANCE", notes: { startsWith: "报修单 " } }, select: { notes: true } }),
  ]);
  const have = new Set(booked.map((e) => /^报修单 (\S+)/.exec(e.notes ?? "")?.[1]));
  let n = 0;
  for (const j of jobs) {
    if (have.has(j.requestCode)) continue;
    await syncMaintenanceExpense(j.requestCode, "System");
    n++;
  }
  return n;
}
