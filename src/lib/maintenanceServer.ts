import { prisma } from "@/lib/prisma";
import { maintenanceTarget } from "@/lib/maintenanceArea";

/** Contracts whose tenant is living in the room now — the one a room's repair is linked to. */
const LIVING = ["ACTIVE", "EXPIRING"] as const;

export type MaintenancePlace = {
  propertyId: string;
  roomId: string | null;
  roomCode: string;
  area: string | null;
  contractId: string | null;
  contractCode: string | null;
  tenantId: string | null;
  tenantName: string | null;
};

/**
 * Where a repair is (docs/RULES.md 第 21 条): the unit, and one room or the whole unit / its
 * common area. A room with a tenant living in it links to that tenant's contract (so they see
 * it); a vacant room, the whole unit and the common area link to no contract.
 */
export async function locateMaintenance(propertyCode: string, roomChoice: string | null | undefined): Promise<MaintenancePlace | { error: string }> {
  const property = await prisma.property.findUnique({ where: { propertyCode }, select: { id: true, propertyCode: true } });
  if (!property) return { error: "找不到这个单位" };
  const target = maintenanceTarget(roomChoice);
  if ("area" in target) {
    return {
      propertyId: property.id,
      roomId: null,
      roomCode: property.propertyCode,
      area: target.area,
      contractId: null,
      contractCode: null,
      tenantId: null,
      tenantName: null,
    };
  }
  const room = await prisma.room.findUnique({ where: { roomCode: target.roomCode }, select: { id: true, roomCode: true, propertyId: true } });
  if (!room || room.propertyId !== property.id) return { error: "这间房不在这个单位里" };
  const contract = await prisma.contract.findFirst({
    where: { roomId: room.id, status: { in: [...LIVING] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, contractCode: true, tenantId: true, tenantName: true },
  });
  return {
    propertyId: property.id,
    roomId: room.id,
    roomCode: room.roomCode,
    area: null,
    contractId: contract?.id ?? null,
    contractCode: contract?.contractCode ?? null,
    tenantId: contract?.tenantId ?? null,
    tenantName: contract?.tenantName ?? null,
  };
}
