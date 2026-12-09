"use client";

import { useEffect, useMemo, useState } from "react";
import { codeKey } from "@/lib/roomRef";

/**
 * Room code (PXC-2503-05 = Pixel City, unit 25-03, room 05), the same for whole units (PXC-2503)
 * and buildings (PXC). One shared fetch per page load. Every staff screen uses these, so a room
 * reads the same everywhere.
 *
 * Where a row is named by its room / unit, pass `fallback`: the Room code shows on its own (the
 * system's room code only on hover), and a room that has no Room code yet (building has no 代号,
 * or the unit has no number) shows its system code instead. Don't print roomCode next to it.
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
let pending: Promise<Codes> | null = null;
const listeners = new Set<(c: Codes) => void>();

function load(): Promise<Codes> {
  if (cache) return Promise.resolve(cache);
  if (!pending) {
    pending = fetch("/api/rooms/refs")
      .then((r) => r.json())
      .then((d) => (d?.success ? { refs: d.refs ?? {}, units: d.units ?? {}, buildings: d.buildings ?? {} } : EMPTY))
      .catch(() => EMPTY)
      .then((codes) => {
        cache = codes;
        pending = null;
        listeners.forEach((l) => l(codes));
        return codes;
      });
  }
  return pending;
}

/** After building codes change: drop the cache and refresh every code on screen. */
export function invalidateRoomRefs() {
  cache = null;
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

/** A code and its dash-free spelling ("PXC-2503-05 PXC250305"), for search haystacks. */
const findable = (code: string) => (code ? `${code} ${codeKey(code)}` : "");

/**
 * The Room code / unit code of a row as text (or ""):
 *  - room / unit: to show it (PXC-2503-05 / PXC-2503);
 *  - roomLabel / unitLabel: to show it, or the system code while there is none;
 *  - roomSearch / unitSearch: for search boxes — with the dash-free spelling too, so typing
 *    PXC-2503-05 or PXC250305 finds the row.
 */
export function useCodeText() {
  const codes = useCodes();
  return useMemo(() => {
    const room = (roomCode: string | null | undefined) => (roomCode && codes?.refs[roomCode]) || "";
    const unit = (propertyCode: string | null | undefined) => (propertyCode && codes?.units[propertyCode]) || "";
    return {
      room,
      unit,
      roomLabel: (roomCode: string | null | undefined) => room(roomCode) || roomCode || "",
      unitLabel: (propertyCode: string | null | undefined) => unit(propertyCode) || propertyCode || "",
      roomSearch: (roomCode: string | null | undefined) => findable(room(roomCode)),
      unitSearch: (propertyCode: string | null | undefined) => findable(unit(propertyCode)),
    };
  }, [codes]);
}

const PILL_BASE = "inline-block whitespace-nowrap rounded-md bg-indigo-50 font-mono font-semibold tracking-wide text-indigo-700";
const PILL = `${PILL_BASE} px-1.5 py-px text-[11.5px]`;
/** `size="md"`: where the code is a card's title (it used to be the bold room number there). */
const PILL_MD = `${PILL_BASE} px-2 py-0.5 text-[13.5px]`;

type PillSize = "sm" | "md";
/** `fallback`: true, or the classes the system code gets when there is no code (e.g. "font-semibold"). */
type Fallback = boolean | string;

/** The pill itself, for a code that's already known (e.g. returned by a search). */
export function CodePill({ code, title = "Room code", className = "", size = "sm" }: { code: string | null | undefined; title?: string; className?: string; size?: PillSize }) {
  if (!code) return null;
  return (
    <span title={title} className={`${size === "md" ? PILL_MD : PILL} ${className}`}>
      {code}
    </span>
  );
}

/** No code yet: the system code as plain text (fallback), else nothing. */
function noCode(system: string | null | undefined, className: string, fallback: Fallback) {
  if (!fallback || !system) return null;
  return <span className={[className, typeof fallback === "string" ? fallback : ""].filter(Boolean).join(" ")}>{system}</span>;
}

/** Small pill with the Room code. Without one: nothing — or, with `fallback`, the system's room
 * code as plain text, so a row named by its room still says which room. */
export default function RoomRef({
  roomCode,
  className = "",
  fallback = false,
  size = "sm",
}: {
  roomCode: string | null | undefined;
  className?: string;
  fallback?: Fallback;
  size?: PillSize;
}) {
  const refs = useRoomRefs();
  const ref = roomCode ? refs?.[roomCode] : undefined;
  if (!ref) return noCode(roomCode, className, fallback);
  return (
    <span title={roomCode && roomCode !== ref ? `Room code（系统编号 ${roomCode}）` : "Room code"} className={`${size === "md" ? PILL_MD : PILL} ${className}`}>
      {ref}
    </span>
  );
}

/** The same pill for a whole unit (楼盘代号-单位号码, e.g. PXC-2503); `fallback`, `size` as for RoomRef. */
export function UnitRef({
  propertyCode,
  className = "",
  fallback = false,
  size = "sm",
}: {
  propertyCode: string | null | undefined;
  className?: string;
  fallback?: Fallback;
  size?: PillSize;
}) {
  const units = useCodes()?.units;
  const ref = propertyCode ? units?.[propertyCode] : undefined;
  if (!ref) return noCode(propertyCode, className, fallback);
  return (
    <span title={propertyCode && propertyCode !== ref ? `Unit code（系统编号 ${propertyCode}）` : "Unit code"} className={`${size === "md" ? PILL_MD : PILL} ${className}`}>
      {ref}
    </span>
  );
}

/** Room code / unit code as plain text for the printable reports: styled by REPORT_DOC_STYLE's
 * `.ref`, which travels with the printed page (the pill's app classes don't). `fallback` as above. */
export function RoomRefText({ roomCode, fallback = false }: { roomCode: string | null | undefined; fallback?: boolean }) {
  const ref = useRoomRefs()?.[roomCode ?? ""];
  if (ref) return <span className="ref">{ref}</span>;
  return fallback && roomCode ? <>{roomCode}</> : null;
}

export function UnitRefText({ propertyCode, fallback = false }: { propertyCode: string | null | undefined; fallback?: boolean }) {
  const ref = useCodes()?.units[propertyCode ?? ""];
  if (ref) return <span className="ref">{ref}</span>;
  return fallback && propertyCode ? <>{propertyCode}</> : null;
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
