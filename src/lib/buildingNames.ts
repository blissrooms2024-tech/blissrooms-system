/**
 * The condos (楼盘) the team works in, and how to recognise one in a unit's name, its address or
 * an older 楼盘 name. The official name on a bill or an SPA is often not what the team calls the
 * place — "Residensi Piksel Permaisuri" is Pixel City Sentral. The 楼盘 dropdowns list these
 * first, in this order.
 */
export const KNOWN_BUILDINGS: readonly { name: string; words: RegExp }[] = [
  { name: "Pixel City Sentral", words: /pixel|piksel/i },
  { name: "Nikka City Sentral", words: /nikka/i },
  { name: "Majestic Maxim", words: /majestic|maxim/i },
  { name: "Pangsapuri Cemara", words: /cemara/i },
];

/** The known condo the first of these texts that names exactly one of them is about. */
export function knownBuilding(...texts: (string | null | undefined)[]): string | null {
  for (const text of texts) {
    if (!text) continue;
    const hits = KNOWN_BUILDINGS.filter((b) => b.words.test(text));
    if (hits.length === 1) return hits[0].name;
  }
  return null;
}

/** Does this text (a bill's address, say) name the known condo `building` is? */
export function namesKnownBuilding(text: string, building: string | null): boolean {
  const name = building ? knownBuilding(building) : null;
  const b = name ? KNOWN_BUILDINGS.find((k) => k.name === name) : undefined;
  return !!b && b.words.test(text);
}

const pad = (n: string) => (n.length === 1 ? `0${n}` : n);
// Cemara style: block, floor, unit — "A-09-07".
const BLOCK_UNIT = /(?<![A-Z0-9])([A-Z]{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,3})(?![0-9-])/i;
// Pixel style: floor, unit — "27-01". Not part of a longer run like a block number or a date.
const FLOOR_UNIT = /(?<![A-Z0-9-])(\d{1,2})\s*-\s*(\d{1,3})(?![0-9-])/i;

/** A unit number written the same way every time: "a-9-7" → "A-09-07", "27 - 1" → "27-01".
 * Anything that isn't block-floor-unit or floor-unit comes back as typed. */
export function normUnitNo(raw: string): string {
  const s = raw.normalize("NFKC").trim();
  const b = s.match(new RegExp(`^${BLOCK_UNIT.source}$`, "i"));
  if (b) return `${b[1].toUpperCase()}-${pad(b[2])}-${pad(b[3])}`;
  const f = s.match(new RegExp(`^${FLOOR_UNIT.source}$`, "i"));
  if (f) return `${pad(f[1])}-${pad(f[2])}`;
  return s;
}

/** The unit number in the first of these texts that has one — a unit's name or its address. */
export function findUnitNo(...texts: (string | null | undefined)[]): string | null {
  for (const text of texts) {
    if (!text) continue;
    const s = text.normalize("NFKC");
    const b = s.match(BLOCK_UNIT);
    if (b) return `${b[1].toUpperCase()}-${pad(b[2])}-${pad(b[3])}`;
    const f = s.match(FLOOR_UNIT);
    if (f) return `${pad(f[1])}-${pad(f[2])}`;
  }
  return null;
}

export interface PlacementSource {
  name: string;
  address?: string | null;
  /** Its 楼盘 now; a unit never put in one has its own name here (or nothing). */
  building: string | null;
  unitNo: string | null;
}

/** Is the unit in a 楼盘 at all? One never put in a condo has its own name as its 楼盘 — unless
 * that name is a known condo's ("Majestic Maxim" in Majestic Maxim is placed). */
export function isPlaced(u: Pick<PlacementSource, "name" | "building">): boolean {
  return !!u.building && (u.building !== u.name || knownBuilding(u.building) === u.building);
}

/** A unit's 楼盘 and unit number as they should read: a known condo's own name, a tidy unit
 * number, and whatever its name or address shows where nothing is filled in yet. */
export function guessPlacement(u: PlacementSource): { building: string | null; unitNo: string | null } {
  const placed = isPlaced(u);
  const building = knownBuilding(placed ? u.building : null, u.name, u.address) ?? (placed ? u.building : null);
  const typed = u.unitNo?.trim() ? normUnitNo(u.unitNo) : null;
  return { building, unitNo: typed ?? findUnitNo(u.name, u.address) };
}

/** Would the 楼盘 / 单位号码 sheet fill in or change anything for this unit? */
export function needsPlacement(u: PlacementSource): boolean {
  if (!u.unitNo?.trim() || !isPlaced(u)) return true;
  const g = guessPlacement(u);
  return g.building !== u.building || g.unitNo !== u.unitNo;
}

/** 楼盘 order: the known condos in their own order, then the rest A→Z. */
export function compareBuilding(a: string, b: string): number {
  const ia = KNOWN_BUILDINGS.findIndex((k) => k.name === a);
  const ib = KNOWN_BUILDINGS.findIndex((k) => k.name === b);
  if (ia !== -1 || ib !== -1) return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
  return a.localeCompare(b);
}

/** Unit numbers in the order they'd be on the floor plan: 25-03, 26-13, 27-01; A-09-07, B-02-20. */
export const compareUnitNo = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
