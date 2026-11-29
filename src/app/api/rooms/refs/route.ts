import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { roomRef } from "@/lib/roomRef";

/**
 * GET /api/rooms/refs — { roomCode: Room code } for every room whose building has a 代号 and
 * whose unit has a number (e.g. "PXC-05" → "PXC250305"). Staff only; screens use it to show the
 * Room code next to the system's own room code.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !["BOSS", "ADMIN", "AGENT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  const rooms = await prisma.room.findMany({
    where: { property: { building: { code: { not: null } } } },
    select: {
      roomCode: true,
      isCarpark: true,
      property: { select: { propertyCode: true, name: true, building: { select: { code: true } }, info: { select: { unitNo: true } } } },
    },
  });
  const refs: Record<string, string> = {};
  for (const r of rooms) {
    if (!r.property) continue;
    const ref = roomRef({
      roomCode: r.roomCode,
      propertyCode: r.property.propertyCode,
      buildingCode: r.property.building?.code,
      unitNo: r.property.info?.unitNo,
      unitName: r.property.name,
      isCarpark: r.isCarpark,
    });
    if (ref) refs[r.roomCode] = ref;
  }
  return NextResponse.json({ success: true, refs });
}
