/**
 * 空房 Update — the daily vacant-room list posted in the agents' WhatsApp groups (docs/RULES.md
 * 第 25 条). Built from the system, so agents get it first-hand: rooms that are empty now, plus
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
  name: string;
  /** Name for the post, e.g. "Midah Ria Apartment, Taman Midah"; empty = the 楼盘 name. */
  listingName: string | null;
  mapsLink: string | null;
  units: VacancyUnit[];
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
  for (const b of buildings) {
    const units = b.units.filter((u) => u.rooms.length).sort(byUnit);
    if (!units.length) continue;
    out.push("", `📍 *${(b.listingName ?? "").trim() || b.name}*`);
    if (opts.links !== false && b.mapsLink?.trim()) out.push(b.mapsLink.trim());
    for (const u of units) {
      const lv = levelOf(u.unitNo);
      const label = u.label?.trim() ? ` ${u.label.trim()}` : "";
      out.push("");
      if (lv?.block) out.push(`*Block ${lv.block}*`);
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
