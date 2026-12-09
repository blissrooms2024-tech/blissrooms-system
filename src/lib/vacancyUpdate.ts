/**
 * 空房 Update — the daily vacant-room list posted in the agents' WhatsApp groups (docs/RULES.md
 * 第 28 条). Built from the system, so agents get it first-hand: rooms that are empty now, plus
 * rooms coming free in the next 60 days (快到期, same rule as the Agent 空房 page — tenants who
 * are renewing don't show), grouped 楼盘 → 层数 (LVL), in the format the team already posts.
 *
 * Pure: the database side is in vacancyUpdateServer.ts.
 */
import { normUnitNo } from "./buildingNames";

export interface VacancyRoom {
  /** Room number inside the unit: "03". */
  roomNo: string;
  roomType: string | null;
  hasAircon: boolean;
  /** Room rent, or the carpark rent for a carpark. */
  rent: number;
  isCarpark: boolean;
  carparkLotNumber: string | null;
  /** First day it's free, "YYYY-MM-DD" (the day after the tenant's contract ends); null = empty now. */
  availableFrom: string | null;
}

export interface VacancyUnit {
  unitNo: string | null;
  /** The unit's own name — the heading when it has no 单位号码. */
  unitName: string;
  /** What's written after LVL, e.g. "Mix Race Male Unit", "Female Unit". */
  label: string | null;
  rooms: VacancyRoom[];
}

export interface VacancyBuilding {
  /** The update's 楼盘 key (vacancyBuildingOf). */
  key: string;
  name: string;
  /** Name for the post, e.g. "Platinum Splendor, Semarak"; empty = name. */
  listingName: string | null;
  mapsLink: string | null;
  units: VacancyUnit[];
}

/**
 * The 楼盘 in the order Chloe lists them in the groups (9/12/2026), with the name the post uses.
 * A unit is matched by its 楼盘代号 first, then by its 楼盘 name, its own name or its address — so
 * "1-World" and "One World" land in one 楼盘 even before the units are put in a 楼盘 in the
 * system. 楼盘 not on the list come after, A–Z.
 */
export const VACANCY_BUILDINGS: readonly { key: string; name: string; words: RegExp }[] = [
  { key: "PXC", name: "Pixel City Sentral", words: /pixel|piksel/i },
  { key: "NCS", name: "Nikka City Sentral", words: /nikka/i },
  { key: "MR", name: "Midah Ria Condominium", words: /midah\s*ria/i },
  { key: "PC", name: "Pangsapuri Cemara", words: /cemara/i },
  { key: "PL", name: "Pangsapuri Lestari", words: /lestari/i },
  { key: "TLA", name: "The Lumayan Apartment", words: /lumayan/i },
  { key: "MM", name: "Majestic Maxim", words: /majestic|maxim/i },
  { key: "PS", name: "Platinum Splendor", words: /platinum|splendo/i },
  { key: "1W", name: "1 World", words: /(^|[^a-z0-9])(1|one)\s*-?\s*world/i },
  { key: "GT1", name: "Golden Triangle 1", words: /golden\s*triangle|(^|[^a-z0-9])gt\s*-?\s*1([^0-9]|$)/i },
  // Not in Chloe's list — after it, before the rest.
  { key: "LMA", name: "Laman Midah", words: /laman\s*midah/i },
];

/** Which 楼盘 of the update a unit is in, and where it goes in the list. */
export function vacancyBuildingOf(u: {
  buildingCode?: string | null;
  buildingName?: string | null;
  unitName?: string | null;
  address?: string | null;
}): { key: string; name: string; order: number } {
  const code = (u.buildingCode ?? "").trim().toUpperCase();
  let i = code ? VACANCY_BUILDINGS.findIndex((b) => b.key === code) : -1;
  for (const text of [u.buildingName, u.unitName, u.address]) {
    if (i !== -1 || !text) continue;
    i = VACANCY_BUILDINGS.findIndex((b) => b.words.test(text));
  }
  if (i !== -1) return { key: VACANCY_BUILDINGS[i].key, name: VACANCY_BUILDINGS[i].name, order: i };
  const name = (u.buildingName || u.unitName || "").trim() || "—";
  return { key: `name:${name.toLowerCase()}`, name, order: VACANCY_BUILDINGS.length };
}

/** Chloe's order first, then the rest A–Z. */
export function compareVacancyBuilding(a: { key: string; name: string }, b: { key: string; name: string }): number {
  const ia = VACANCY_BUILDINGS.findIndex((x) => x.key === a.key);
  const ib = VACANCY_BUILDINGS.findIndex((x) => x.key === b.key);
  return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib) || a.name.localeCompare(b.name);
}

/** "A-09-07" → block A, level 09; "25-03" → level 25; anything else → no level. */
export function levelOf(unitNo: string | null | undefined): { block: string | null; level: string } | null {
  if (!unitNo) return null;
  const n = normUnitNo(unitNo);
  const b = /^([A-Z]{1,2})-(\d{2})-\d+$/.exec(n);
  if (b) return { block: b[1], level: b[2] };
  const f = /^(\d{2})-\d+$/.exec(n);
  if (f) return { block: null, level: f[1] };
  return null;
}

/** "2026-12-01" → "1/12/2026" (how the team writes dates in the groups). */
export function shortDate(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : day;
}

/** RM600, RM1050, RM587.50. */
export function rm(n: number): string {
  return `RM${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

/** "Single" + aircon → "Single Room with AC"; "Medium Balcony Room AC" stays as typed. */
export function roomText(r: Pick<VacancyRoom, "roomType" | "hasAircon">): string {
  let t = (r.roomType ?? "").trim() || "Room";
  if (!/room|studio/i.test(t)) t = `${t} Room`;
  if (r.hasAircon && !/\b(ac|a\/c|aircon|air-?cond)/i.test(t)) t = `${t} with AC`;
  return t;
}

export function roomLine(r: VacancyRoom): string {
  const when = r.availableFrom ? ` (${shortDate(r.availableFrom)})` : "";
  if (r.isCarpark) return `Carpark${r.carparkLotNumber ? ` ${r.carparkLotNumber}` : ""} ${rm(r.rent)}${when}`;
  return `${r.roomNo} ${roomText(r)} ${rm(r.rent)}${when}`;
}

const byUnit = (a: VacancyUnit, b: VacancyUnit) =>
  (a.unitNo ?? a.unitName).localeCompare(b.unitNo ?? b.unitName, "en", { numeric: true, sensitivity: "base" });

/** Rooms first (by number), carparks last — the way the team lists them. */
const byRoom = (a: VacancyRoom, b: VacancyRoom) =>
  Number(a.isCarpark) - Number(b.isCarpark) || a.roomNo.localeCompare(b.roomNo, "en", { numeric: true });

/**
 * The WhatsApp text: *bold* the way WhatsApp shows it.
 *
 *   *Latest update 9/12/2026*
 *
 *   📍 *Pixel City Sentral*
 *   https://maps.app.goo.gl/…
 *
 *   *LVL 25*
 *   05 Single Room RM550 (1/1/2027)
 *   Carpark lvl 2 RM150
 */
export function vacancyText(buildings: VacancyBuilding[], today: string, opts: { links?: boolean } = {}): string {
  const out: string[] = [`*Latest update ${shortDate(today)}*`];
  for (const b of [...buildings].sort(compareVacancyBuilding)) {
    const units = b.units.filter((u) => u.rooms.length).sort(byUnit);
    if (!units.length) continue;
    out.push("", `📍 *${(b.listingName ?? "").trim() || b.name}*`);
    if (opts.links !== false && b.mapsLink?.trim()) out.push(b.mapsLink.trim());
    // Units are sorted Block → LVL, so a Block heading is written once, above its first LVL.
    let block: string | null = null;
    for (const u of units) {
      const lv = levelOf(u.unitNo);
      const label = u.label?.trim() ? ` ${u.label.trim()}` : "";
      out.push("");
      if (lv?.block && lv.block !== block) out.push(`*Block ${lv.block}*`);
      block = lv?.block ?? null;
      out.push(lv ? `*LVL ${lv.level}*${label}` : `*${u.unitName}*${label}`);
      for (const r of [...u.rooms].sort(byRoom)) out.push(roomLine(r));
    }
  }
  if (out.length === 1) out.push("", "No vacant rooms today.");
  return out.join("\n");
}

export function countRooms(buildings: VacancyBuilding[]) {
  let now = 0;
  let soon = 0;
  for (const b of buildings)
    for (const u of b.units)
      for (const r of u.rooms) {
        if (r.availableFrom) soon++;
        else now++;
      }
  return { now, soon };
}
