import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { serialize } from "@/lib/serialize";
import { stillOwedOnBills } from "@/lib/contractMoney";

/** Every bill Admin has issued that isn't Paid yet — PENDING (tenant hasn't uploaded a slip),
 * PENDING_REVIEW (slip uploaded, awaiting approval — also in /payments/review), and REJECTED
 * (tenant needs to re-upload). Without this, a bill like a DRYER charge sits invisible until
 * someone opens that one tenant's contract — Admin can't spot it to follow up otherwise. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "BOSS", "ACCOUNTANT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }

  const all = await prisma.payment.findMany({
    where: { status: { in: ["PENDING", "PENDING_REVIEW", "REJECTED"] } },
    orderBy: [{ dueDate: "asc" }],
    include: { contract: { select: { contractCode: true } } },
  });
  // What's really still owed on each bill (docs/RULES.md 第 5 条): money recorded another way, or
  // the 预收余额, already covers part or all of it. A bill nothing is owed on
  // isn't unpaid — left out (one waiting for review stays: Admin still has to look at the slip).
  const owed = await stillOwedOnBills(all);
  const owedOf = (p: (typeof all)[number]) => owed.get(p.id) ?? Number(p.amountDue);
  const payments = all.filter((p) => p.status === "PENDING_REVIEW" || owedOf(p) > 0);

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
        status: p.status,
        amountDue: p.amountDue,
        // What's really still owed on it — less than amountDue when part is already covered.
        amountOwed: owedOf(p),
        amountPaid: p.amountPaid,
        periodMonth: p.periodMonth,
        dueDate: p.dueDate,
        // Set when the tenant uploads a slip (PENDING_REVIEW/REJECTED) — null while still
        // PENDING, since nothing has been submitted yet.
        submittedDate: p.paidDate,
        reviewNote: p.reviewNote,
        customLabel: p.customLabel,
        // 内部备注 — company-internal follow-up note (this list is Boss / Admin / 会计 only).
        adminRemark: p.adminRemark,
        adminRemarkBy: p.adminRemarkBy,
        adminRemarkAt: p.adminRemarkAt ? p.adminRemarkAt.toISOString() : null,
        // 延期付款 — dueDate above is already the new date.
        extendedFrom: p.extendedFrom,
        extendReason: p.extendReason,
        extendedBy: p.extendedBy,
        extendedAt: p.extendedAt ? p.extendedAt.toISOString() : null,
      }))
    ),
  });
}
