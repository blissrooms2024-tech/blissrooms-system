import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { RULES } from "@/lib/config";
import { withActivity } from "@/lib/activity";
import { isCheckedUnit, roomRefOf } from "@/lib/codeCheck";
import { clashesAfter, loadCodeUnit } from "@/lib/codeCheckServer";
import { AGENT_VISIBLE_ROOM } from "@/lib/unitStatus";
import { myDay, todayMY } from "@/lib/tenure";
import { agentSeesExpiring, renewalState } from "@/lib/renewalFollowUp";
import { latestFollowUps, renewalOpenedFor } from "@/lib/renewalFollowUpServer";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });

  // Agents need a heads-up before a room actually frees up, so they can start re-marketing
  // it ahead of time — not just once it's already VACANT. 快到期 = 60 天内 (RULES.EXPIRING_SOON_DAYS),
  // but not when the tenant is renewing, and earlier once the tenant (or the company) has said
  // they won't renew (docs/RULES.md 第 18 条, agentSeesExpiring).
  const expiringDateByRoomId = new Map<string, Date>();
  if (user.role === "AGENT") {
    const today = todayMY();
    const soon = new Date(Date.parse(`${today}T00:00:00+08:00`) + (RULES.EXPIRING_SOON_DAYS + 1) * 24 * 3600 * 1000);
    const live = await prisma.contract.findMany({
      where: {
        status: "ACTIVE",
        expiredDate: { gte: new Date(Date.parse(`${today}T00:00:00+08:00`) - 24 * 3600 * 1000) },
        OR: [{ expiredDate: { lt: soon } }, { renewalFollowUps: { some: {} } }, { moveOutNoticeDate: { not: null } }],
      },
      select: { id: true, contractCode: true, roomId: true, expiredDate: true, renewalRequestedAt: true, moveOutNoticeDate: true },
    });
    const [latest, opened] = await Promise.all([latestFollowUps(live.map((c) => c.id)), renewalOpenedFor(live)]);
    for (const c of live) {
      const day = myDay(c.expiredDate);
      if (!c.expiredDate || !day) continue;
      const state = renewalState({ ...c, renewalOpened: opened.has(c.id) }, latest.get(c.id) ?? null);
      if (agentSeesExpiring(day, state, today)) expiringDateByRoomId.set(c.roomId, c.expiredDate);
    }
  }

  const rooms = await prisma.room.findMany({
    where:
      user.role === "AGENT"
        ? { AND: [{ OR: [{ status: "VACANT" }, { id: { in: [...expiringDateByRoomId.keys()] } }] }, AGENT_VISIBLE_ROOM] }
        : undefined,
    orderBy: { roomCode: "asc" },
    include: { property: { select: { propertyCode: true } } },
  });

  return NextResponse.json({
    success: true,
    rooms: rooms.map((r) => ({
      roomCode: r.roomCode,
      propertyCode: r.property?.propertyCode ?? null,
      propertyName: r.propertyName,
      roomType: r.roomType,
      roomRental: Number(r.roomRental),
      carparkRental: Number(r.carparkRental),
      securityDeposit: Number(r.securityDeposit),
      carparkLotNumber: r.carparkLotNumber,
      hasAircon: r.hasAircon,
      isCarpark: r.isCarpark,
      status: r.status,
      currentTenantId: r.currentTenantId,
      currentContractId: r.currentContractId,
      notes: r.notes,
      photoLink: r.photoLink,
      expiringSoonDate: expiringDateByRoomId.get(r.id) ?? null,
    })),
  });
}

const addSchema = z.object({
  roomCode: z.string().trim().min(1),
  propertyCode: z.string().trim().min(1),
  roomType: z.string().trim().default(""),
  roomRental: z.coerce.number().min(0).default(0),
  carparkRental: z.coerce.number().min(0).default(0),
  securityDeposit: z.coerce.number().min(0).default(0),
  carparkLotNumber: z.string().trim().optional().default(""),
  hasAircon: z.boolean().default(false),
  isCarpark: z.boolean().default(false),
});

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以加房" }, { status: 403 });
  }
  const parsed = addSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "系统编号和楼盘一定要填" }, { status: 400 });
  }
  const d = parsed.data;

  const property = await prisma.property.findUnique({ where: { propertyCode: d.propertyCode } });
  if (!property) {
    return NextResponse.json({ success: false, message: "找不到这个楼盘，请先建楼盘" }, { status: 404 });
  }

  const existing = await prisma.room.findUnique({ where: { roomCode: d.roomCode } });
  if (existing) {
    return NextResponse.json({ success: false, message: "这个系统编号已经有房间用了" }, { status: 409 });
  }

  // Every room has a Room code (docs/RULES.md §10): the unit needs its 楼盘代号 and 单位号码
  // first, and the new room must not come out with another room's Room code.
  const unit = await loadCodeUnit(property.id);
  if (unit && isCheckedUnit(unit)) {
    if (!roomRefOf(unit, { roomCode: d.roomCode, isCarpark: d.isCarpark })) {
      return NextResponse.json(
        { success: false, message: "这个单位还没有 Room code（楼盘代号或单位号码还没设），请先到「楼盘 → 代号检查」设好再加房。" },
        { status: 400 }
      );
    }
    const clashes = await clashesAfter((units) =>
      units.map((u) => (u.id === property.id ? { ...u, rooms: [...u.rooms, { roomCode: d.roomCode, isCarpark: d.isCarpark }] } : u))
    );
    if (clashes.length) return NextResponse.json({ success: false, message: `不能这样加：${clashes.join("；")}` }, { status: 409 });
  }

  await prisma.room.create({
    data: {
      roomCode: d.roomCode,
      propertyId: property.id,
      propertyName: property.name,
      roomType: d.roomType,
      roomRental: d.roomRental,
      carparkRental: d.carparkRental,
      securityDeposit: d.securityDeposit,
      carparkLotNumber: d.carparkLotNumber || null,
      hasAircon: d.hasAircon,
      isCarpark: d.isCarpark,
      status: "VACANT",
    },
  });

  const shown = unit ? roomRefOf(unit, { roomCode: d.roomCode, isCarpark: d.isCarpark }) : null;
  return NextResponse.json({ success: true, message: `✅ 房间已加: ${shown ?? d.roomCode}` });
}

export const POST = withActivity(handlePOST);
