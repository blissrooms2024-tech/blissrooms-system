import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import { todayMY } from "@/lib/tenure";
import { codePrefix, SOURCES } from "@/lib/workOrders";
import { assignees, canUseWorkOrders, historyEntry, isOurFile, ORDER_INCLUDE, orderRow } from "@/lib/workOrderServer";

/** GET /api/work-orders — every work order as a list row, plus who can be 负责人. */
export async function GET() {
  const user = await getCurrentUser();
  if (!canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const today = todayMY();
  const [orders, people] = await Promise.all([prisma.workOrder.findMany({ include: ORDER_INCLUDE, orderBy: { createdAt: "desc" } }), assignees()]);
  return NextResponse.json({ success: true, today, orders: orders.map((o) => orderRow(o, today)), assignees: people });
}

const createSchema = z.object({
  propertyCode: z.string().trim().min(1),
  roomCode: z.string().trim().optional().default(""),
  source: z.enum(Object.keys(SOURCES) as [keyof typeof SOURCES]),
  reportedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  problem: z.string().trim().min(1),
  details: z.string().trim().optional().default(""),
  urgency: z.coerce.number().int().min(1).max(4),
  assigneeId: z.string().trim().min(1),
  payer: z.enum(["COMPANY", "TENANT"]).default("COMPANY"),
  ownerConsentNeeded: z.boolean().default(false),
  workerType: z.enum(["IN_HOUSE", "CONTRACTOR"]).default("IN_HOUSE"),
  contractorId: z.string().trim().optional().default(""),
  requestCode: z.string().trim().optional().default(""),
  videosReport: z.array(z.string()).max(10).default([]),
});

/** POST /api/work-orders — 接单登记 (SOP step 1). The room is picked from the system's rooms, never typed. */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "单位、问题、来源、报修日期、紧急程度、负责人一定要填" }, { status: 400 });
  const d = parsed.data;

  const property = await prisma.property.findUnique({ where: { propertyCode: d.propertyCode }, include: { rooms: { select: { id: true, roomCode: true } } } });
  if (!property) return NextResponse.json({ success: false, message: "找不到这个单位" }, { status: 404 });
  const room = d.roomCode ? property.rooms.find((r) => r.roomCode === d.roomCode) : null;
  if (d.roomCode && !room) return NextResponse.json({ success: false, message: "这个单位没有这间房" }, { status: 400 });
  if (d.reportedDate > todayMY()) return NextResponse.json({ success: false, message: "报修日期不能是还没到的日子" }, { status: 400 });

  const assignee = await prisma.user.findFirst({ where: { id: d.assigneeId, role: { in: ["BOSS", "ADMIN"] }, status: "ACTIVE" }, select: { id: true, name: true } });
  if (!assignee) return NextResponse.json({ success: false, message: "负责人要是 Boss / Admin" }, { status: 400 });
  if (d.workerType === "CONTRACTOR" && d.contractorId) {
    const c = await prisma.contractor.findUnique({ where: { id: d.contractorId } });
    if (!c) return NextResponse.json({ success: false, message: "找不到这个师傅" }, { status: 400 });
  }
  if (d.videosReport.some((u) => !isOurFile(u))) return NextResponse.json({ success: false, message: "文件要先上传" }, { status: 400 });

  const code = await newId(codePrefix(d.reportedDate.slice(0, 4)));
  await prisma.workOrder.create({
    data: {
      code,
      propertyId: property.id,
      roomId: room?.id ?? null,
      requestCode: d.requestCode || null,
      source: d.source,
      reportedDate: d.reportedDate,
      problem: d.problem,
      details: d.details || null,
      urgency: d.urgency,
      assigneeId: assignee.id,
      assigneeName: assignee.name,
      payer: d.payer,
      ownerConsentNeeded: d.ownerConsentNeeded,
      workerType: d.workerType,
      contractorId: d.workerType === "CONTRACTOR" && d.contractorId ? d.contractorId : null,
      issues: [d.problem],
      videosReport: d.videosReport,
      history: [historyEntry(user, "开单", { to: "NEW" })] as object[],
      createdById: user.sub,
      createdByName: user.name,
    },
  });
  return NextResponse.json({ success: true, code, message: `✅ 工单 ${code} 已开` });
}

export const POST = withActivity(handlePOST);
