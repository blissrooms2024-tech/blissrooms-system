import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import { canManageTechnicians } from "@/lib/technicians";
import { contractorSchema, personData } from "@/lib/technicianInput";

/** 加外包 Contractor (docs/RULES.md 第 25 条). */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const parsed = contractorSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请填 Contractor 名字" }, { status: 400 });
  const d = parsed.data;

  const same = await prisma.repairContractor.findFirst({ where: { name: { equals: d.name, mode: "insensitive" } }, select: { contractorCode: true } });
  if (same) return NextResponse.json({ success: false, message: `名单里已经有「${d.name}」（${same.contractorCode}）` }, { status: 409 });

  const contractorCode = await newId("CTR");
  await prisma.repairContractor.create({
    data: { contractorCode, name: d.name, contactName: d.contactName || null, active: d.active ?? true, ...personData(d) },
  });
  return NextResponse.json({ success: true, message: `✅ 已加外包：${d.name}（${contractorCode}）`, contractorCode });
}

export const POST = withActivity(handlePOST);
