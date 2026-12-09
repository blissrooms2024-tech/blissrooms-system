import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { myDay } from "@/lib/tenure";
import { describeChanges, parseChanges } from "@/lib/amendments";
import { roomRefsFor } from "@/lib/roomRefServer";

/** GET /api/amendments/mine — the logged-in tenant's 合同修改 (not the withdrawn ones): the ones
 * waiting for them first, then the signed ones. Whether they have a saved signature decides if
 * 「同意并签名」 is one tap or asks them to sign first. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const rows = await prisma.contractAmendment.findMany({
    where: { contract: { tenantId: user.sub }, status: { not: "CANCELLED" } },
    orderBy: { createdAt: "desc" },
    include: { contract: { select: { contractCode: true, roomRental: true, carparkRental: true, expiredDate: true, tenantSignature: true, room: { select: { roomCode: true } } } } },
  });
  const open = (s: string) => s === "SENT" || s === "QUESTION";
  // Shown by Room code (PXC-2503-05) — docs/RULES.md 第 10 条.
  const roomRefs = await roomRefsFor(rows.map((a) => a.contract.room.roomCode));
  return NextResponse.json({
    success: true,
    amendments: rows
      .sort((x, y) => Number(open(y.status)) - Number(open(x.status)))
      .map((a) => {
        const ch = parseChanges(a.changes);
        const c = a.contract;
        const was = ch.was ?? { room: Number(c.roomRental), carpark: Number(c.carparkRental), expiry: myDay(c.expiredDate) };
        return {
          amendmentCode: a.amendmentCode,
          contractCode: c.contractCode,
          roomCode: roomRefs.get(c.room.roomCode) ?? c.room.roomCode,
          title: a.title,
          details: a.details,
          status: a.status,
          linesZh: describeChanges(ch, was, "zh"),
          linesEn: describeChanges(ch, was, "en"),
          createdAt: a.createdAt,
          signedAt: a.signedAt,
          question: a.question,
          signature: a.status === "SIGNED" ? a.tenantSignature : null,
          savedSignature: c.tenantSignature,
        };
      }),
  });
}
