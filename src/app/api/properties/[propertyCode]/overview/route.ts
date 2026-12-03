import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { signStepOf } from "@/lib/signStep";
import { RULES } from "@/lib/config";
import { sumOpen } from "@/lib/openBills";
import { isOverdueOpen, loadOpenBills } from "@/lib/openBillsServer";

/** GET /api/properties/[propertyCode]/overview — one unit at a glance, for the top of its page:
 * who it is, how full it is, what's waiting (signatures, leases ending, bills, repairs).
 * Boss / Admin / Agent. An Agent only gets their own contracts (same as everywhere else they
 * look) and no money. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ propertyCode: string }> }) {
  const user = await getCurrentUser();
  if (!user || !["BOSS", "ADMIN", "AGENT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  const manager = user.role === "BOSS" || user.role === "ADMIN";
  const { propertyCode } = await params;
  const p = await prisma.property.findUnique({
    where: { propertyCode },
    select: {
      id: true,
      propertyCode: true,
      name: true,
      address: true,
      region: true,
      status: true,
      building: { select: { name: true } },
      info: { select: { unitNo: true } },
      rooms: { select: { roomCode: true, status: true, isCarpark: true } },
    },
  });
  if (!p) return NextResponse.json({ success: false, message: "找不到这个楼盘" }, { status: 404 });

  const today = new Date(`${new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)}T00:00:00.000Z`);
  const in60 = new Date(today.getTime() + RULES.EXPIRING_SOON_DAYS * 86_400_000);
  const inUnit = { room: { propertyId: p.id } };

  const [contracts, bills, repairs] = await Promise.all([
    prisma.contract.findMany({
      where: { ...inUnit, status: { in: ["PENDING_APPROVE", "PENDING_SIGN", "ACTIVE"] }, ...(manager ? {} : { agentId: user.sub }) },
      select: {
        contractCode: true,
        tenantName: true,
        status: true,
        agentSignature: true,
        icFront: true,
        icBack: true,
        commencementDate: true,
        expiredDate: true,
        room: { select: { roomCode: true } },
      },
      orderBy: { room: { roomCode: "asc" } },
    }),
    // Same bills, same amounts as the 未清账单 list and the home tile (lib/openBills.ts) — so
    // they never disagree with each other or with a contract's own 还欠.
    manager ? loadOpenBills(inUnit) : Promise.resolve([]),
    prisma.maintenanceRequest.count({ where: { contract: inUnit, status: { notIn: ["COMPLETED", "CANCELLED"] } } }),
  ]);

  const rooms = p.rooms.filter((r) => !r.isCarpark);
  const count = (s: string) => rooms.filter((r) => r.status === s).length;
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  // Late = still on the tenant (no slip, or slip rejected) after the due date — the list's 逾期.
  const late = bills.filter((b) => isOverdueOpen(b, today));

  return NextResponse.json({
    success: true,
    property: {
      code: p.propertyCode,
      name: p.name,
      address: p.address,
      region: p.region,
      status: p.status,
      building: p.building?.name ?? null,
      unitNo: p.info?.unitNo ?? null,
    },
    rooms: {
      total: rooms.length,
      occupied: count("OCCUPIED"),
      vacant: count("VACANT"),
      reserved: count("RESERVED"),
      maintenance: count("MAINTENANCE"),
      carparks: p.rooms.length - rooms.length,
      vacantCodes: rooms.filter((r) => r.status === "VACANT").map((r) => r.roomCode).sort(),
    },
    contracts: {
      active: contracts.filter((c) => c.status === "ACTIVE").length,
      signing: contracts
        .filter((c) => c.status !== "ACTIVE")
        .map((c) => ({ code: c.contractCode, roomCode: c.room.roomCode, tenantName: c.tenantName, step: signStepOf(c), moveIn: day(c.commencementDate) })),
      ending: contracts
        .filter((c) => c.status === "ACTIVE" && c.expiredDate && c.expiredDate <= in60)
        .sort((a, b) => a.expiredDate!.getTime() - b.expiredDate!.getTime())
        .map((c) => ({ code: c.contractCode, roomCode: c.room.roomCode, tenantName: c.tenantName, end: day(c.expiredDate) })),
    },
    money: manager
      ? {
          unpaidCount: bills.length,
          unpaidAmount: sumOpen(bills).amount,
          lateCount: late.length,
          lateAmount: sumOpen(late).amount,
          reviewCount: bills.filter((b) => b.payment.status === "PENDING_REVIEW").length,
        }
      : null,
    repairsOpen: repairs,
  });
}
