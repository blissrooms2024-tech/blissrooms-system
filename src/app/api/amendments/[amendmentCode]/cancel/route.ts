import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { OPEN_AMENDMENT } from "@/lib/amendments";
import { notifyTenantAmendmentCancelled } from "@/lib/mail";

/** POST /api/amendments/[amendmentCode]/cancel — Admin withdraws one the tenant hasn't signed
 * (e.g. to fix it after a question: cancel, then write a new one). The tenant is told. A signed
 * amendment can't be cancelled — write a new one that changes it back. */
async function handlePOST(_req: NextRequest, { params }: { params: Promise<{ amendmentCode: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ success: false, message: "只有 Admin 可以取消" }, { status: 403 });
  const { amendmentCode } = await params;
  const a = await prisma.contractAmendment.findUnique({
    where: { amendmentCode },
    include: { contract: { include: { room: { select: { roomCode: true } }, tenant: { select: { name: true, email: true } } } } },
  });
  if (!a) return NextResponse.json({ success: false, message: "找不到这份合同修改" }, { status: 404 });
  if (!OPEN_AMENDMENT.includes(a.status))
    return NextResponse.json({ success: false, message: a.status === "SIGNED" ? "租客已经签了，不能取消 — 要改回去请再开一份合同修改" : "已经取消了" }, { status: 409 });

  await prisma.contractAmendment.update({ where: { id: a.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledByName: user.name } });
  const c = a.contract;
  if (c.tenant)
    await notifyTenantAmendmentCancelled(
      c.tenant,
      { amendmentCode: a.amendmentCode, contractCode: c.contractCode, roomCode: c.room.roomCode, tenantName: c.tenantName, title: a.title, details: a.details },
      user.name
    );
  return NextResponse.json({ success: true, message: `✅ ${a.amendmentCode} 已取消，租客那边不用再签` });
}

export const POST = withActivity(handlePOST);
