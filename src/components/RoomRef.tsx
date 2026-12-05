"use client";

import { useEffect, useMemo, useState } from "react";

/**
 * Room code (PXC250305 = Pixel City, unit 25-03, room 05) next to the system's own room code,
 * and the same for whole units (PXC2503) and buildings (PXC). One shared fetch, refreshed in the
 * background when a screen opens and the list is more than a few seconds old — so a unit or room
 * added a moment ago (new unit, new room, unit number set) shows its code right away. Anything
 * without a code (building has no 代号 yet, or the unit has no number) just shows nothing extra. Every staff screen uses these, so a room reads the same everywhere.
 */

export interface Codes {
  /** room code → Room code */
  refs: Record<string, string>;
  /** unit code → unit code (building code + unit number) */
  units: Record<string, string>;
  /** building name → 楼盘代号 */
  buildings: Record<string, string>;
}

const EMPTY: Codes = { refs: {}, units: {}, buildings: {} };
let cache: Codes | null = null;
/** When `cache` was fetched. Older than FRESH_MS → a screen opening refetches it (and keeps
 * showing the old list meanwhile). */
let cachedAt = 0;
const FRESH_MS = 10_000;
let pending: Promise<Codes> | null = null;
const listeners = new Set<(c: Codes) => void>();

function load(): Promise<Codes> {
  if (cache && Date.now() - cachedAt < FRESH_MS) return Promise.resolve(cache);
  if (!pending) {
    pending = fetch("/api/rooms/refs")
      .then((r) => r.json())
      .then((d): Codes => (d?.success ? { refs: d.refs ?? {}, units: d.units ?? {}, buildings: d.buildings ?? {} } : (cache ?? EMPTY)))
      // A failed refresh keeps the codes already on screen instead of blanking them.
      .catch(() => cache ?? EMPTY)
      .then((codes) => {
        cache = codes;
        cachedAt = Date.now();
        pending = null;
        listeners.forEach((l) => l(codes));
        return codes;
      });
  }
  return pending;
}

/** After building codes change: drop the cache and refresh every code on screen. */
export function invalidateRoomRefs() {
  cachedAt = 0;
  void load();
}

/** All three maps (null until loaded). */
export function useCodes(): Codes | null {
  const [codes, setCodes] = useState<Codes | null>(cache);
  useEffect(() => {
    let live = true;
    listeners.add(setCodes);
    void load().then((c) => live && setCodes(c));
    return () => {
      live = false;
      listeners.delete(setCodes);
    };
  }, []);
  return codes;
}

/** room code → Room code (null until loaded). */
export function useRoomRefs(): Record<string, string> | null {
  return useCodes()?.refs ?? null;
}

/** For search boxes: the Room code / unit code of a row (or ""), so typing PXC250305 or
 * PXC2503 finds it. */
export function useCodeText() {
  const codes = useCodes();
  return useMemo(
    () => ({
      room: (roomCode: string | null | undefined) => (roomCode && codes?.refs[roomCode]) || "",
      unit: (propertyCode: string | null | undefined) => (propertyCode && codes?.units[propertyCode]) || "",
    }),
    [codes]
  );
}

const PILL = "inline-block whitespace-nowrap rounded-md bg-indigo-50 px-1.5 py-px font-mono text-[11.5px] font-semibold tracking-wide text-indigo-700";

/** The pill itself, for a code that's already known (e.g. returned by a search). */
export function CodePill({ code, title = "Room code", className = "" }: { code: string | null | undefined; title?: string; className?: string }) {
  if (!code) return null;
  return (
    <span title={title} className={`${PILL} ${className}`}>
      {code}
    </span>
  );
}

/** Small pill with the Room code; renders nothing if the room has none. */
export default function RoomRef({ roomCode, className = "" }: { roomCode: string | null | undefined; className?: string }) {
  const refs = useRoomRefs();
  const ref = roomCode ? refs?.[roomCode] : undefined;
  if (!ref) return null;
  return (
    <span title="Room code" className={`${PILL} ${className}`}>
      {ref}
    </span>
  );
}

/** The same pill for a whole unit (building code + unit number, e.g. PXC2503). */
export function UnitRef({ propertyCode, className = "" }: { propertyCode: string | null | undefined; className?: string }) {
  const units = useCodes()?.units;
  const ref = propertyCode ? units?.[propertyCode] : undefined;
  if (!ref) return null;
  return (
    <span title="Unit code" className={`${PILL} ${className}`}>
      {ref}
    </span>
  );
}

/** The unit's system code (grey) followed by its unit code pill — or just the pill when the two
 * are the same (units opened since codes became fixed get their unit code as system code too,
 * e.g. PCC1423), so it isn't shown twice. */
export function UnitCodes({ propertyCode, className = "" }: { propertyCode: string; className?: string }) {
  const units = useCodes()?.units;
  const ref = units?.[propertyCode];
  return (
    <>
      {ref !== propertyCode && <span className={`ml-1.5 text-sm font-normal text-gray-400 ${className}`}>{propertyCode}</span>}
      <UnitRef propertyCode={propertyCode} className="ml-1.5 align-middle" />
    </>
  );
}

/** Room code / unit code as plain text for the printable reports: styled by REPORT_DOC_STYLE's
 * `.ref`, which travels with the printed page (the pill's app classes don't). */
export function RoomRefText({ roomCode }: { roomCode: string | null | undefined }) {
  const ref = useRoomRefs()?.[roomCode ?? ""];
  return ref ? <span className="ref">{ref}</span> : null;
}

export function UnitRefText({ propertyCode }: { propertyCode: string | null | undefined }) {
  const ref = useCodes()?.units[propertyCode ?? ""];
  return ref ? <span className="ref">{ref}</span> : null;
}

/** A building's 楼盘代号 after its name ("Pixel City Sentral · PXC"); nothing if it has none. */
export function BuildingCode({ name, className = "" }: { name: string | null | undefined; className?: string }) {
  const buildings = useCodes()?.buildings;
  const code = name ? buildings?.[name] : undefined;
  if (!code) return null;
  return (
    <span title="楼盘代号" className={`font-mono text-[0.85em] font-semibold tracking-wide text-indigo-700 ${className}`}>
      {code}
    </span>
  );
}
