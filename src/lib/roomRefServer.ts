/**
 * Room codes on the server — for what is printed or emailed (收据、发票、警告信、合约、email), so
 * they name a room the same way every page does: PXC-2503-05, or the system code while a room
 * has none yet. docs/RULES.md 第 10 条.
 */
import { prisma } from "@/lib/prisma";
import { roomRef, unitRef } from "@/lib/roomRef";

const placeSelect = { propertyCode: true, name: true, building: { select: { code: true } }, info: { select: { unitNo: true } } } as const;

/** System room codes → Room codes, one query for the lot. A room with no Room code (or one not
 *  found) maps to its own system code, so callers can always use the result. */
export async function roomRefsFor(roomCodes: (string | null | undefined)[]): Promise<Map<string, string>> {
  const codes = [...new Set(roomCodes.filter((c): c is string => !!c))];
  const out = new Map<string, string>();
  if (!codes.length) return out;
  const rooms = await prisma.room.findMany({
    where: { roomCode: { in: codes } },
    select: { roomCode: true, isCarpark: true, property: { select: placeSelect } },
  });
  for (const r of rooms) {
    const p = r.property;
    const ref = p
      ? roomRef({ roomCode: r.roomCode, propertyCode: p.propertyCode, buildingCode: p.building?.code, unitNo: p.info?.unitNo, unitName: p.name, isCarpark: r.isCarpark })
      : null;
    out.set(r.roomCode, ref ?? r.roomCode);
  }
  for (const c of codes) if (!out.has(c)) out.set(c, c);
  return out;
}

/** One room's Room code (its system code while it has none; "" for none). */
export async function roomRefLabel(roomCode: string | null | undefined): Promise<string> {
  if (!roomCode) return "";
  return (await roomRefsFor([roomCode])).get(roomCode) ?? roomCode;
}

/** System unit codes → unit codes (PXC-2503), the system code while a unit has none. */
export async function unitRefsFor(propertyCodes: (string | null | undefined)[]): Promise<Map<string, string>> {
  const codes = [...new Set(propertyCodes.filter((c): c is string => !!c))];
  const out = new Map<string, string>();
  if (!codes.length) return out;
  const units = await prisma.property.findMany({ where: { propertyCode: { in: codes } }, select: placeSelect });
  for (const u of units) out.set(u.propertyCode, unitRef({ buildingCode: u.building?.code, unitNo: u.info?.unitNo, unitName: u.name }) ?? u.propertyCode);
  for (const c of codes) if (!out.has(c)) out.set(c, c);
  return out;
}
