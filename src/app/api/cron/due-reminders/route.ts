import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { todayMY } from "@/lib/tenure";
import { DUE_SOON_DAYS, LIVE_CONTRACT_STATUSES, dueReminderFor, daysOverdue, type ReminderSlot } from "@/lib/lateFees";
import { sendPaymentReminders } from "@/lib/dueReminders";
import { emailOccupantsAsks } from "@/lib/occupantsAskServer";

const DAY = 24 * 3600 * 1000;

/** Vercel Cron: ?slot=morning at 10am Malaysia (02:00 UTC), ?slot=night at 10pm (14:00 UTC).
 * Morning: bills due in 3 days, and bills due today. Night: bills due today still unpaid — the
 * last reminder before the fines start tomorrow (docs/RULES.md 第 8 条). */
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ success: false, message: "unauthorized" }, { status: 401 });
  }
  const slot: ReminderSlot = req.nextUrl.searchParams.get("slot") === "night" ? "NIGHT" : "MORNING";

  const today = todayMY();
  const startOfTodayMY = new Date(`${today}T00:00:00+08:00`);
  // Today through 3 days ahead, Malaysian days.
  const bills = await prisma.payment.findMany({
    where: {
      status: { in: ["PENDING", "REJECTED"] },
      type: { notIn: ["LATE_FEE", "CREDIT"] },
      dueDate: { gte: startOfTodayMY, lt: new Date(startOfTodayMY.getTime() + (DUE_SOON_DAYS + 1) * DAY) },
      contract: { status: { in: [...LIVE_CONTRACT_STATUSES] } },
    },
    select: { id: true, dueDate: true },
  });

  const out: Record<string, { sent: number; skipped: number }> = {};
  for (const kind of ["SOON", "TODAY", "FINAL"] as const) {
    const ids = bills.filter((b) => dueReminderFor(daysOverdue(b.dueDate, today), slot) === kind).map((b) => b.id);
    if (!ids.length) continue;
    const r = await sendPaymentReminders(ids, kind, "system-cron");
    out[kind] = { sent: r.sent, skipped: r.skipped };
  }
  // 几个人住 not confirmed yet → ask the tenant by email, once per contract (RULES 第 22 条).
  const occupantsAsk = slot === "MORNING" ? await emailOccupantsAsks("system-cron") : undefined;
  return NextResponse.json({ success: true, slot, today, ...out, occupantsAsk });
}
