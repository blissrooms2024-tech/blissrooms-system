import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canUseWorkOrders, contractorSchema } from "@/lib/workOrderServer";

/** GET /api/contractors — 师傅资料库. IC / passport is for the permit, Boss / Admin only (this
 * whole feature is). */
export async function GET() {
  const user = await getCurrentUser();
  if (!canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const rows = await prisma.contractor.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }], include: { _count: { select: { workOrders: true } } } });
  return NextResponse.json({
    success: true,
    contractors: rows.map(({ _count, ...c }) => ({ ...c, orderCount: _count.workOrders })),
  });
}

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const parsed = contractorSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "名字一定要填" }, { status: 400 });
  const d = parsed.data;
  const c = await prisma.contractor.create({
    data: { name: d.name, idNumber: d.idNumber || null, carPlate: d.carPlate?.toUpperCase() || null, phone: d.phone || null, trade: d.trade || null, notes: d.notes || null },
  });
  return NextResponse.json({ success: true, id: c.id, message: `✅ 师傅 ${c.name} 已加入` });
}

export const POST = withActivity(handlePOST);
