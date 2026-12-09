/**
 * Database side of the 空房 Update (docs/RULES.md 第 25 条, lib/vacancyUpdate.ts).
 */
import { prisma } from "./prisma";
import { roomPart } from "./roomRef";
import { compareBuilding, findUnitNo } from "./buildingNames";
import { dayAfter, myDay, todayMY } from "./tenure";
import { AGENT_VISIBLE_UNIT } from "./unitStatus";
import { expiringRoomDates } from "./renewalFollowUpServer";
import type { VacancyBuilding, VacancyUnit } from "./vacancyUpdate";

export interface VacancySettings {
  buildings: { id: string; name: string; listingName: string | null; mapsLink: string | null }[];
  units: { id: string; propertyCode: string; name: string; unitNo: string | null; buildingName: string | null; listingLabel: string | null; listingHidden: boolean }[];
}

/**
 * What the update lists: rooms empty now (VACANT) and 快到期 rooms an Agent would see
 * (expiringRoomDates — 60 天内, renewing tenants left out), in units an Agent can see that
 * aren't 停用 or left out of the update. Booked (RESERVED), 维修中 and 储物 rooms don't show.
 */
export async function loadVacancy(today: string = todayMY()): Promise<VacancyBuilding[]> {
  const expiring = await expiringRoomDates(today);
  const rooms = await prisma.room.findMany({
    where: {
      OR: [{ status: "VACANT" }, { id: { in: [...expiring.keys()] } }],
      property: { AND: [AGENT_VISIBLE_UNIT, { OR: [{ status: null }, { status: { not: "Inactive" } }] }, { listingHidden: false }] },
    },
    select: {
      id: true,
      roomCode: true,
      roomType: true,
      hasAircon: true,
      roomRental: true,
      carparkRental: true,
      isCarpark: true,
      carparkLotNumber: true,
      status: true,
      property: {
        select: {
          id: true,
          propertyCode: true,
          name: true,
          address: true,
          listingLabel: true,
          info: { select: { unitNo: true } },
          building: { select: { id: true, name: true, listingName: true, mapsLink: true } },
        },
      },
    },
  });

  const buildings = new Map<string, VacancyBuilding>();
  const units = new Map<string, VacancyUnit>();
  for (const r of rooms) {
    const p = r.property;
    if (!p) continue;
    const bKey = p.building?.id ?? `unit:${p.id}`;
    let b = buildings.get(bKey);
    if (!b) {
      b = p.building
        ? { name: p.building.name, listingName: p.building.listingName, mapsLink: p.building.mapsLink, units: [] }
        : { name: p.name, listingName: null, mapsLink: null, units: [] };
      buildings.set(bKey, b);
    }
    let u = units.get(p.id);
    if (!u) {
      u = { unitNo: p.info?.unitNo || findUnitNo(p.name, p.address), unitName: p.name, label: p.listingLabel, rooms: [] };
      units.set(p.id, u);
      b.units.push(u);
    }
    const end = r.status === "VACANT" ? null : myDay(expiring.get(r.id));
    u.rooms.push({
      roomNo: roomPart(r.roomCode, p.propertyCode),
      roomType: r.roomType,
      hasAircon: r.hasAircon,
      rent: Number(r.isCarpark ? r.carparkRental : r.roomRental),
      isCarpark: r.isCarpark,
      carparkLotNumber: r.carparkLotNumber,
      availableFrom: end ? dayAfter(end) : null,
    });
  }
  return [...buildings.values()].sort((a, b) => compareBuilding(a.name, b.name));
}

/** The names, links and unit labels Boss / Admin set for the update. */
export async function loadVacancySettings(): Promise<VacancySettings> {
  const [buildings, units] = await Promise.all([
    prisma.building.findMany({ select: { id: true, name: true, listingName: true, mapsLink: true } }),
    prisma.property.findMany({
      where: { AND: [AGENT_VISIBLE_UNIT, { OR: [{ status: null }, { status: { not: "Inactive" } }] }] },
      select: {
        id: true,
        propertyCode: true,
        name: true,
        address: true,
        listingLabel: true,
        listingHidden: true,
        info: { select: { unitNo: true } },
        building: { select: { name: true } },
      },
    }),
  ]);
  return {
    buildings: buildings.sort((a, b) => compareBuilding(a.name, b.name)),
    units: units
      .map((u) => ({
        id: u.id,
        propertyCode: u.propertyCode,
        name: u.name,
        unitNo: u.info?.unitNo || findUnitNo(u.name, u.address),
        buildingName: u.building?.name ?? null,
        listingLabel: u.listingLabel,
        listingHidden: u.listingHidden,
      }))
      .sort(
        (a, b) =>
          compareBuilding(a.buildingName ?? "~", b.buildingName ?? "~") ||
          (a.unitNo ?? a.name).localeCompare(b.unitNo ?? b.name, "en", { numeric: true })
      ),
  };
}
