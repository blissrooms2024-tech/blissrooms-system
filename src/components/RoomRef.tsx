"use client";

import { useEffect, useState } from "react";

/**
 * Room code (PXC250305 = Pixel City, unit 25-03, room 05) next to the system's own room code.
 * One shared fetch per page load; rooms without a Room code (building has no 代号 yet, or the
 * unit has no number) just show nothing extra.
 */

type Refs = Record<string, string>;
let cache: Refs | null = null;
let pending: Promise<Refs> | null = null;
const listeners = new Set<(r: Refs) => void>();

function load(): Promise<Refs> {
  if (cache) return Promise.resolve(cache);
  if (!pending) {
    pending = fetch("/api/rooms/refs")
      .then((r) => r.json())
      .then((d) => (d?.success ? (d.refs as Refs) : {}))
      .catch(() => ({}) as Refs)
      .then((refs) => {
        cache = refs;
        pending = null;
        listeners.forEach((l) => l(refs));
        return refs;
      });
  }
  return pending;
}

/** After building codes change: drop the cache and refresh every RoomRef on screen. */
export function invalidateRoomRefs() {
  cache = null;
  void load();
}

export function useRoomRefs(): Refs | null {
  const [refs, setRefs] = useState<Refs | null>(cache);
  useEffect(() => {
    let live = true;
    listeners.add(setRefs);
    void load().then((r) => live && setRefs(r));
    return () => {
      live = false;
      listeners.delete(setRefs);
    };
  }, []);
  return refs;
}

/** Small pill with the Room code; renders nothing if the room has none. */
export default function RoomRef({ roomCode, className = "" }: { roomCode: string | null | undefined; className?: string }) {
  const refs = useRoomRefs();
  const ref = roomCode ? refs?.[roomCode] : undefined;
  if (!ref) return null;
  return (
    <span
      title="Room code"
      className={`inline-block whitespace-nowrap rounded-md bg-indigo-50 px-1.5 py-px font-mono text-[11.5px] font-semibold tracking-wide text-indigo-700 ${className}`}
    >
      {ref}
    </span>
  );
}
