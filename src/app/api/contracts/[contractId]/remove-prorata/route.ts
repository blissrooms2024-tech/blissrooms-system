import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { computeBillBreakdown } from "@/lib/billBreakdown";
import { prorataAllowed } from "@/lib/contractDefaults";
import { fmtDate } from "@/lib/format";
import { myDay } from "@/lib/tenure";

const PRORATA_NOTE = "Pro-rata 租金 (提前入住)";
/** A paid "Pro-rata" bill on a contract with no Pro-rata period was really the first month's rent. */
const FIRST_MONTH_NOTE = "预付租金（第一个月）";
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * 移除 Pro-rata (docs/RULES.md 第 3 条): a Pro-rata put on a contract whose move-in is inside the
 * first full month — e.g. the tenancy starts on the 1st and the tenant moved in on the 2nd, so
 * that month is already the advance. Works out what removing it changes: the agreement loses the
 * Pro-rata line and its 签约总额 drops by it; a paid "Pro-rata" bill is relabelled as the first
 * month's rent (the money stays exactly as it is); an unpaid one is cancelled.
 */
async function planFor(contractCode: string) {
  const c = await prisma.contract.findUnique({
    where: { contractCode },
    include: { room: { select: { isCarpark: true } }, payments: { orderBy: { id: "asc" } } },
  });
  if (!c) return null;
  const start = myDay(c.commencementDate);
  const moveIn = myDay(c.moveInDate);
  const prorata = Number(c.prorataAmount);
  const bills = c.payments.filter((p) => p.notes === PRORATA_NOTE);
  const paid = bills.filter((p) => p.status === "Paid");
  const reviewing = bills.filter((p) => p.status === "PENDING_REVIEW");
  const partly = bills.filter((p) => p.status !== "Paid" && p.status !== "PENDING_REVIEW" && Number(p.amountPaid) > 0);
  const unpaid = bills.filter((p) => p.status !== "Paid" && p.status !== "PENDING_REVIEW" && !(Number(p.amountPaid) > 0));

  const before = computeBillBreakdown(c, c.payments, c.room.isCarpark);
  const after = computeBillBreakdown(
    c,
    c.payments.filter((p) => !unpaid.includes(p)),
    c.room.isCarpark
  );

  let blocked: string | null = null;
  if (!(prorata > 0) && bills.length === 0) blocked = "这份合同没有 Pro-rata";
  else if (prorataAllowed(start, moveIn)) {
    blocked = `入住日 ${fmtDate(moveIn)} 在第一个完整的月之前，Pro-rata 是对的。金额不对的话，用「编辑合同」或收款的「改金额」`;
  } else if (reviewing.length) blocked = `${reviewing.map((p) => p.paymentCode).join("、")} 还在等审核，先审核再移除`;
  else if (partly.length) blocked = `${partly.map((p) => p.paymentCode).join("、")} 只付了一部分，请先在收款处理`;

  return {
    contract: c,
    view: {
      contractCode: c.contractCode,
      commencementDate: start,
      moveInDate: moveIn,
      prorataAmount: prorata,
      signingTotalNow: Number(c.totalOutstanding),
      signingTotalAfter: round2(Math.max(0, Number(c.totalOutstanding) - prorata)),
      relabel: paid.map((p) => ({ paymentCode: p.paymentCode, amount: Number(p.amountPaid) })),
      cancel: unpaid.map((p) => ({ paymentCode: p.paymentCode, amount: Number(p.amountDue) })),
      money: {
        before: { due: before.totalDue, paid: before.totalPaid, outstanding: before.totalOutstanding },
        after: { due: after.totalDue, paid: after.totalPaid, outstanding: after.totalOutstanding },
      },
      blocked,
    },
    paid,
    unpaid,
  };
}

/** GET — what 移除 Pro-rata would change (shown before Admin confirms). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ success: false, message: "只有 Admin 可以看" }, { status: 403 });
  const { contractId } = await params;
  const p = await planFor(contractId);
  if (!p) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  return NextResponse.json({ success: true, plan: p.view });
}

/** POST — remove it. Every change goes in the activity log, so 恢复 puts it back. */
async function handlePOST(_req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ success: false, message: "只有 Admin 可以移除 Pro-rata" }, { status: 403 });
  const { contractId } = await params;
  const p = await planFor(contractId);
  if (!p) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (p.view.blocked) return NextResponse.json({ success: false, message: p.view.blocked }, { status: 400 });

  for (const bill of p.paid) {
    await prisma.payment.update({ where: { id: bill.id }, data: { notes: FIRST_MONTH_NOTE } });
  }
  for (const bill of p.unpaid) {
    await prisma.payment.delete({ where: { id: bill.id } });
  }
  await prisma.contract.update({
    where: { id: p.contract.id },
    data: { prorataAmount: 0, totalOutstanding: p.view.signingTotalAfter },
  });

  const parts = [
    `合约上的 Pro-rata RM${p.view.prorataAmount.toFixed(2)} 已移除，签约总额 RM${p.view.signingTotalAfter.toFixed(2)}`,
    ...p.view.relabel.map((b) => `${b.paymentCode} 改成「${FIRST_MONTH_NOTE}」`),
    ...p.view.cancel.map((b) => `${b.paymentCode} 已取消`),
  ];
  return NextResponse.json({ success: true, message: `✅ ${p.view.contractCode}：${parts.join("；")}` });
}

export const POST = withActivity(handlePOST);
