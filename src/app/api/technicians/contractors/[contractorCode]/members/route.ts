import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import { canManageTechnicians, MEMBER_KIND_LABELS } from "@/lib/technicians";
import { memberSchema, personData } from "@/lib/technicianInput";

/** 在 Contractor 下面加分包商 / 工人 (docs/RULES.md 第 25 条). */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ contractorCode: string }> }) {
  const user = await getCurrentUser();
  if (!canManageTechnicians(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改维修工名单" }, { status: 403 });
  const { contractorCode } = await params;
  const contractor = await prisma.repairContractor.findUnique({ where: { contractorCode } });
  if (!contractor) return NextResponse.json({ success: false, message: "找不到这个 Contractor" }, { status: 404 });

  const parsed = memberSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请填名字" }, { status: 400 });
  const d = parsed.data;
  const kind = d.kind ?? "WORKER";

  const memberCode = await newId("CTW");
  await prisma.repairContractorMember.create({
    data: { memberCode, contractorId: contractor.id, kind, name: d.name, active: d.active ?? true, ...personData(d) },
  });
  return NextResponse.json({ success: true, message: `✅ 已加${MEMBER_KIND_LABELS[kind].zh}：${d.name}（${contractor.name}）` });
}

export const POST = withActivity(handlePOST);
