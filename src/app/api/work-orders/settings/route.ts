import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { todayMY } from "@/lib/tenure";
import { accessRulesOf, APPROVAL_SETTING_KEY, holidayRegionOf } from "@/lib/workOrders";
import { assignees, bigApproverIds, canUseWorkOrders, loadApprovalSettings } from "@/lib/workOrderServer";

/** GET /api/work-orders/settings — 批准门槛, each building's 公共假期 / 进出规定, the holiday list. */
export async function GET() {
  const user = await getCurrentUser();
  if (!canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const settings = await loadApprovalSettings();
  const [bigIds, people, buildings, holidays] = await Promise.all([
    bigApproverIds(settings),
    assignees(),
    prisma.building.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, code: true, holidayRegion: true, accessRules: true } }),
    prisma.publicHoliday.findMany({ where: { date: { gte: `${todayMY().slice(0, 4)}-01-01` } }, orderBy: [{ date: "asc" }, { region: "asc" }] }),
  ]);
  return NextResponse.json({
    success: true,
    settings,
    bigApproverIds: bigIds,
    people,
    buildings: buildings.map((b) => ({ ...b, region: holidayRegionOf(b), rulesShown: accessRulesOf(b) })),
    holidays,
  });
}

const schema = z.object({
  approval: z
    .object({
      enabled: z.boolean(),
      selfLimit: z.coerce.number().min(0),
      twoQuotesAbove: z.coerce.number().min(0),
      approverIds: z.array(z.string()).default([]),
    })
    .optional(),
  building: z.object({ id: z.string(), holidayRegion: z.enum(["KL", "PENANG"]).nullable(), accessRules: z.string().trim().nullable() }).optional(),
  addHoliday: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), region: z.enum(["KL", "PENANG", "BOTH"]), name: z.string().trim().min(1) }).optional(),
  removeHoliday: z.string().optional(),
});

/** PUT — change one of the settings. Boss / Admin. */
async function handlePUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;

  if (d.approval) {
    if (d.approval.twoQuotesAbove < d.approval.selfLimit) return NextResponse.json({ success: false, message: "「要 2 个报价」的数目不能少过「负责人自己批」" }, { status: 400 });
    await prisma.appSetting.upsert({
      where: { key: APPROVAL_SETTING_KEY },
      create: { key: APPROVAL_SETTING_KEY, value: JSON.stringify(d.approval), updatedBy: user.name },
      update: { value: JSON.stringify(d.approval), updatedBy: user.name },
    });
    return NextResponse.json({ success: true, message: d.approval.enabled ? `✅ 批准门槛已开：RM${d.approval.selfLimit} / RM${d.approval.twoQuotesAbove}` : "✅ 批准门槛已关" });
  }
  if (d.building) {
    const b = await prisma.building.update({ where: { id: d.building.id }, data: { holidayRegion: d.building.holidayRegion, accessRules: d.building.accessRules || null } });
    return NextResponse.json({ success: true, message: `✅ ${b.name} 的维修规定已更新` });
  }
  if (d.addHoliday) {
    const regions = d.addHoliday.region === "BOTH" ? ["KL", "PENANG"] : [d.addHoliday.region];
    for (const region of regions) {
      await prisma.publicHoliday.upsert({
        where: { date_region: { date: d.addHoliday.date, region } },
        create: { date: d.addHoliday.date, region, name: d.addHoliday.name },
        update: { name: d.addHoliday.name },
      });
    }
    return NextResponse.json({ success: true, message: `✅ 公共假期 ${d.addHoliday.date} 已加` });
  }
  if (d.removeHoliday) {
    const h = await prisma.publicHoliday.findUnique({ where: { id: d.removeHoliday } });
    if (!h) return NextResponse.json({ success: false, message: "找不到" }, { status: 404 });
    await prisma.publicHoliday.delete({ where: { id: h.id } });
    return NextResponse.json({ success: true, message: `✅ ${h.date} ${h.name} 已删除` });
  }
  return NextResponse.json({ success: false, message: "没有要改的" }, { status: 400 });
}

export const PUT = withActivity(handlePUT);
