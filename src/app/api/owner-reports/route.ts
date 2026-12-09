import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { previousMonth } from "@/lib/ownerReport";
import { todayMY } from "@/lib/tenure";
import {
  canEditOwnerReports,
  canSeeOwnerReports,
  loadOwnerUnits,
  reportView,
  upsertDraft,
} from "@/lib/ownerReportServer";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** GET /api/owner-reports?month=YYYY-MM — that month's reports, every owner, and units with
 * missing 屋主 details (docs/RULES.md 第 25 条). Default month = last month. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canSeeOwnerReports(user))
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const q = req.nextUrl.searchParams.get("month") ?? "";
  const month = MONTH.test(q) ? q : previousMonth(todayMY());
  const [{ groups, checks }, reports] = await Promise.all([
    loadOwnerUnits(),
    prisma.ownerReport.findMany({ where: { month }, orderBy: { ownerName: "asc" } }),
  ]);
  const has = new Set(reports.map((r) => r.ownerKey));
  return NextResponse.json({
    success: true,
    month,
    reports: reports.map(reportView),
    owners: groups.map((g) => ({
      ownerKey: g.ownerKey,
      ownerName: g.ownerName,
      ownerPhone: g.ownerPhone,
      units: g.units.map((u) => u.propertyCode),
      hasReport: has.has(g.ownerKey),
    })),
    checks: checks.filter((c) => c.issues.length),
    canEdit: canEditOwnerReports(user),
  });
}

const body = z.object({
  month: z.string().regex(MONTH, "月份格式不对"),
  /** One owner only (rebuild); empty = every owner who has no report yet for that month. */
  ownerKey: z.string().optional(),
});

/** POST /api/owner-reports — make drafts for a month (the same as the 1st-of-the-month job). */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canEditOwnerReports(user))
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料不完整" }, { status: 400 });
  const { month, ownerKey } = parsed.data;
  const { groups } = await loadOwnerUnits();
  const pick = ownerKey ? groups.filter((g) => g.ownerKey === ownerKey) : groups;
  if (!pick.length)
    return NextResponse.json({ success: false, message: "找不到屋主。请先在 楼盘 → 单位资料 填好屋主名字和管理费 %" }, { status: 400 });
  let made = 0;
  for (const g of pick) {
    if (!ownerKey) {
      const has = await prisma.ownerReport.findUnique({ where: { ownerKey_month: { ownerKey: g.ownerKey, month } }, select: { id: true } });
      if (has) continue;
    }
    const r = await upsertDraft(g, month, user.name);
    if (!r.skipped) made++;
  }
  return NextResponse.json({
    success: true,
    message: made ? `屋主报表 ${month}：已生成 ${made} 份草稿` : `屋主报表 ${month}：每位屋主都已经有了`,
  });
}

export const POST = withActivity(handlePOST);
