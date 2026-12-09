import { prisma } from "@/lib/prisma";
import { RULES } from "@/lib/config";
import { myDay, todayMY } from "@/lib/tenure";
import { agentSeesExpiring, renewalState, staffSeesExpiring } from "@/lib/renewalFollowUp";
import { latestFollowUps, renewalOpenedFor } from "@/lib/renewalFollowUpServer";

const DAY = 24 * 3600 * 1000;

/**
 * The rooms (and carparks) the 楼盘 page marks 快到期 (docs/RULES.md 第 7 条). Boss / Admin: every
 * live contract ending within RULES.EXPIRING_SOON_DAYS whose renewal contract isn't open yet
 * (staffSeesExpiring, as the dashboard). Agent: what their 空房 list shows them (agentSeesExpiring,
 * 第 18 条) — not while the tenant is renewing, and earlier once they've said they won't.
 */
export async function expiringRoomCodes(role: string): Promise<Set<string>> {
  const today = todayMY();
  const start = Date.parse(`${today}T00:00:00+08:00`);
  const soon = new Date(start + (RULES.EXPIRING_SOON_DAYS + 1) * DAY);
  const agent = role === "AGENT";
  const live = await prisma.contract.findMany({
    where: {
      status: { in: agent ? ["ACTIVE"] : ["ACTIVE", "EXPIRING"] },
      expiredDate: { gte: new Date(start - DAY) },
      OR: [{ expiredDate: { lt: soon } }, ...(agent ? [{ renewalFollowUps: { some: {} } }, { moveOutNoticeDate: { not: null } }] : [])],
    },
    select: {
      id: true,
      contractCode: true,
      expiredDate: true,
      renewalRequestedAt: true,
      moveOutNoticeDate: true,
      room: { select: { roomCode: true } },
      carparkRoom: { select: { roomCode: true } },
    },
  });
  const opened = await renewalOpenedFor(live);
  const latest = agent ? await latestFollowUps(live.map((c) => c.id)) : null;
  const out = new Set<string>();
  for (const c of live) {
    const day = myDay(c.expiredDate);
    if (!day) continue;
    const seen = agent
      ? agentSeesExpiring(day, renewalState({ ...c, renewalOpened: opened.has(c.id) }, latest?.get(c.id) ?? null), today)
      : staffSeesExpiring(day, opened.has(c.id), today);
    if (!seen) continue;
    for (const code of [c.room?.roomCode, c.carparkRoom?.roomCode]) if (code) out.add(code);
  }
  return out;
}
