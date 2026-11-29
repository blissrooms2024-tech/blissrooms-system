import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { newId } from "@/lib/id";
import { withActivity } from "@/lib/activity";
import { loadCommission } from "@/lib/commissions";
import { fmtMoney } from "@/lib/format";

/** Admin-only: the ONLY place an Agent's commission actually gets paid out and booked as a
 * real COMMISSION Expense — entering the amount (Edit Contract) only records what's owed,
 * same split as a maintenance job's cost vs its pay-out. Blocked once already Paid so this can
 * never double-book, and if the room has no property to book against, pays it anyway but warns
 * (same convention as the maintenance payout).
 *
 * A new contract's commission (lib/commission.ts) can only go out once the tenant has done the
 * move-in check and paid every deposit; the amount paid — typed in or worked out by the rule —
 * is written onto the contract, so it's fixed from then on. */
async function handlePOST(
  _req: NextRequest,
  { params }: { params: Promise<{ contractId: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以发放佣金" }, { status: 403 });
  }

  const { contractId } = await params;
  const contract = await prisma.contract.findUnique({
    where: { contractCode: contractId },
    include: { room: { select: { propertyId: true } }, agent: { select: { name: true } } },
  });
  if (!contract) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (contract.commStatus === "Paid") {
    return NextResponse.json({ success: false, message: "这张合同的佣金已经发过了" }, { status: 409 });
  }
  const row = await loadCommission(contract.id);
  if (!row) {
    return NextResponse.json({ success: false, message: "这张合同没有佣金（还没填金额）" }, { status: 409 });
  }
  const view = row.commission;
  if (view.state === "WAITING") {
    const missing = [
      !view.signed && "合同还没生效",
      !view.movedIn && "租客还没做入住检查",
      view.depositsOwed > 0 && `押金还差 ${fmtMoney(view.depositsOwed)}`,
    ].filter(Boolean);
    return NextResponse.json(
      { success: false, message: `还不能发 ${contract.contractCode} 的佣金：${missing.join("、")}` },
      { status: 409 }
    );
  }

  const now = new Date();
  const amount = view.amount;
  // Only the request that actually flips it to Paid books the expense, so a double tap (or two
  // people paying at once) can't pay twice.
  const flipped = await prisma.contract.updateMany({
    where: { id: contract.id, OR: [{ commStatus: null }, { commStatus: { not: "Paid" } }] },
    data: { commAmount: amount, commStatus: "Paid", commPaidAt: now },
  });
  if (flipped.count === 0) {
    return NextResponse.json({ success: false, message: "这张合同的佣金已经发过了" }, { status: 409 });
  }

  let expenseWarning = "";
  const propertyId = contract.room.propertyId;
  if (propertyId) {
    await prisma.expense.create({
      data: {
        expenseCode: await newId("EX"),
        propertyId,
        category: "COMMISSION",
        customLabel: contract.agent.name,
        amount,
        periodMonth: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
        expenseDate: now,
        notes: `Agent 佣金 — ${contract.agent.name} (合同 ${contract.contractCode}, 租客 ${contract.tenantName})`,
        recordedBy: user.name,
      },
    });
  } else {
    expenseWarning = " | ⚠️ 这间房没有关联楼盘，没有登记支出";
  }

  return NextResponse.json({
    success: true,
    message: `✅ 佣金已发放: RM${amount.toFixed(2)} (${contract.agent.name})${expenseWarning}`,
  });
}

export const POST = withActivity(handlePOST);
