import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { notifyStaleDraft } from "@/lib/mail";
import { staleDraftAction } from "@/lib/draftRules";

/** Vercel Cron hits this daily. DRAFT contracts whose autoDeleteAt has passed (3 days after
 * creation, RULES.DRAFT_AUTO_DELETE_DAYS) — docs/RULES.md 第 12 条, decided in lib/draftRules:
 * - nothing recorded on it → deleted, and only then is its room (and carpark) put back to vacant;
 * - money or bills on it (the booking) → kept with its room still held, and its Agent and every
 *   Admin get one email to send it for approval or cancel it.
 * Also clears undo journals older than 90 days (活动记录「恢复」only goes back that far). */
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ success: false, message: "unauthorized" }, { status: 401 });
  }

  const expired = await prisma.contract.findMany({
    where: { status: "DRAFT", autoDeleteAt: { lt: new Date() } },
    include: {
      room: { select: { id: true, roomCode: true, status: true, currentContractId: true } },
      carparkRoom: { select: { id: true, status: true, currentContractId: true } },
      payments: { select: { amountPaid: true, status: true } },
    },
  });

  let deleted = 0;
  let kept = 0;
  let reminded = 0;
  for (const c of expired) {
    if (staleDraftAction({ paymentCount: c.payments.length }) === "DELETE") {
      try {
        await prisma.contract.delete({ where: { id: c.id } });
      } catch (e) {
        // Something else is linked to it after all — keep it (and its room) like a draft with money.
        console.error("[auto-delete-drafts] delete failed, keeping", c.contractCode, e);
        kept++;
        reminded += await remindOnce(c);
        continue;
      }
      deleted++;
      for (const r of [c.room, c.carparkRoom]) {
        if (r && r.currentContractId === c.contractCode && r.status !== "OCCUPIED") {
          await prisma.room.update({ where: { id: r.id }, data: { status: "VACANT", currentContractId: null } });
        }
      }
      continue;
    }
    kept++;
    reminded += await remindOnce(c);
  }

  const { count: oldJournals } = await prisma.undoJournal.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 90 * 24 * 3600 * 1000) } },
  });

  return NextResponse.json({ success: true, deleted, kept, reminded, oldJournals });
}

/** One email per draft, ever: to its Agent and every Admin. Returns 1 when it went out now. */
async function remindOnce(c: {
  contractCode: string;
  tenantName: string;
  agentId: string;
  agentName: string;
  createdAt: Date;
  room: { roomCode: string; currentContractId: string | null };
  payments: { amountPaid: unknown; status: string }[];
}): Promise<number> {
  const already = await prisma.log.findFirst({ where: { type: "DraftStale", relatedId: c.contractCode }, select: { id: true } });
  if (already) return 0;
  const [agent, admins] = await Promise.all([
    prisma.user.findUnique({ where: { id: c.agentId }, select: { name: true, email: true, status: true } }),
    prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } }),
  ]);
  const to = [...(agent && agent.status === "ACTIVE" ? [agent] : []), ...admins];
  if (!to.length) return 0;
  const received = c.payments.filter((p) => p.status === "Paid").reduce((s, p) => s + (Number(p.amountPaid) || 0), 0);
  await notifyStaleDraft(
    {
      contractCode: c.contractCode,
      roomCode: c.room.roomCode,
      tenantName: c.tenantName,
      agentName: c.agentName,
      createdAt: c.createdAt,
      received: Math.round(received * 100) / 100,
      roomHeld: c.room.currentContractId === c.contractCode,
    },
    to
  );
  return 1;
}
