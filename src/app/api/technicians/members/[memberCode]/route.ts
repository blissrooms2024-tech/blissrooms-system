import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canManageTechnicians } from "@/lib/technicians";
import { memberSchema, personData } from "@/lib/technicianInput";

type Ctx = { params: Promise<{ memberCode: string }> };

/** 改分包商 / 工人资料、停用、重新启用. */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const { memberCode } = await params;
  const row = await prisma.repairContractorMember.findUnique({ where: { memberCode } });
  if (!row) return NextResponse.json({ success: false, message: "找不到这个人" }, { status: 404 });

  const parsed = memberSchema.partial().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  await prisma.repairContractorMember.update({
    where: { id: row.id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.kind !== undefined ? { kind: d.kind } : {}),
      ...(d.active !== undefined ? { active: d.active } : {}),
      ...personData(d),
    },
  });
  const what = d.active === false ? "已停用" : d.active === true && !row.active ? "已重新启用" : "资料已更新";
  return NextResponse.json({ success: true, message: `✅ ${d.name ?? row.name} ${what}` });
}

async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const { memberCode } = await params;
  const row = await prisma.repairContractorMember.findUnique({ where: { memberCode } });
  if (!row) return NextResponse.json({ success: false, message: "找不到这个人" }, { status: 404 });
  await prisma.repairContractorMember.delete({ where: { id: row.id } });
  return NextResponse.json({ success: true, message: `✅ 已删除 ${row.name}` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
