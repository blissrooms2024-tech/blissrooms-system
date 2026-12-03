import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { loadOpenBills } from "@/lib/openBillsServer";
import { serialize } from "@/lib/serialize";

/** Every bill Admin has issued that isn't Paid yet — PENDING (tenant hasn't uploaded a slip),
 * PENDING_REVIEW (slip uploaded, awaiting approval — also in /payments/review), and REJECTED
 * (tenant needs to re-upload). Without this, a bill like a DRYER charge sits invisible until
 * someone opens that one tenant's contract — Admin can't spot it to follow up otherwise. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "BOSS"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }

  // The same list (and amounts) as the home page's 未清账单 tile and each contract's 还欠: a bill
  // already covered by money recorded another way, or a rejected slip with no bill, isn't owed.
  const open = await loadOpenBills();

  return NextResponse.json({
    success: true,
    payments: serialize(
      open.map(({ payment: p, owed, contractCode }) => ({
        id: p.id,
        paymentCode: p.paymentCode,
        contractCode,
        roomCode: p.roomCode,
        tenantName: p.tenantName,
        type: p.type,
        status: p.status,
        // What's still owed on it (docs/RULES.md 第 5 条), not the bill's original amount.
        amountDue: owed,
        billAmount: p.amountDue,
        amountPaid: p.amountPaid,
        periodMonth: p.periodMonth,
        dueDate: p.dueDate,
        // Set when the tenant uploads a slip (PENDING_REVIEW/REJECTED) — null while still
        // PENDING, since nothing has been submitted yet.
        submittedDate: p.paidDate,
        reviewNote: p.reviewNote,
        customLabel: p.customLabel,
      }))
    ),
  });
}
