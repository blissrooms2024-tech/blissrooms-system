/**
 * 报修在哪里 — docs/RULES.md 第 21 条. Admin opens a repair for a room (with or without a tenant),
 * the whole unit, or the unit's common area (客厅、厨房、厕所…). Only a room with a tenant's
 * contract gets the contract (so the tenant sees it); everything else hangs off the unit only.
 */

export type MaintenanceArea = "UNIT" | "COMMON";
/** The room dropdown's value for 公共区域 ("" = 整个单位). */
export const COMMON_AREA_CHOICE = "__COMMON__";

export const MAINTENANCE_AREA_LABELS: Record<MaintenanceArea, [string, string]> = {
  UNIT: ["整个单位", "Whole unit"],
  COMMON: ["公共区域", "Common area"],
};

/** What the 房间 dropdown picked: one room, or the whole unit / its common area. */
export function maintenanceTarget(roomChoice: string | null | undefined): { roomCode: string } | { area: MaintenanceArea } {
  if (!roomChoice) return { area: "UNIT" };
  if (roomChoice === COMMON_AREA_CHOICE) return { area: "COMMON" };
  return { roomCode: roomChoice };
}

/** "整个单位" / "公共区域" for a unit-level request, null for a room. */
export function maintenanceAreaLabel(area: string | null | undefined, t: (zh: string, en: string) => string): string | null {
  const l = area ? MAINTENANCE_AREA_LABELS[area as MaintenanceArea] : undefined;
  return l ? t(l[0], l[1]) : null;
}
