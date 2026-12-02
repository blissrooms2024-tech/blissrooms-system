import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { checkCodes, isCheckedUnit, suggestBuildingCode, unitIsPlaced } from "@/lib/codeCheck";
import { buildingUse, loadCodeUnits } from "@/lib/codeCheckServer";
import { compareBuilding } from "@/lib/buildingNames";

/**
 * GET /api/properties/codes — 代号检查 (docs/RULES.md §10): which 楼盘 have no code, which units
 * have no 单位号码, which rooms have no Room code and which codes clash — plus every 楼盘 with
 * its code and how many units, rooms and contracts carry it. Boss / Admin.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || (user.role !== "BOSS" && user.role !== "ADMIN")) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以看" }, { status: 403 });
  }
  const units = await loadCodeUnits();
  const check = checkCodes(units);
  const use = await buildingUse(units);
  // Every real 楼盘 (one a checked unit is placed in) — not one still named after a single unit.
  const seen = new Map<string, { id: string; name: string; code: string | null }>();
  for (const u of units) if (isCheckedUnit(u) && unitIsPlaced(u) && u.building) seen.set(u.building.id, u.building);
  const buildings = [...seen.values()]
    .sort((a, b) => compareBuilding(a.name, b.name))
    .map((b) => ({
      ...b,
      suggested: b.code ? "" : suggestBuildingCode(b.name),
      ...(use.get(b.id) ?? { units: 0, rooms: 0, contracts: 0 }),
    }));
  return NextResponse.json({ success: true, check, buildings });
}
