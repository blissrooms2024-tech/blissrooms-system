import type { UtilityKind } from "@/lib/utilitySplit";
import { normUnitNo } from "@/lib/buildingNames";

/** Which contract tick means "this tenant pays that usage charge" (合约第 27 条). */
export const CONTRACT_UTIL_FLAG = {
  ELECTRIC: "utilElectric",
  LAUNDRY: "utilDryer",
  AC: "utilAircond",
} as const satisfies Record<UtilityKind, string>;

export type UtilTicks = { electric: boolean; aircond: boolean; dryer: boolean };

/**
 * 新合同水电默认要付什么 — 跟楼盘走，个别单位例外 (docs/RULES.md 第 19 条，Chloe 3/12/2026 定)。
 * key = 楼盘代号；except = 这些单位号码不用（例如 Pixel City 09-06 没有洗衣烘干收费）。
 */
export const UTIL_DEFAULTS_BY_BUILDING: Record<string, { ticks: Partial<UtilTicks>; except?: Partial<Record<keyof UtilTicks, readonly string[]>> }> = {
  PXC: { ticks: { dryer: true }, except: { dryer: ["09-06"] } }, // Pixel City Sentral
  MR: { ticks: { dryer: true } }, // Midah Ria
  PC: { ticks: { electric: true } }, // Pangsapuri Cemara
  TLA: { ticks: { electric: true } }, // Lumayan
  PL: { ticks: { electric: true } }, // Lestari
};

/** 这间房开新合同时，水电项目默认勾哪些。Agent / Admin 还是可以改。 */
export function contractUtilDefaults(buildingCode: string | null | undefined, unitNo: string | null | undefined): UtilTicks {
  const out: UtilTicks = { electric: false, aircond: false, dryer: false };
  const plan = buildingCode ? UTIL_DEFAULTS_BY_BUILDING[buildingCode.trim().toUpperCase()] : undefined;
  if (!plan) return out;
  const unit = unitNo ? normUnitNo(unitNo) : "";
  for (const k of Object.keys(out) as (keyof UtilTicks)[]) {
    if (plan.ticks[k] && !(unit && plan.except?.[k]?.includes(unit))) out[k] = true;
  }
  return out;
}
