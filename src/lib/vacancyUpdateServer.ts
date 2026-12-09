/**
 * Database side of the 空房 Update (docs/RULES.md 第 28 条, lib/vacancyUpdate.ts).
 */
import { prisma } from "./prisma";
import { roomPart } from "./roomRef";
import { findUnitNo } from "./buildingNames";
import { dayAfter, myDay, todayMY } from "./tenure";
import { AGENT_VISIBLE_UNIT } from "./unitStatus";
import { expiringRoomDates } from "./renewalFollowUpServer";
import { compareVacancyBuilding, VACANCY_BUILDINGS, vacancyBuildingOf, type VacancyBuilding, type VacancyUnit } from "./vacancyUpdate";

export interface VacancySettings {
  /** One per 楼盘 of the update (vacancyBuildingOf), in the update's order. */
  buildings: { key: string; name: string; listingName: string | null; mapsLink: string | null }[];
  units: { id: string; propertyCode: string; name: string; unitNo: string | null; buildingKey: string; buildingName: string; listingLabel: string | null; listingHidden: boolean }[];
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
          building: { select: { name: true, code: true } },
        },
      },
    },
  });
  const listings = await listingsByKey();

  const buildings = new Map<string, VacancyBuilding>();
  const units = new Map<string, VacancyUnit>();
  for (const r of rooms) {
    const p = r.property;
    if (!p) continue;
    const which = vacancyBuildingOf({ buildingCode: p.building?.code, buildingName: p.building?.name, unitName: p.name, address: p.address });
    let b = buildings.get(which.key);
    if (!b) {
      const l = listings.get(which.key);
      b = { key: which.key, name: which.name, listingName: l?.listingName ?? null, mapsLink: l?.mapsLink ?? null, units: [] };
      buildings.set(which.key, b);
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
      // A carpark added on 加房间 keeps its rent in roomRental (carparkRental stays 0).
      rent: Number(r.isCarpark ? Number(r.carparkRental) || r.roomRental : r.roomRental),
      isCarpark: r.isCarpark,
      carparkLotNumber: r.carparkLotNumber,
      availableFrom: end ? dayAfter(end) : null,
    });
  }
  return [...buildings.values()].sort(compareVacancyBuilding);
}

async function listingsByKey() {
  const rows = await prisma.vacancyListing.findMany({ select: { key: true, listingName: true, mapsLink: true } });
  return new Map(rows.map((r) => [r.key, r]));
}

/** The names, links and unit labels Boss / Admin set for the update: every 楼盘 on Chloe's list,
 * plus any other 楼盘 the units are in. */
export async function loadVacancySettings(): Promise<VacancySettings> {
  const [units, listings] = await Promise.all([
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
        building: { select: { name: true, code: true } },
      },
    }),
    listingsByKey(),
  ]);
  const groups = new Map<string, { key: string; name: string }>(VACANCY_BUILDINGS.map((b) => [b.key, { key: b.key, name: b.name }]));
  const rows = units.map((u) => {
    const which = vacancyBuildingOf({ buildingCode: u.building?.code, buildingName: u.building?.name, unitName: u.name, address: u.address });
    if (!groups.has(which.key)) groups.set(which.key, { key: which.key, name: which.name });
    return {
      id: u.id,
      propertyCode: u.propertyCode,
      name: u.name,
      unitNo: u.info?.unitNo || findUnitNo(u.name, u.address),
      buildingKey: which.key,
      buildingName: which.name,
      listingLabel: u.listingLabel,
      listingHidden: u.listingHidden,
    };
  });
  const buildings = [...groups.values()].sort(compareVacancyBuilding);
  const order = new Map(buildings.map((b, i) => [b.key, i]));
  return {
    buildings: buildings.map((b) => ({ ...b, listingName: listings.get(b.key)?.listingName ?? null, mapsLink: listings.get(b.key)?.mapsLink ?? null })),
    units: rows.sort(
      (a, b) => (order.get(a.buildingKey) ?? 0) - (order.get(b.buildingKey) ?? 0) || (a.unitNo ?? a.name).localeCompare(b.unitNo ?? b.name, "en", { numeric: true })
    ),
  };
}
