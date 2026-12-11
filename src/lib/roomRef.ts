/**
 * Room code — the code the team uses for a room: 楼盘代号-单位号码-房间号, e.g. PXC-2503-05 =
 * Pixel City (PXC), unit 25-03, room 05 (Chloe 9/12/2026). The unit number drops its own dashes
 * (25-03 → 2503) so a code always has three parts and the unit reads at a glance; block-style
 * unit numbers keep their block letter: Cemara A-09-07 room 2 → PC-A0907-02; a carpark →
 * PXC-2503-CP1.
 *
 * Built from data already in the system (the building's code set by Boss / Admin, the unit's
 * 单位号码, the room's own number), so nothing needs typing per room. Returns null when a piece
 * is missing (building has no code yet, unit has no number) — callers then just show the
 * system's room code as before.
 */
import { findUnitNo } from "./buildingNames";

export interface RoomRefInput {
  roomCode: string;
  propertyCode: string;
  buildingCode: string | null | undefined;
  unitNo: string | null | undefined;
  /** The unit's name / address — a unit number is read from them when 单位号码 isn't set. */
  unitName?: string | null;
  isCarpark?: boolean;
}

/** "PXC-02" in unit PXC → "02"; anything after the last "-" otherwise. */
export function roomPart(roomCode: string, propertyCode: string): string {
  const tail = roomCode.startsWith(`${propertyCode}-`)
    ? roomCode.slice(propertyCode.length + 1)
    : roomCode.includes("-")
      ? roomCode.slice(roomCode.lastIndexOf("-") + 1)
      : roomCode;
  const clean = tail.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return /^\d$/.test(clean) ? `0${clean}` : clean;
}

/** The room's own part of its Room code: 05 in PXC-2503-05, CP1 for a carpark. 楼盘页的房间格子 show it. */
export function roomNo(roomCode: string, propertyCode: string, isCarpark?: boolean): string {
  const room = roomPart(roomCode, propertyCode);
  return room && isCarpark && !room.startsWith("CP") ? `CP${room}` : room;
}

export function roomRef(i: RoomRefInput): string | null {
  const unit = unitRef(i);
  if (!unit) return null;
  const room = roomNo(i.roomCode, i.propertyCode, i.isCarpark);
  return room ? `${unit}-${room}` : null;
}

/**
 * The unit's part of the Room code — 楼盘代号-单位号码, e.g. PXC-2503 (Pixel City 25-03),
 * PC-A0907 (Cemara A-09-07). Shown wherever something belongs to a whole unit rather than one
 * room (报销, 水电, 屋主账单…), so a unit reads the same everywhere as its rooms do.
 */
export function unitRef(i: Pick<RoomRefInput, "buildingCode" | "unitNo" | "unitName">): string | null {
  const code = (i.buildingCode ?? "").trim().toUpperCase();
  if (!code) return null;
  const unit = i.unitNo || findUnitNo(i.unitName);
  if (!unit) return null;
  const unitPart = unit.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return unitPart ? `${code}-${unitPart}` : null;
}

/**
 * A code however it was typed — PXC-2503-05, PXC250305, "pxc 2503 05" — as one key: letters and
 * digits only, upper case. Search compares with it (so the old way of typing still finds a room),
 * and so does the clash check: PC-A0907 and PCA-0907 differ only in where the dash sits, so they
 * still count as the same code.
 */
export function codeKey(code: string | null | undefined): string {
  return (code ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/**
 * The room code a tenancy agreement prints. Agreements the tenant signed before 9/12/2026 keep the
 * code they were signed with (the system code); from that day — and any not signed yet — they
 * print the Room code (Chloe 9/12/2026). `signedDay` = the tenant's signing day, Malaysia date
 * (YYYY-MM-DD, `myDay`), or null when not signed. docs/RULES.md 第 10 条.
 */
export const AGREEMENT_ROOM_CODE_FROM = "2026-12-09";

export function agreementRoomCode(signedDay: string | null | undefined, systemCode: string, ref: string | null | undefined): string {
  if (signedDay && signedDay < AGREEMENT_ROOM_CODE_FROM) return systemCode;
  return ref || systemCode;
}

/** Does `code` match what was typed? Dashes and spaces don't matter (PXC250305 finds PXC-2503-05). */
export function codeHit(code: string | null | undefined, typed: string): boolean {
  const k = codeKey(code);
  const q = codeKey(typed);
  return !!k && !!q && k.includes(q);
}

/** Building code as typed by Boss / Admin: letters and digits only, upper case, max 6. */
export function cleanBuildingCode(raw: string): string {
  return raw.normalize("NFKC").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6);
}
