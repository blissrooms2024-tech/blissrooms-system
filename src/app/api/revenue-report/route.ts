import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { inIncomeRange, incomeWhere } from "@/lib/incomeMonth";
import { getCurrentUser } from "@/lib/auth/session";
import { isDepositLiabilityType } from "@/lib/config";

/** Company-wide revenue report behind the dashboard's 营业额 boxes — same idea as the
 * per-property monthly report, just rolled up across every property. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !["BOSS", "ADMIN", "ACCOUNTANT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }

  const period = req.nextUrl.searchParams.get("period") || "month";
  const now = new Date();

  let month = "";
  let year = now.getFullYear();

  if (period === "month") {
    month = req.nextUrl.searchParams.get("month") || now.toISOString().slice(0, 7);
    const m = /^(\d{4})-(\d{2})$/.exec(month);
    if (!m) return NextResponse.json({ success: false, message: "月份格式不对, 要 YYYY-MM" }, { status: 400 });
  } else if (period === "year") {
    year = Number(req.nextUrl.searchParams.get("year")) || now.getFullYear();
  } else if (period !== "all") {
    return NextResponse.json({ success: false, message: "period 要是 month / year / all" }, { status: 400 });
  }

  const fromM = period === "month" ? month : period === "year" ? `${year}-01` : null;
  const toM = period === "month" ? month : period === "year" ? `${year}-12` : null;
  const fetched = await prisma.payment.findMany({
    // 房租、车位 by the bill's month, the rest by the day paid (lib/incomeMonth).
    where: incomeWhere(fromM, toM),
    select: { roomCode: true, type: true, amountPaid: true, paidDate: true, periodMonth: true, method: true },
  });
  const payments = fetched.filter((p) => inIncomeRange(p, fromM, toM));

  const roomCodes = [...new Set(payments.map((p) => p.roomCode))];
  const rooms = roomCodes.length
    ? await prisma.room.findMany({ where: { roomCode: { in: roomCodes } }, select: { roomCode: true, propertyName: true } })
    : [];
  const propertyByRoom = new Map(rooms.map((r) => [r.roomCode, r.propertyName]));

  const byType: Record<string, number> = {};
  const byPropertyMap = new Map<string, number>();
  let total = 0;

  for (const p of payments) {
    const amt = Number(p.amountPaid);
    total += amt;
    byType[p.type] = (byType[p.type] || 0) + amt;
    const propertyName = propertyByRoom.get(p.roomCode) ?? "其他";
    byPropertyMap.set(propertyName, (byPropertyMap.get(propertyName) ?? 0) + amt);
  }

  const byProperty = Array.from(byPropertyMap.entries())
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount);

  // Malaysian-standard accounting treats a refundable deposit as money held in trust (a
  // Balance Sheet liability owed back to the tenant), not earned income — only the rest counts
  // as actual operating revenue for the Income Statement, even though both sides are cash
  // collected (Debited to Cash/Bank) the same way.
  let revenueTotal = 0;
  let depositLiabilityTotal = 0;
  for (const [type, amt] of Object.entries(byType)) {
    if (isDepositLiabilityType(type)) depositLiabilityTotal += amt;
    else revenueTotal += amt;
  }

  return NextResponse.json({
    success: true,
    period,
    month,
    year,
    total,
    revenueTotal,
    depositLiabilityTotal,
    byType,
    byProperty,
    transactionCount: payments.length,
  });
}
