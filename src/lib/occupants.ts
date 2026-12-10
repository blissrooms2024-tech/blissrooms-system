/** 几个人住 — docs/RULES.md 第 22 条. One set of rules for the new-contract form, the tenant's
 * one-time answer and the Admin's later changes. */

export const OCCUPANTS_MIN = 1;
export const OCCUPANTS_MAX = 10;
/** What the pickers offer. */
export const OCCUPANT_CHOICES = [1, 2, 3, 4, 5, 6] as const;

/** null = fine; otherwise why the number can't be used. Blank is an error: no default, so it is
 * never left at 1 by accident. */
export function occupantsError(v: unknown): string | null {
  if (v === "" || v == null) return "请选几个人住";
  const n = Number(v);
  if (!Number.isInteger(n) || n < OCCUPANTS_MIN || n > OCCUPANTS_MAX) return `人数要是 ${OCCUPANTS_MIN} 到 ${OCCUPANTS_MAX}`;
  return null;
}

/** Contract statuses where the tenant can see the contract and lives (or is about to live) there. */
export const OCCUPANTS_ASK_STATUSES = ["PENDING_SIGN", "ACTIVE", "EXPIRING"] as const;
const LIVE = new Set<string>(OCCUPANTS_ASK_STATUSES);

/** The tenant still has to tell us how many people live in the room: a room contract (not
 * 只租车位), still live, and nobody has confirmed the number yet. */
export function occupantsNeeded(c: { occupantsConfirmedAt: Date | string | null; status: string; isCarpark?: boolean | null }): boolean {
  return !c.occupantsConfirmedAt && !c.isCarpark && LIVE.has(c.status);
}

/** Who may set the number: Admin always; the contract's own tenant only once (until confirmed). */
export function canSetOccupants(role: string, isOwnTenant: boolean, confirmed: boolean): boolean {
  if (role === "ADMIN") return true;
  return isOwnTenant && !confirmed;
}
