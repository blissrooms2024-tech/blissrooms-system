import type { UtilityKind } from "@/lib/utilitySplit";

/** Which contract tick means "this tenant pays that usage charge" (合约第 27 条). */
export const CONTRACT_UTIL_FLAG = {
  ELECTRIC: "utilElectric",
  LAUNDRY: "utilDryer",
  AC: "utilAircond",
} as const satisfies Record<UtilityKind, string>;

/**
 * 新合同的水电勾选默认值 — 跟单位走 (docs/RULES.md 第 17 条)：单位有洗衣烘干电表 → 烘干机默认勾
 * （租客要付）。电费、冷气还是由 Agent 自己勾。Agent 还是可以改。
 */
export function contractUtilDefaults(unitMeterKinds: readonly string[]) {
  return { electric: false, aircond: false, dryer: unitMeterKinds.includes("LAUNDRY") };
}
