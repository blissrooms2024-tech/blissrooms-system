/**
 * 新单位进度 — docs/RULES.md 第 23 条. A new unit goes through fixed steps before it's rented
 * out; 装修部 (and Boss / Admin) tick each one with the date, who and an optional note / photos.
 * While the sheet is open the unit's status is 装修中 (SETUP_STATUS — Agents don't see it); ticking
 * the last step, 开放出租, closes the sheet and puts the unit back to Active.
 * Pure functions only (no database), so tests/rules.test.ts can lock every rule.
 */
import { SETUP_STATUS, TEST_STATUS } from "./unitStatus";

export const SETUP_STEPS = [
  { key: "KEYS", zh: "拿钥匙 / 交接", en: "Keys & handover" },
  { key: "RENOVATE", zh: "装修 / 维修", en: "Renovation & repairs" },
  { key: "FURNISH", zh: "家具电器", en: "Furniture & appliances" },
  { key: "CLEAN", zh: "清洁", en: "Cleaning" },
  { key: "PHOTO", zh: "拍照", en: "Photos" },
  { key: "OPEN", zh: "开放出租", en: "Open for rent" },
] as const;

export type SetupStepKey = (typeof SETUP_STEPS)[number]["key"];
export const SETUP_STEP_KEYS: readonly SetupStepKey[] = SETUP_STEPS.map(
  (s) => s.key,
);
export const LAST_STEP: SetupStepKey = "OPEN";
export const MAX_STEP_PHOTOS = 6;

export type SetupStatus = "IN_PROGRESS" | "DONE";

export interface SetupStep {
  key: SetupStepKey;
  /** ISO time it was ticked; null = not done yet. */
  doneAt: string | null;
  doneByName: string | null;
  note: string | null;
  photos: string[];
}

/** Who opens a sheet and ticks the steps: 装修部, Boss, Admin. */
export function canManageSetups(user: { role: string } | null): boolean {
  return !!user && ["BOSS", "ADMIN", "RENOVATION"].includes(user.role);
}

/** Who looks at the sheets: the above and 采购员 (to see what each unit still needs). */
export function canSeeSetups(user: { role: string } | null): boolean {
  return canManageSetups(user) || user?.role === "PURCHASER";
}

/** The stored steps in the fixed order, with any missing step added as not done. */
export function normaliseSteps(raw: unknown): SetupStep[] {
  const list = Array.isArray(raw) ? (raw as Partial<SetupStep>[]) : [];
  return SETUP_STEP_KEYS.map((key) => {
    const s = list.find((x) => x && x.key === key);
    return {
      key,
      doneAt: s?.doneAt ?? null,
      doneByName: s?.doneByName ?? null,
      note: s?.note ?? null,
      photos: Array.isArray(s?.photos)
        ? s.photos.filter((p): p is string => typeof p === "string")
        : [],
    };
  });
}

export function setupProgress(steps: SetupStep[]): {
  done: number;
  total: number;
} {
  return { done: steps.filter((s) => s.doneAt).length, total: steps.length };
}

/** The first step not done yet (what the unit is waiting for), or null when all are. */
export function currentStep(steps: SetupStep[]): SetupStep | null {
  return steps.find((s) => !s.doneAt) ?? null;
}

/**
 * Why a step can't be ticked now (null = it can). Steps go in any order, except 开放出租: every
 * other step first, and the unit must have at least one room (an Agent needs a room to rent).
 */
export function tickError(
  steps: SetupStep[],
  key: SetupStepKey,
  roomCount: number,
): string | null {
  const step = steps.find((s) => s.key === key);
  if (!step) return "没有这个步骤";
  if (step.doneAt) return "这一步已经打勾了";
  if (key === LAST_STEP) {
    const left = steps.filter((s) => s.key !== LAST_STEP && !s.doneAt);
    if (left.length)
      return `还有 ${left.length} 步没做完（${left.map(stepName).join("、")}），不能开放出租`;
    if (roomCount < 1)
      return "这个单位还没有房间，先在「楼盘」加房间才能开放出租";
  }
  return null;
}

/** Why a tick can't be taken back (null = it can): once 开放出租 is ticked, take that back first. */
export function untickError(
  steps: SetupStep[],
  key: SetupStepKey,
): string | null {
  const step = steps.find((s) => s.key === key);
  if (!step) return "没有这个步骤";
  if (!step.doneAt) return "这一步还没打勾";
  if (key !== LAST_STEP && steps.find((s) => s.key === LAST_STEP)?.doneAt)
    return "已经开放出租了，要先取消「开放出租」";
  return null;
}

/** The sheet's status from its steps: DONE once 开放出租 is ticked. */
export function setupStatusOf(steps: SetupStep[]): SetupStatus {
  return steps.find((s) => s.key === LAST_STEP)?.doneAt
    ? "DONE"
    : "IN_PROGRESS";
}

/** The unit's status to go with the sheet: 装修中 while in progress, Active once open. */
export function unitStatusFor(status: SetupStatus): string {
  return status === "DONE" ? "Active" : SETUP_STATUS;
}

/**
 * Why a sheet can't be opened for this unit (null = it can): only one open sheet per unit; not a
 * test or 停用 unit; and no tenancy in it — a unit with a tenant isn't a new unit.
 */
export function startError(unit: {
  status: string | null;
  openSetups: number;
  liveContracts: number;
}): string | null {
  if (unit.openSetups > 0) return "这个单位已经有进行中的进度表";
  if (unit.status === TEST_STATUS) return "测试单位不用进度表";
  if (unit.status === "Inactive") return "这个单位已经停用";
  if (unit.liveContracts > 0) return "这个单位还有合同（租客），不是新单位";
  return null;
}

/** Past the 预计开放 date and still not open. `today` is the Malaysian date, YYYY-MM-DD. */
export function isSetupLate(
  s: { status: string; targetDate: string | null },
  today: string,
): boolean {
  return (
    s.status !== "DONE" && !!s.targetDate && s.targetDate.slice(0, 10) < today
  );
}

export function stepName(s: { key: string }): string {
  return SETUP_STEPS.find((x) => x.key === s.key)?.zh ?? s.key;
}
