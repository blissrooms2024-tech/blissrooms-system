import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { roomRef, unitRef } from "@/lib/roomRef";

/**
 * GET /api/rooms/refs — the codes the team uses, for every room / unit / building that has
 * one, so every screen shows them the same way:
 *  - refs:      room code → Room code ("PXC-05" → "PXC250305")
 *  - units:     unit code → unit code (building code + unit number, e.g. "PXC2503")
 *  - buildings: building name → 楼盘代号 ("Pixel City Sentral" → "PXC")
 * Staff only (Boss, Admin, Agent, worker — a worker sees them on their jobs — 采购员, 装修部).
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !["BOSS", "ADMIN", "AGENT", "WORKER", "PURCHASER", "RENOVATION"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  const units = await prisma.property.findMany({
    where: { building: { code: { not: null } } },
    select: {
      propertyCode: true,
      name: true,
      building: { select: { name: true, code: true } },
      info: { select: { unitNo: true } },
      rooms: { select: { roomCode: true, isCarpark: true } },
    },
  });
  const refs: Record<string, string> = {};
  const unitRefs: Record<string, string> = {};
  const buildings: Record<string, string> = {};
  for (const u of units) {
    const base = { buildingCode: u.building?.code, unitNo: u.info?.unitNo, unitName: u.name };
    if (u.building?.code) buildings[u.building.name] = u.building.code;
    const unit = unitRef(base);
    if (unit) unitRefs[u.propertyCode] = unit;
    for (const r of u.rooms) {
      const ref = roomRef({ ...base, roomCode: r.roomCode, propertyCode: u.propertyCode, isCarpark: r.isCarpark });
      if (ref) refs[r.roomCode] = ref;
    }
  }
  return NextResponse.json({ success: true, refs, units: unitRefs, buildings });
}
