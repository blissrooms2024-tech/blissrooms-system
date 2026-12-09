import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import type { Prisma } from "@/generated/prisma/client";
import { canEditReport, reportTotals, round2, type OwnerReportData } from "@/lib/ownerReport";
import { canEditOwnerReports, canSeeOwnerReports, loadOwnerUnits, reportView, upsertDraft } from "@/lib/ownerReportServer";
import { fmtMoney } from "@/lib/format";

type Ctx = { params: Promise<{ reportCode: string }> };

/** GET /api/owner-reports/OR-0001 */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canSeeOwnerReports(user))
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { reportCode } = await params;
  const r = await prisma.ownerReport.findUnique({ where: { reportCode } });
  if (!r) return NextResponse.json({ success: false, message: "找不到这份屋主报表" }, { status: 404 });
  return NextResponse.json({ success: true, report: reportView(r), canEdit: canEditOwnerReports(user) });
}

const money = z.coerce.number().finite().transform(round2);
const text = (max: number) => z.string().trim().max(max);
const line = z.object({
  id: text(60).min(1),
  section: z.enum(["OTHER_INCOME", "SERVICES", "BILLS", "DEPOSIT"]),
  label: text(120).min(1, "每一行都要写名称"),
  note: text(160).nullish(),
  amount: money,
  ref: text(40).nullish(),
});
const room = z.object({
  roomCode: text(40).min(1),
  roomRef: text(40),
  label: text(120),
  tenantName: text(120).nullish(),
  status: z.enum(["RECEIVED", "NOT_RECEIVED", "VACANT"]),
  rent: money,
  isNew: z.boolean().optional(),
});
const unit = z.object({ propertyCode: text(40), rooms: z.array(room).max(60), lines: z.array(line).max(200) });

const patch = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), units: z.array(unit).max(30), highlights: z.array(text(300)).max(30) }),
  z.object({ action: z.literal("rebuild") }),
  z.object({ action: z.literal("confirm") }),
  z.object({ action: z.literal("unconfirm") }),
  z.object({ action: z.literal("sent") }),
  z.object({
    action: z.literal("transfer"),
    transferDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
    transferRef: text(60),
  }),
]);

/** PATCH — save edits / rebuild from the system (drafts only), confirm, back to draft, mark sent,
 * record the transfer to the owner. */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canEditOwnerReports(user))
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { reportCode } = await params;
  const r = await prisma.ownerReport.findUnique({ where: { reportCode } });
  if (!r) return NextResponse.json({ success: false, message: "找不到这份屋主报表" }, { status: 404 });
  const parsed = patch.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料不完整" }, { status: 400 });
  const b = parsed.data;
  const who = `${r.reportCode} ${r.ownerName} ${r.month}`;
  const draftOnly = () =>
    NextResponse.json({ success: false, message: "已确认的报表不能改，先按「改回草稿」" }, { status: 400 });

  if (b.action === "save") {
    if (!canEditReport(r.status)) return draftOnly();
    const old = r.data as unknown as OwnerReportData;
    // Unit identity (title, fee %) stays as built; only rooms, lines and highlights change.
    const units = old.units.map((u) => {
      const inc = b.units.find((x) => x.propertyCode === u.propertyCode);
      return inc ? { ...u, rooms: inc.rooms.map((x) => ({ ...x, tenantName: x.tenantName ?? null })), lines: inc.lines } : u;
    });
    const data: OwnerReportData = { units, highlights: b.highlights.filter(Boolean) };
    const payout = reportTotals(data).payout;
    await prisma.ownerReport.update({
      where: { id: r.id },
      data: { data: data as unknown as Prisma.InputJsonValue, payout, updatedBy: user.name },
    });
    return NextResponse.json({ success: true, message: `屋主报表已保存：${who}，Payout ${fmtMoney(payout)}` });
  }
  if (b.action === "rebuild") {
    if (!canEditReport(r.status)) return draftOnly();
    const { groups } = await loadOwnerUnits();
    const g = groups.find((x) => x.ownerKey === r.ownerKey);
    if (!g) return NextResponse.json({ success: false, message: "这位屋主已经没有单位（楼盘里屋主名字改了？）" }, { status: 400 });
    const out = await upsertDraft(g, r.month, user.name);
    return NextResponse.json({ success: true, message: `屋主报表已按系统资料重新生成：${who}，Payout ${fmtMoney(Number(out.report.payout))}` });
  }
  if (b.action === "confirm") {
    if (r.status !== "DRAFT") return NextResponse.json({ success: false, message: "已经确认了" }, { status: 400 });
    await prisma.ownerReport.update({ where: { id: r.id }, data: { status: "CONFIRMED", confirmedAt: new Date(), confirmedBy: user.name } });
    return NextResponse.json({ success: true, message: `屋主报表已确认：${who}` });
  }
  if (b.action === "unconfirm") {
    if (r.status === "DRAFT") return NextResponse.json({ success: false, message: "已经是草稿" }, { status: 400 });
    await prisma.ownerReport.update({ where: { id: r.id }, data: { status: "DRAFT", confirmedAt: null, confirmedBy: null } });
    return NextResponse.json({ success: true, message: `屋主报表改回草稿：${who}` });
  }
  if (b.action === "sent") {
    if (r.status === "DRAFT") return NextResponse.json({ success: false, message: "先确认才发给屋主" }, { status: 400 });
    await prisma.ownerReport.update({ where: { id: r.id }, data: { status: "SENT", sentAt: new Date(), sentBy: user.name } });
    return NextResponse.json({ success: true, message: `屋主报表已发给屋主（WhatsApp）：${who}` });
  }
  // transfer
  await prisma.ownerReport.update({
    where: { id: r.id },
    data: {
      transferDate: b.transferDate ? new Date(`${b.transferDate}T00:00:00.000Z`) : null,
      transferRef: b.transferRef || null,
      updatedBy: user.name,
    },
  });
  return NextResponse.json({
    success: true,
    message: b.transferDate ? `屋主报表记下转账：${who}，${b.transferDate}${b.transferRef ? `（${b.transferRef}）` : ""}` : `屋主报表清掉转账记录：${who}`,
  });
}

/** DELETE — drafts only (10 秒内可撤回). */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canEditOwnerReports(user))
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { reportCode } = await params;
  const r = await prisma.ownerReport.findUnique({ where: { reportCode } });
  if (!r) return NextResponse.json({ success: false, message: "找不到这份屋主报表" }, { status: 404 });
  if (r.status !== "DRAFT") return NextResponse.json({ success: false, message: "只能删草稿；已确认的先改回草稿" }, { status: 400 });
  await prisma.ownerReport.delete({ where: { id: r.id } });
  return NextResponse.json({ success: true, message: `屋主报表草稿已删除：${r.reportCode} ${r.ownerName} ${r.month}` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
