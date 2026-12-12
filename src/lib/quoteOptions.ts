import { prisma } from "@/lib/prisma";
import { AGENT_USERS_WHERE } from "@/lib/agents";
import { AGENT_VISIBLE_ROOM } from "@/lib/unitStatus";
import { expiringRoomDates } from "@/lib/renewalFollowUpServer";

/** Rooms, vacant carparks and agents for the quick-quote form — Boss/Admin home page, and an
 * Agent's 空房 page (forAgent): then only the rooms that page shows them (空房 + 快到期, never a
 * test or 装修中 unit — docs/RULES.md 第 7、9、18 条) and no list of other agents. */
export async function getQuoteOptions(opts: { forAgent?: boolean } = {}) {
  const activeProperty = { OR: [{ propertyId: null }, { property: { OR: [{ status: null }, { status: { not: "Inactive" } }] } }] };
  const agentRooms = opts.forAgent
    ? [{ OR: [{ status: "VACANT" as const }, { id: { in: [...(await expiringRoomDates()).keys()] } }] }, AGENT_VISIBLE_ROOM]
    : [];
  const [rooms, carparks, agents] = await Promise.all([
    prisma.room.findMany({
      where: { isCarpark: false, status: { not: "STORE" }, AND: [activeProperty, ...agentRooms] },
      select: {
        roomCode: true,
        propertyId: true,
        propertyName: true,
        roomRental: true,
        carparkRental: true,
        status: true,
        roomType: true,
        property: { select: { building: { select: { depositPlan: true } } } },
      },
      orderBy: { roomCode: "asc" },
    }),
    prisma.room.findMany({
      where: { isCarpark: true, status: "VACANT", AND: [activeProperty, ...(opts.forAgent ? [AGENT_VISIBLE_ROOM] : [])] },
      select: { roomCode: true, propertyId: true, roomRental: true, carparkRental: true, carparkLotNumber: true },
      orderBy: { roomCode: "asc" },
    }),
    opts.forAgent
      ? Promise.resolve([] as { name: string; phone: string | null }[])
      : prisma.user.findMany({
          where: { ...AGENT_USERS_WHERE, status: "ACTIVE" },
          select: { name: true, phone: true },
          orderBy: { name: "asc" },
        }),
  ]);
  return {
    rooms: rooms.map((r) => ({
      roomCode: r.roomCode,
      propertyId: r.propertyId,
      propertyName: r.propertyName,
      roomType: r.roomType,
      rent: Number(r.roomRental),
      carparkRent: Number(r.carparkRental),
      status: r.status,
      /** The building's 押金规则 — the quote's deposits follow it. */
      depositPlan: r.property?.building?.depositPlan ?? null,
    })),
    carparks: carparks.map((c) => ({
      roomCode: c.roomCode,
      propertyId: c.propertyId,
      // A standalone carpark's own price is its rental; fall back to the carpark field.
      rent: Number(c.roomRental) > 0 ? Number(c.roomRental) : Number(c.carparkRental),
      lot: c.carparkLotNumber,
    })),
    agents: agents.map((a) => ({ name: a.name, phone: a.phone })),
  };
}

export type QuoteOptions = Awaited<ReturnType<typeof getQuoteOptions>>;
