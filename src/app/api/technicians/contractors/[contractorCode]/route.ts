import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canManageTechnicians } from "@/lib/technicians";
import { contractorSchema, personData } from "@/lib/technicianInput";

type Ctx = { params: Promise<{ contractorCode: string }> };

/** 改外包 Contractor 资料 / 停用 / 重新启用. */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const { contractorCode } = await params;
  const row = await prisma.repairContractor.findUnique({ where: { contractorCode } });
  if (!row) return NextResponse.json({ success: false, message: "找不到这个 Contractor" }, { status: 404 });

  const parsed = contractorSchema.partial().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  if (d.name !== undefined && d.name.toLowerCase() !== row.name.toLowerCase()) {
    const same = await prisma.repairContractor.findFirst({ where: { name: { equals: d.name, mode: "insensitive" }, NOT: { id: row.id } }, select: { contractorCode: true } });
    if (same) return NextResponse.json({ success: false, message: `名单里已经有「${d.name}」（${same.contractorCode}）` }, { status: 409 });
  }

  await prisma.repairContractor.update({
    where: { id: row.id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.contactName !== undefined ? { contactName: d.contactName || null } : {}),
      ...(d.active !== undefined ? { active: d.active } : {}),
      ...personData(d),
    },
  });
  const what = d.active === false ? "已停用" : d.active === true && !row.active ? "已重新启用" : "资料已更新";
  return NextResponse.json({ success: true, message: `✅ ${d.name ?? row.name} ${what}` });
}

/** 删除 Contractor（连下面的分包商 / 工人）。以前的报修照样留着名字。10 秒内可撤回。 */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const { contractorCode } = await params;
  const row = await prisma.repairContractor.findUnique({ where: { contractorCode } });
  if (!row) return NextResponse.json({ success: false, message: "找不到这个 Contractor" }, { status: 404 });
  await prisma.repairContractor.delete({ where: { id: row.id } });
  return NextResponse.json({ success: true, message: `✅ 已删除 ${row.name}` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
