import { prisma } from "@/lib/prisma";
import { RULES } from "@/lib/config";
import { myDay, todayMY } from "@/lib/tenure";
import { staffSeesExpiring } from "@/lib/renewalFollowUp";
import { expiringRoomDates, renewalOpenedFor } from "@/lib/renewalFollowUpServer";

const DAY = 24 * 3600 * 1000;

/**
 * The rooms (and carparks) the 楼盘 page marks 快到期 (docs/RULES.md 第 7 条). Boss / Admin: every
 * live contract ending within RULES.EXPIRING_SOON_DAYS whose renewal contract isn't open yet
 * (staffSeesExpiring, as the dashboard). Agent: the same rooms as their 空房 page and the 空房
 * Update (expiringRoomDates, 第 18 条) — not while the tenant is renewing, and earlier once they've
 * said they won't.
 */
export async function expiringRoomCodes(role: string): Promise<Set<string>> {
  const today = todayMY();
  if (role === "AGENT") {
    const ids = [...(await expiringRoomDates(today)).keys()];
    if (!ids.length) return new Set();
    const rooms = await prisma.room.findMany({ where: { id: { in: ids } }, select: { roomCode: true } });
    return new Set(rooms.map((r) => r.roomCode));
  }
  const start = Date.parse(`${today}T00:00:00+08:00`);
  const live = await prisma.contract.findMany({
    where: {
      status: { in: ["ACTIVE", "EXPIRING"] },
      expiredDate: { gte: new Date(start - DAY), lt: new Date(start + (RULES.EXPIRING_SOON_DAYS + 1) * DAY) },
    },
    select: {
      id: true,
      contractCode: true,
      expiredDate: true,
      room: { select: { roomCode: true } },
      carparkRoom: { select: { roomCode: true } },
    },
  });
  const opened = await renewalOpenedFor(live);
  const out = new Set<string>();
  for (const c of live) {
    const day = myDay(c.expiredDate);
    if (!day || !staffSeesExpiring(day, opened.has(c.id), today)) continue;
    for (const code of [c.room?.roomCode, c.carparkRoom?.roomCode]) if (code) out.add(code);
  }
  return out;
}
