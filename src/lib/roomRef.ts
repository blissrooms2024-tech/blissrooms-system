/**
 * Room code — the short code the team uses for a room: building code + unit number + room
 * number, e.g. PXC250305 = Pixel City (PXC), unit 25-03, room 05. Block-style unit numbers keep
 * their block letter: Cemara A-09-07 room 2 → PCA090702.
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

export function roomRef(i: RoomRefInput): string | null {
  const unit = unitRef(i);
  if (!unit) return null;
  const room = roomPart(i.roomCode, i.propertyCode);
  if (!room) return null;
  return `${unit}${i.isCarpark && !room.startsWith("CP") ? "CP" : ""}${room}`;
}

/**
 * The unit's part of the Room code — building code + unit number, e.g. PXC2503 (Pixel City
 * 25-03), PCA0907 (Cemara A-09-07). Shown wherever something belongs to a whole unit rather than
 * one room (报销, 水电, 屋主账单…), so a unit reads the same everywhere as its rooms do.
 */
export function unitRef(i: Pick<RoomRefInput, "buildingCode" | "unitNo" | "unitName">): string | null {
  const code = (i.buildingCode ?? "").trim().toUpperCase();
  if (!code) return null;
  const unit = i.unitNo || findUnitNo(i.unitName);
  if (!unit) return null;
  const unitPart = unit.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return unitPart ? `${code}${unitPart}` : null;
}

/** Building code as typed by Boss / Admin: letters and digits only, upper case, max 6. */
export function cleanBuildingCode(raw: string): string {
  return raw.normalize("NFKC").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6);
}
