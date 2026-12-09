import { NextRequest, NextResponse } from "next/server";
import { runOwnerReportJob } from "@/lib/ownerReportServer";
import { previousMonth } from "@/lib/ownerReport";
import { todayMY } from "@/lib/tenure";

/** Vercel Cron, the 1st of every month: a draft 屋主报表 for last month for every owner
 * (docs/RULES.md 第 25 条). Boss / Admin check, confirm and send it themselves. */
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ success: false, message: "unauthorized" }, { status: 401 });
  }
  const result = await runOwnerReportJob(previousMonth(todayMY()));
  return NextResponse.json({ success: true, ...result });
}
