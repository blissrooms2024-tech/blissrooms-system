import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canUseWorkOrders, contractorSchema } from "@/lib/workOrderServer";

type Ctx = { params: Promise<{ id: string }> };

async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { id } = await params;
  const parsed = contractorSchema.partial().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  const c = await prisma.contractor.findUnique({ where: { id } });
  if (!c) return NextResponse.json({ success: false, message: "找不到这个师傅" }, { status: 404 });
  await prisma.contractor.update({
    where: { id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.idNumber !== undefined ? { idNumber: d.idNumber || null } : {}),
      ...(d.carPlate !== undefined ? { carPlate: d.carPlate?.toUpperCase() || null } : {}),
      ...(d.phone !== undefined ? { phone: d.phone || null } : {}),
      ...(d.trade !== undefined ? { trade: d.trade || null } : {}),
      ...(d.notes !== undefined ? { notes: d.notes || null } : {}),
      ...(d.active !== undefined ? { active: d.active } : {}),
    },
  });
  return NextResponse.json({ success: true, message: `✅ 师傅 ${d.name ?? c.name} 已更新` });
}

/** A contractor already on a work order is kept (停用 instead), so the order still shows who did it. */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { id } = await params;
  const c = await prisma.contractor.findUnique({ where: { id }, include: { _count: { select: { workOrders: true } } } });
  if (!c) return NextResponse.json({ success: false, message: "找不到这个师傅" }, { status: 404 });
  if (c._count.workOrders > 0) return NextResponse.json({ success: false, message: `${c.name} 做过 ${c._count.workOrders} 张工单，不能删，改成停用` }, { status: 409 });
  await prisma.contractor.delete({ where: { id } });
  return NextResponse.json({ success: true, message: `✅ 师傅 ${c.name} 已删除` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
