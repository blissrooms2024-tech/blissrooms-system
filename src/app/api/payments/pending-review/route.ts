import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { serialize } from "@/lib/serialize";
import { stillOwedOnBills } from "@/lib/contractMoney";

/** Admin's queue of tenant-uploaded slips awaiting approval/rejection. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "BOSS"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }

  const payments = await prisma.payment.findMany({
    where: { status: "PENDING_REVIEW" },
    orderBy: { paidDate: "desc" },
    include: { contract: { select: { contractCode: true } } },
  });

  // What's really still owed on each bill, to check the tenant's number against (docs/RULES.md 第 5 条).
  const owed = await stillOwedOnBills(payments.filter((p) => p.dueDate != null));

  return NextResponse.json({
    success: true,
    payments: serialize(
      payments.map((p) => ({
        id: p.id,
        paymentCode: p.paymentCode,
        contractCode: p.contract.contractCode,
        roomCode: p.roomCode,
        tenantName: p.tenantName,
        type: p.type,
        amountDue: p.amountDue,
        amountPaid: p.amountPaid,
        // What the tenant says they transferred (the whole slip); null on older slips.
        slipAmount: p.slipAmount,
        owed: owed.get(p.id) ?? Number(p.amountPaid),
        periodMonth: p.periodMonth,
        dueDate: p.dueDate,
        paidDate: p.paidDate,
        receiptLink: p.receiptLink,
        notes: p.notes,
        customLabel: p.customLabel,
        // serialize() trims dates to the day; the review page also wants the time of upload.
        uploadedAt: p.paidDate && !isNaN(p.paidDate.getTime()) ? p.paidDate.toISOString() : null,
      }))
    ),
  });
}
