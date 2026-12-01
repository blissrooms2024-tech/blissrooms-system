import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { runMonthlyRentJob } from "@/lib/monthlyRentJob";
import { withActivity } from "@/lib/activity";

/** Admin-triggered catch-up for the scheduled monthly-rent cron — same job, same idempotency
 * (safe to click even if the cron already ran this month, it just creates nothing new), for
 * whenever the automatic run was missed or Admin wants this month's bills out immediately. */
async function handlePOST() {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ADMIN" && user.role !== "BOSS")) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以手动生成" }, { status: 403 });
  }

  const result = await runMonthlyRentJob(`Admin (${user.name}) - 手动生成`);
  const message = `✅ 已生成 ${result.periodMonth} 房租账单: 房租 ${result.rentalCreated} 笔, 车位 ${result.carparkCreated} 笔${
    result.waivedByBookingFee ? `, ${result.waivedByBookingFee} 份新合同的第一个完整的月用预付租金抵扣` : ""
  }${result.creditApplied ? `, ${result.creditApplied} 笔用预收余额抵扣` : ""}${
    result.skippedExpiring ? ` (跳过: ${result.skippedExpiring} 份快到期)` : ""
  }${result.skippedBeforeFirstMonth ? ` (还没到第一个完整的月: ${result.skippedBeforeFirstMonth} 份)` : ""}`;

  return NextResponse.json({ success: true, message, ...result });
}

export const POST = withActivity(handlePOST);
