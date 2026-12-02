import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { buildingByName } from "@/lib/propertyNotes";
import { AGENT_VISIBLE_UNIT } from "@/lib/unitStatus";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || !["BOSS", "ADMIN", "AGENT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  const owner = user.role === "BOSS" || user.role === "ADMIN";

  const properties = await prisma.property.findMany({
    where: user.role === "AGENT" ? AGENT_VISIBLE_UNIT : undefined,
    orderBy: { name: "asc" },
    include: { building: { select: { name: true, _count: { select: { notes: true } } } }, _count: { select: { propertyNotes: true } } },
  });

  // Room count and carpark count are tracked separately — a property's "房间数" must not
  // include its carpark slots, since those are a different kind of rentable unit.
  const roomGroups = await prisma.room.groupBy({
    by: ["propertyId"],
    where: { isCarpark: false },
    _count: { _all: true },
  });
  const carparkGroups = await prisma.room.groupBy({
    by: ["propertyId"],
    where: { isCarpark: true },
    _count: { _all: true },
  });
  const roomCountByPropertyId = new Map(roomGroups.map((g) => [g.propertyId, g._count._all]));
  // How full each unit is, for the 楼盘 list (rooms only, not carpark slots).
  const statusGroups = await prisma.room.groupBy({ by: ["propertyId", "status"], where: { isCarpark: false }, _count: { _all: true } });
  const roomsIn = (id: string, status: string) => statusGroups.find((g) => g.propertyId === id && g.status === status)?._count._all ?? 0;
  const carparkCountByPropertyId = new Map(carparkGroups.map((g) => [g.propertyId, g._count._all]));

  return NextResponse.json({
    success: true,
    properties: properties.map((p) => ({
      propertyCode: p.propertyCode,
      name: p.name,
      address: p.address,
      region: p.region,
      // Landlord / owner rent / management fee are for Boss and Admin only (docs/RULES.md 第 13 条).
      landlord: owner ? p.landlord : null,
      managementFeeRate: owner && p.managementFeeRate ? Number(p.managementFeeRate) : null,
      ownerRentalAmount: owner && p.ownerRentalAmount ? Number(p.ownerRentalAmount) : null,
      ownerDeposit: owner && p.ownerDeposit ? Number(p.ownerDeposit) : null,
      status: p.status,
      notes: p.notes,
      building: p.building?.name ?? null,
      /** 注意事项 this unit shows: its own plus its building's. */
      noteCount: p._count.propertyNotes + (p.building?._count.notes ?? 0),
      roomCount: roomCountByPropertyId.get(p.id) ?? 0,
      occupiedCount: roomsIn(p.id, "OCCUPIED"),
      vacantCount: roomsIn(p.id, "VACANT"),
      carparkCount: carparkCountByPropertyId.get(p.id) ?? 0,
    })),
  });
}

const createSchema = z.object({
  propertyCode: z.string().trim().min(1).toUpperCase(),
  name: z.string().trim().min(1),
  address: z.string().trim().optional().default(""),
  region: z.string().trim().optional().default(""),
  landlord: z.string().trim().optional().default(""),
  managementFeeRate: z.coerce.number().min(0).max(1).optional(),
  ownerRentalAmount: z.coerce.number().min(0).optional(),
  ownerDeposit: z.coerce.number().min(0).optional(),
  notes: z.string().trim().optional().default(""),
  roomCount: z.coerce.number().int().min(0).max(200).optional().default(0),
  carparkCount: z.coerce.number().int().min(0).max(200).optional().default(0),
});

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以建楼盘" }, { status: 403 });
  }
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "楼盘代号和名字一定要填" }, { status: 400 });
  }
  const d = parsed.data;

  const existing = await prisma.property.findUnique({ where: { propertyCode: d.propertyCode } });
  if (existing) {
    return NextResponse.json({ success: false, message: "这个楼盘代号已经有人用了" }, { status: 409 });
  }

  const property = await prisma.property.create({
    data: {
      propertyCode: d.propertyCode,
      name: d.name,
      address: d.address || null,
      region: d.region || null,
      landlord: d.landlord || null,
      // A unit is either managed-for-a-landlord-% or leased-from-owner-for-fixed-rent,
      // never both — owner rental (if given) wins.
      managementFeeRate: d.ownerRentalAmount ? null : d.managementFeeRate ?? null,
      ownerRentalAmount: d.ownerRentalAmount ?? null,
      ownerDeposit: d.ownerRentalAmount ? d.ownerDeposit ?? null : null,
      notes: d.notes || null,
      // A new unit joins the condo / apartment with the same name (or starts one) — its
      // 注意事项 show up straight away; Admin can pick another building on the unit page.
      buildingId: (await buildingByName(d.name)).id,
    },
  });

  // Auto-fill rooms ({code}-01..N) and standalone carpark slots ({code}-CP01..M) — Admin
  // fills in rent/type details per room afterward via the room edit modal.
  for (let i = 1; i <= d.roomCount; i++) {
    await prisma.room.create({
      data: {
        roomCode: `${d.propertyCode}-${String(i).padStart(2, "0")}`,
        propertyId: property.id,
        propertyName: d.name,
        roomRental: 0,
        status: "VACANT",
      },
    });
  }
  for (let i = 1; i <= d.carparkCount; i++) {
    await prisma.room.create({
      data: {
        roomCode: `${d.propertyCode}-CP${String(i).padStart(2, "0")}`,
        propertyId: property.id,
        propertyName: d.name,
        roomType: "Carpark",
        roomRental: 0,
        isCarpark: true,
        status: "VACANT",
      },
    });
  }

  const extra =
    d.roomCount || d.carparkCount
      ? ` (自动加了 ${d.roomCount} 间房${d.carparkCount ? ` + ${d.carparkCount} 个车位` : ""})`
      : "";
  return NextResponse.json({ success: true, message: `✅ 楼盘已建: ${d.propertyCode} (${d.name})${extra}` });
}

export const POST = withActivity(handlePOST);
