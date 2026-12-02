/**
 * Database side of the 代号检查 (lib/codeCheck): reads units the way checkCodes() needs them.
 */
import { prisma } from "./prisma";
import { checkCodes, newClashes, roomRefOf, type CodeUnit } from "./codeCheck";

export const CODE_UNIT_SELECT = {
  id: true,
  propertyCode: true,
  name: true,
  address: true,
  status: true,
  building: { select: { id: true, name: true, code: true } },
  info: { select: { unitNo: true } },
  rooms: { select: { roomCode: true, isCarpark: true }, orderBy: { roomCode: "asc" as const } },
};

interface CodeUnitRow {
  id: string;
  propertyCode: string;
  name: string;
  address: string | null;
  status: string | null;
  building: { id: string; name: string; code: string | null } | null;
  info: { unitNo: string | null } | null;
  rooms: { roomCode: string; isCarpark: boolean }[];
}

export type CodeUnitWithId = CodeUnit & { id: string };

const toCodeUnit = (r: CodeUnitRow): CodeUnitWithId => ({
  id: r.id,
  propertyCode: r.propertyCode,
  name: r.name,
  address: r.address,
  status: r.status,
  building: r.building,
  unitNo: r.info?.unitNo ?? null,
  rooms: r.rooms,
});

/** Every unit, as the 代号检查 reads it. */
export async function loadCodeUnits(): Promise<CodeUnitWithId[]> {
  const rows = await prisma.property.findMany({ select: CODE_UNIT_SELECT, orderBy: { propertyCode: "asc" } });
  return rows.map(toCodeUnit);
}

/** One unit, as the 代号检查 reads it. */
export async function loadCodeUnit(propertyId: string): Promise<CodeUnitWithId | null> {
  const row = await prisma.property.findUnique({ where: { id: propertyId }, select: CODE_UNIT_SELECT });
  return row ? toCodeUnit(row) : null;
}

/** The Room code this room has now (null = none yet). */
export async function roomRefFor(propertyId: string | null, roomCode: string, isCarpark: boolean): Promise<string | null> {
  if (!propertyId) return null;
  const unit = await loadCodeUnit(propertyId);
  return unit ? roomRefOf(unit, { roomCode, isCarpark }) : null;
}

/** The clashes a change to the units would add (see newClashes) — read fresh from the database. */
export async function clashesAfter(change: (units: CodeUnitWithId[]) => CodeUnitWithId[]): Promise<string[]> {
  const before = await loadCodeUnits();
  return newClashes(before, change(before.map((u) => ({ ...u, rooms: [...u.rooms] }))));
}

/** How many rooms and contracts each 楼盘 has — what a code change would touch. */
export async function buildingUse(loaded?: CodeUnitWithId[]): Promise<Map<string, { units: number; rooms: number; contracts: number }>> {
  const units = loaded ?? (await loadCodeUnits());
  const contracts = await prisma.contract.findMany({ select: { room: { select: { property: { select: { buildingId: true } } } } } });
  const use = new Map<string, { units: number; rooms: number; contracts: number }>();
  for (const u of units) {
    if (!u.building) continue;
    const x = use.get(u.building.id) ?? { units: 0, rooms: 0, contracts: 0 };
    x.units++;
    x.rooms += u.rooms.length;
    use.set(u.building.id, x);
  }
  for (const c of contracts) {
    const id = c.room?.property?.buildingId;
    if (!id) continue;
    const x = use.get(id) ?? { units: 0, rooms: 0, contracts: 0 };
    x.contracts++;
    use.set(id, x);
  }
  return use;
}

export { checkCodes };
