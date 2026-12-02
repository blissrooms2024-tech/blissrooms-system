import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { isBossUser } from "@/lib/roles";
import { CONTRACT_UTIL_FLAG } from "@/lib/utilityDefaults";
import { KIND_LABELS } from "@/lib/utilitySplit";

const bodySchema = z.object({ kind: z.enum(["ELECTRIC", "LAUNDRY", "AC"]), pays: z.boolean() });

/** POST /api/contracts/CT-0001/utilities — 抄表开单页按「改成要付」：合同上勾这个水电项目，
 * 下一次开单起租客要付 (docs/RULES.md 第 19 条). Admin / Boss only. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ADMIN" && !isBossUser(user))) {
    return NextResponse.json({ success: false, message: "只有 Admin 可以改合同的水电项目" }, { status: 403 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料不完整" }, { status: 400 });
  const { kind, pays } = parsed.data;
  const { contractId } = await params;
  const c = await prisma.contract.findUnique({ where: { contractCode: contractId }, select: { id: true, contractCode: true, tenantName: true, status: true } });
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (!["ACTIVE", "EXPIRING", "PENDING_SIGN", "PENDING_APPROVE", "DRAFT"].includes(c.status)) {
    return NextResponse.json({ success: false, message: "这张合同已经结束，不能改" }, { status: 400 });
  }
  await prisma.contract.update({ where: { id: c.id }, data: { [CONTRACT_UTIL_FLAG[kind]]: pays } });
  const what = KIND_LABELS[kind].zh;
  return NextResponse.json({ success: true, message: `${c.contractCode} ${c.tenantName}：${pays ? `${what}改成要付` : `${what}改成公司承担`}` });
}

export const POST = withActivity(handlePOST);
