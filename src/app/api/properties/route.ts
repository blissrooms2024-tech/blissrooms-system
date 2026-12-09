import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { cleanName } from "@/lib/propertyNotes";
import { normUnitNo } from "@/lib/buildingNames";
import { cleanBuildingCode, unitRef } from "@/lib/roomRef";
import { buildingCodeError } from "@/lib/codeCheck";
import { clashesAfter } from "@/lib/codeCheckServer";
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
  /** System unit code (rooms become {code}-01…). Empty = the unit's code, e.g. PXC-2503 — so a
   *  new unit's rooms (PXC-2503-01) are already their Room codes. */
  propertyCode: z.string().trim().toUpperCase().optional().default(""),
  /** Empty = "单位号码, 楼盘", e.g. "25-03, Pixel City Sentral". */
  name: z.string().trim().optional().default(""),
  /** The 楼盘 it is in (must have its code)… */
  buildingId: z.string().trim().optional().default(""),
  /** …or a new 楼盘, with its code. */
  newBuildingName: z.string().trim().max(80).optional().default(""),
  newBuildingCode: z.string().trim().max(20).optional().default(""),
  /** 单位号码 — required: it is part of every Room code of the unit. */
  unitNo: z.string().trim().max(40).optional().default(""),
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
    return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  }
  const d = parsed.data;

  // Every unit has its 楼盘 (with a code) and 单位号码, so every room gets its Room code from day
  // one (docs/RULES.md §10).
  const unitNo = d.unitNo ? normUnitNo(d.unitNo) : "";
  if (!unitNo) return NextResponse.json({ success: false, message: "单位号码一定要填（例 25-03、A-09-07）" }, { status: 400 });
  let building: { id: string | null; name: string; code: string };
  if (d.buildingId) {
    const b = await prisma.building.findUnique({ where: { id: d.buildingId }, select: { id: true, name: true, code: true } });
    if (!b) return NextResponse.json({ success: false, message: "找不到这个楼盘，请重新选" }, { status: 404 });
    if (!b.code) {
      return NextResponse.json({ success: false, message: `${b.name} 还没有楼盘代号，请先到「楼盘 → 代号检查」设好` }, { status: 400 });
    }
    building = { id: b.id, name: b.name, code: b.code };
  } else {
    const name = cleanName(d.newBuildingName);
    if (!name) return NextResponse.json({ success: false, message: "请选楼盘，或填新楼盘的名字和代号" }, { status: 400 });
    const code = cleanBuildingCode(d.newBuildingCode);
    const bad = buildingCodeError(code);
    if (bad) return NextResponse.json({ success: false, message: bad }, { status: 400 });
    const sameName = await prisma.building.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { name: true } });
    if (sameName) return NextResponse.json({ success: false, message: `已经有「${sameName.name}」这个楼盘，请直接选它` }, { status: 409 });
    const sameCode = await prisma.building.findFirst({ where: { code }, select: { name: true } });
    if (sameCode) return NextResponse.json({ success: false, message: `代号「${code}」已经给「${sameCode.name}」用了` }, { status: 409 });
    building = { id: null, name, code };
  }
  const propertyCode = (d.propertyCode || unitRef({ buildingCode: building.code, unitNo }) || "").toUpperCase();
  const unitName = d.name || `${unitNo}, ${building.name}`;

  const existing = await prisma.property.findUnique({ where: { propertyCode } });
  if (existing) {
    return NextResponse.json({ success: false, message: `单位编号「${propertyCode}」已经有了` }, { status: 409 });
  }
  const roomCodes = [
    ...Array.from({ length: d.roomCount }, (_, i) => ({ roomCode: `${propertyCode}-${String(i + 1).padStart(2, "0")}`, isCarpark: false })),
    ...Array.from({ length: d.carparkCount }, (_, i) => ({ roomCode: `${propertyCode}-CP${String(i + 1).padStart(2, "0")}`, isCarpark: true })),
  ];
  const clashes = await clashesAfter((units) => [
    ...units,
    {
      id: "new",
      propertyCode,
      name: unitName,
      status: null,
      building: { id: building.id ?? "new", name: building.name, code: building.code },
      unitNo,
      rooms: roomCodes,
    },
  ]);
  if (clashes.length) return NextResponse.json({ success: false, message: `不能这样建：${clashes.join("；")}` }, { status: 409 });
  const buildingId = building.id ?? (await prisma.building.create({ data: { name: building.name, code: building.code }, select: { id: true } })).id;

  const property = await prisma.property.create({
    data: {
      propertyCode,
      name: unitName,
      address: d.address || null,
      region: d.region || null,
      landlord: d.landlord || null,
      // A unit is either managed-for-a-landlord-% or leased-from-owner-for-fixed-rent,
      // never both — owner rental (if given) wins.
      managementFeeRate: d.ownerRentalAmount ? null : d.managementFeeRate ?? null,
      ownerRentalAmount: d.ownerRentalAmount ?? null,
      ownerDeposit: d.ownerRentalAmount ? d.ownerDeposit ?? null : null,
      notes: d.notes || null,
      buildingId,
    },
  });
  await prisma.propertyInfo.create({ data: { propertyId: property.id, unitNo } });

  // Auto-fill rooms ({code}-01..N) and standalone carpark slots ({code}-CP01..M) — Admin
  // fills in rent/type details per room afterward via the room edit modal.
  for (let i = 1; i <= d.roomCount; i++) {
    await prisma.room.create({
      data: {
        roomCode: `${propertyCode}-${String(i).padStart(2, "0")}`,
        propertyId: property.id,
        propertyName: unitName,
        roomRental: 0,
        status: "VACANT",
      },
    });
  }
  for (let i = 1; i <= d.carparkCount; i++) {
    await prisma.room.create({
      data: {
        roomCode: `${propertyCode}-CP${String(i).padStart(2, "0")}`,
        propertyId: property.id,
        propertyName: unitName,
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
  return NextResponse.json({ success: true, message: `✅ 单位已建: ${unitName}（单位代号 ${unitRef({ buildingCode: building.code, unitNo })}）${extra}` });
}

export const POST = withActivity(handlePOST);
