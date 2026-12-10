/**
 * 代号检查 — every 楼盘 has a code and every unit a 单位号码, so every room has its Room code
 * (楼盘代号-单位号码-房间号, see roomRef). docs/RULES.md §10.
 *
 * One function decides what is missing or clashing, and the 楼盘 page's 代号检查, new contracts
 * (no Room code → no contract) and every save that would change a code all use it. Codes are
 * fixed once set: a 楼盘代号 can't be cleared, and changing a code that rooms already carry needs
 * a confirm (the screen says how many rooms and contracts it touches).
 */
import { roomRef, cleanBuildingCode, codeKey } from "./roomRef";
import { findUnitNo, isPlaced, normUnitNo } from "./buildingNames";
import { isTestUnit } from "./unitStatus";

/** A 楼盘代号 is 2–6 letters / digits (cleanBuildingCode keeps at most 6). */
export const BUILDING_CODE_MIN = 2;

/** Building codes Chloe gave (30 Nov 2026; Laman Midah = LMA on 2 Dec), offered when a 楼盘 has none yet. */
export const BUILDING_CODE_SUGGESTIONS: readonly { words: RegExp; code: string }[] = [
  { words: /pixel|piksel/i, code: "PXC" },
  { words: /nikka/i, code: "NCS" },
  { words: /majestic|maxim/i, code: "MM" },
  { words: /cemara/i, code: "PC" },
  { words: /midah\s*ria/i, code: "MR" },
  { words: /laman\s*midah/i, code: "LMA" },
  { words: /golden\s*triangle\s*(1|one)?\s*$|\bgt\s*1\b/i, code: "GT1" },
  { words: /^\s*(1|one)\s*world/i, code: "1W" },
  { words: /lumayan/i, code: "TLA" },
  { words: /lestari/i, code: "PL" },
  { words: /platinum\s*splendo/i, code: "PS" },
];

/** The code Chloe gave for a 楼盘 with this name ("" when none matches). */
export function suggestBuildingCode(name: string): string {
  return BUILDING_CODE_SUGGESTIONS.find((s) => s.words.test(name))?.code ?? "";
}

/** Why this 楼盘代号 can't be used (null = fine). */
export function buildingCodeError(raw: string): string | null {
  const code = cleanBuildingCode(raw);
  if (code.length < BUILDING_CODE_MIN) return "楼盘代号要 2 到 6 个英文字母或数字";
  return null;
}

/** A unit as the check needs it. */
export interface CodeUnit {
  propertyCode: string;
  name: string;
  address?: string | null;
  status?: string | null;
  building: { id: string; name: string; code: string | null } | null;
  /** 单位号码 as saved on the unit (单位资料). */
  unitNo: string | null;
  rooms: { roomCode: string; isCarpark?: boolean | null }[];
}

/** Why a room has no Room code. */
export type NoCodeReason = "NO_BUILDING" | "NO_BUILDING_CODE" | "NO_UNIT_NO" | "NO_ROOM_NO";

export interface CodeCheck {
  /** Nothing missing, nothing clashing. */
  ok: boolean;
  counts: { buildings: number; units: number; rooms: number; roomsWithCode: number };
  /** 楼盘 that have units but no code. */
  buildingsWithoutCode: { id: string; name: string; units: number; rooms: number; suggested: string }[];
  /** Units not put in a 楼盘 yet (still in one named after the unit itself). */
  unitsNotPlaced: { propertyCode: string; name: string; rooms: number }[];
  /** Units whose 单位号码 isn't saved; `guess` is what their name / address shows. */
  unitsWithoutUnitNo: { propertyCode: string; name: string; building: string | null; guess: string | null; rooms: number }[];
  /** 单位号码 saved in another way of writing ("9-6") — tidied ("09-06") so Room codes read the same. */
  untidyUnitNo: { propertyCode: string; name: string; unitNo: string; tidy: string }[];
  /** One 单位号码 used by two units in the same 楼盘. */
  sameUnitNo: { building: string; unitNo: string; units: string[] }[];
  /** Rooms that come out with the same Room code (not counting a 单位号码 used twice). Codes that
   *  differ only in where the dash sits (PC-A0907-01, PCA-0907-01) count as the same: they search
   *  the same and are easy to mix up. `ref` shows each way it's written, `key` compares them. */
  sameRoomCode: { key: string; ref: string; rooms: string[] }[];
  /** Rooms with no Room code, unit by unit, with what is missing. */
  roomsWithoutCode: { propertyCode: string; name: string; building: string | null; rooms: string[]; reason: NoCodeReason }[];
  /** Test units — they need no codes and aren't checked. */
  testUnits: string[];
}

/** Units the check covers: not a test unit, not 停用 (Inactive). */
export const isCheckedUnit = (u: Pick<CodeUnit, "status">) => !isTestUnit(u) && u.status !== "Inactive";

/** Is the unit in a real 楼盘 (not one named after itself)? */
export const unitIsPlaced = (u: Pick<CodeUnit, "name" | "building">) => isPlaced({ name: u.name, building: u.building?.name ?? null });

/** The unit number its Room codes are built from: the saved 单位号码, else what its name shows. */
export const unitNoOf = (u: Pick<CodeUnit, "unitNo" | "name">) => u.unitNo?.trim() || findUnitNo(u.name);

/** The Room code of one room of this unit (null = none yet). */
export function roomRefOf(u: CodeUnit, room: CodeUnit["rooms"][number]): string | null {
  return roomRef({
    roomCode: room.roomCode,
    propertyCode: u.propertyCode,
    buildingCode: u.building?.code,
    unitNo: u.unitNo,
    unitName: u.name,
    isCarpark: !!room.isCarpark,
  });
}

/** Has this unit's Room code been fixed — 楼盘代号 set and 单位号码 saved? Then changing its
 *  楼盘 or 单位号码 changes the Room codes rooms and contracts already carry: confirm first. */
export const unitCodeFixed = (u: Pick<CodeUnit, "building" | "unitNo">) => !!u.building?.code && !!u.unitNo?.trim();

const unitKey = (no: string) => no.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

/** What is missing or clashing across all units. */
export function checkCodes(all: CodeUnit[]): CodeCheck {
  const units = all.filter(isCheckedUnit);
  const testUnits = all.filter(isTestUnit).map((u) => u.propertyCode);

  const byBuilding = new Map<string, { id: string; name: string; code: string | null; units: number; rooms: number }>();
  const unitsNotPlaced: CodeCheck["unitsNotPlaced"] = [];
  const unitsWithoutUnitNo: CodeCheck["unitsWithoutUnitNo"] = [];
  const untidyUnitNo: CodeCheck["untidyUnitNo"] = [];
  const roomsWithoutCode: CodeCheck["roomsWithoutCode"] = [];
  const refs = new Map<string, { ref: string; room: string; unit: string }[]>();
  const unitNos = new Map<string, { building: string; unitNo: string; units: string[] }>();
  let rooms = 0;
  let roomsWithCode = 0;

  for (const u of units) {
    const placed = unitIsPlaced(u);
    const no = unitNoOf(u);
    if (placed && u.building) {
      const b = byBuilding.get(u.building.id) ?? { ...u.building, units: 0, rooms: 0 };
      b.units++;
      b.rooms += u.rooms.length;
      byBuilding.set(u.building.id, b);
      if (no) {
        const key = `${u.building.id}|${unitKey(normUnitNo(no))}`;
        const g = unitNos.get(key) ?? { building: u.building.name, unitNo: normUnitNo(no), units: [] };
        g.units.push(u.propertyCode);
        unitNos.set(key, g);
      }
    } else {
      unitsNotPlaced.push({ propertyCode: u.propertyCode, name: u.name, rooms: u.rooms.length });
    }
    if (!u.unitNo?.trim()) {
      unitsWithoutUnitNo.push({
        propertyCode: u.propertyCode,
        name: u.name,
        building: placed ? (u.building?.name ?? null) : null,
        guess: findUnitNo(u.name, u.address),
        rooms: u.rooms.length,
      });
    } else if (normUnitNo(u.unitNo) !== u.unitNo) {
      untidyUnitNo.push({ propertyCode: u.propertyCode, name: u.name, unitNo: u.unitNo, tidy: normUnitNo(u.unitNo) });
    }
    const missing: string[] = [];
    for (const r of u.rooms) {
      rooms++;
      const ref = roomRefOf(u, r);
      if (!ref) {
        missing.push(r.roomCode);
        continue;
      }
      roomsWithCode++;
      const key = codeKey(ref);
      refs.set(key, [...(refs.get(key) ?? []), { ref, room: r.roomCode, unit: u.propertyCode }]);
    }
    if (missing.length) {
      const reason: NoCodeReason = !u.building?.code
        ? placed
          ? "NO_BUILDING_CODE"
          : "NO_BUILDING"
        : !no
          ? "NO_UNIT_NO"
          : "NO_ROOM_NO";
      roomsWithoutCode.push({ propertyCode: u.propertyCode, name: u.name, building: placed ? (u.building?.name ?? null) : null, rooms: missing, reason });
    }
  }

  const sameUnitNo = [...unitNos.values()].filter((g) => g.units.length > 1);
  const twiceUsed = new Set(sameUnitNo.flatMap((g) => g.units));
  const sameRoomCode = [...refs]
    .filter(([, list]) => list.length > 1 && !list.every((x) => twiceUsed.has(x.unit)))
    .map(([key, list]) => ({ key, ref: [...new Set(list.map((x) => x.ref))].join(" / "), rooms: list.map((x) => x.room) }));
  const buildingsWithoutCode = [...byBuilding.values()]
    .filter((b) => !b.code)
    .map((b) => ({ id: b.id, name: b.name, units: b.units, rooms: b.rooms, suggested: suggestBuildingCode(b.name) }));

  return {
    ok:
      !buildingsWithoutCode.length &&
      !unitsNotPlaced.length &&
      !unitsWithoutUnitNo.length &&
      !untidyUnitNo.length &&
      !sameUnitNo.length &&
      !sameRoomCode.length &&
      !roomsWithoutCode.length,
    counts: { buildings: byBuilding.size, units: units.length, rooms, roomsWithCode },
    buildingsWithoutCode,
    unitsNotPlaced,
    unitsWithoutUnitNo,
    untidyUnitNo,
    sameUnitNo,
    sameRoomCode,
    roomsWithoutCode,
    testUnits,
  };
}

/** The clashes a change would add: Room codes or 单位号码 shared that weren't before. Pass the
 *  units as they are and as they would be after the save. Empty = safe to save. */
export function newClashes(before: CodeUnit[], after: CodeUnit[]): string[] {
  const a = checkCodes(before);
  const b = checkCodes(after);
  const hadUnit = new Set(a.sameUnitNo.map((g) => `${g.building}|${g.unitNo}`));
  const hadRef = new Set(a.sameRoomCode.map((g) => g.key));
  return [
    ...b.sameUnitNo.filter((g) => !hadUnit.has(`${g.building}|${g.unitNo}`)).map((g) => `${g.building} 已经有单位号码 ${g.unitNo}`),
    ...b.sameRoomCode.filter((g) => !hadRef.has(g.key)).map((g) => `Room code ${g.ref} 会重复（${g.rooms.join("、")}）`),
  ];
}
