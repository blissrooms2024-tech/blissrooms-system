import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { notifyTenantBillReviewed } from "@/lib/mail";
import { withActivity } from "@/lib/activity";
import { billsStillOwed, computeBillBreakdown, isBill, isBreakdownItem, cents, rm } from "@/lib/billBreakdown";
import { paymentTypeLabel } from "@/lib/config";
import { fmtMoney } from "@/lib/format";

/** How much more than what's still owed approving this slip would record as paid (RM) — e.g.
 * the tenant uploaded a slip for money the Agent has already recorded through 收款. 0 = fine. */
async function overpaidBy(payment: { id: string; contractId: string; type: string; amountPaid: unknown; dueDate: Date | null; paymentCode: string }) {
  if (!isBreakdownItem(payment.type)) return { over: 0, owed: 0 };
  const c = await prisma.contract.findUnique({ where: { id: payment.contractId }, include: { room: { select: { isCarpark: true } } } });
  if (!c) return { over: 0, owed: 0 };
  const payments = await prisma.payment.findMany({ where: { contractId: c.id } });
  const owedC = isBill(payment)
    ? (billsStillOwed(c, payments, c.room.isCarpark).get(payment.paymentCode) ?? 0)
    : cents(computeBillBreakdown(c, payments, c.room.isCarpark).breakdown.find((b) => b.item === payment.type)?.outstanding ?? 0);
  return { over: rm(Math.max(cents(payment.amountPaid) - owedC, 0)), owed: rm(owedC) };
}

async function handlePOST(
  req: NextRequest,
  { params }: { params: Promise<{ paymentId: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以批准" }, { status: 403 });
  }
  const { paymentId } = await params;
  const payment = await prisma.payment.findUnique({ where: { id: paymentId }, include: { contract: true } });
  if (!payment) return NextResponse.json({ success: false, message: "找不到这笔账单" }, { status: 404 });
  if (payment.status !== "PENDING_REVIEW") {
    return NextResponse.json({ success: false, message: "这笔账单不是等审核的状态" }, { status: 409 });
  }

  // Approving a slip for money that's already been recorded (the Agent's 收款, an earlier slip …)
  // would count the same money twice — ask first; Admin approves anyway only on purpose.
  const body = (await req.json().catch(() => null)) as { force?: unknown } | null;
  if (body?.force !== true) {
    const { over, owed } = await overpaidBy(payment);
    if (over > 0) {
      const what = paymentTypeLabel(payment.type, payment.customLabel);
      return NextResponse.json(
        {
          success: false,
          needsConfirm: true,
          message:
            owed > 0
              ? `${what}只还欠 ${fmtMoney(owed)}，这张交易单是 ${fmtMoney(Number(payment.amountPaid))} — 多出的 ${fmtMoney(over)} 可能已经记过了（Agent 的收款或别的交易单）。`
              : `${what}已经付清了，这张交易单 ${fmtMoney(Number(payment.amountPaid))} 可能跟已经记过的收款重复（Agent 的收款或别的交易单）。`,
        },
        { status: 409 }
      );
    }
  }

  await prisma.payment.update({
    where: { id: paymentId },
    data: { status: "Paid", reviewedBy: user.name, reviewedAt: new Date(), reviewNote: null },
  });

  if (payment.tenantId) {
    const tenant = await prisma.user.findUnique({ where: { id: payment.tenantId } });
    if (tenant) {
      await notifyTenantBillReviewed(
        tenant,
        {
          paymentCode: payment.paymentCode,
          contractCode: payment.contract.contractCode,
          roomCode: payment.roomCode,
          type: payment.type,
          amountDue: Number(payment.amountDue),
          amountPaid: Number(payment.amountPaid),
          periodMonth: payment.periodMonth,
        },
        true,
        null,
        user.name
      );
    }
  }

  // An AC bill without a billing month is a prepaid top-up; a metered monthly AC bill is just paid.
  const label = payment.type === "AC" && !payment.periodMonth ? "已充值" : "已批准";
  return NextResponse.json({ success: true, message: `✅ ${payment.paymentCode} ${label}` });
}

export const POST = withActivity(handlePOST);
