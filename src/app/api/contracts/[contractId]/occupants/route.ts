import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canSetOccupants, occupantsError } from "@/lib/occupants";

/** POST /api/contracts/CT-0012/occupants — how many people live in the room (docs/RULES.md
 * 第 22 条). The contract's tenant answers once; after that only Admin can change it. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const { contractId } = await params;
  const body = (await req.json().catch(() => null)) as { occupants?: unknown } | null;
  const err = occupantsError(body?.occupants);
  if (err) return NextResponse.json({ success: false, message: err }, { status: 400 });
  const occupants = Number(body!.occupants);

  const c = await prisma.contract.findUnique({
    where: { contractCode: contractId },
    select: { id: true, tenantId: true, tenantName: true, occupantsConfirmedAt: true },
  });
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (!canSetOccupants(user.role, c.tenantId === user.sub, !!c.occupantsConfirmedAt)) {
    const message = c.tenantId === user.sub ? "人数已经填过了，要改请联系我们 (Admin)" : "只有 Admin 可以改";
    return NextResponse.json({ success: false, message }, { status: 403 });
  }
  await prisma.contract.update({
    where: { id: c.id },
    data: { occupants, occupantsConfirmedAt: new Date(), occupantsConfirmedBy: user.name },
  });
  return NextResponse.json({ success: true, message: `${contractId} ${c.tenantName} 入住人数：${occupants} 人` });
}

export const POST = withActivity(handlePOST);
