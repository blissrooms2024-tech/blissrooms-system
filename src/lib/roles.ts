/**
 * 身份 — docs/RULES.md 第 16 条. One account can have several identities (Boss / Admin / Agent /
 * 会计 Accountant / 租客 / Worker / 采购员 / 装修部: `User.roles`). After signing in it picks one and works only as that one — the
 * session's `role` — and can switch at any time (顶部 or 更多 → 切换身份). Admin sets them.
 *
 *  - What the person can do right now: their session's `role` (`isBossUser(session)` = working
 *    as Boss). Never look at their other identities for that.
 *  - Who has an identity at all (email every Boss, the Agent pick-list, can this person be a
 *    contract's 负责 Agent): `hasRole` / `BOSS_USERS_WHERE` / `AGENT_USERS_WHERE` / `usersWithRole`.
 */
export { AGENT_USERS_WHERE, isAgentUser } from "./agents";

export const ALL_ROLES = ["BOSS", "ADMIN", "ACCOUNTANT", "AGENT", "TENANT", "WORKER", "PURCHASER", "RENOVATION"] as const;
export type AppRole = (typeof ALL_ROLES)[number];

/** Every identity an account has. Accounts saved before 多重身份 only have `role`. */
export function rolesOf(u: { role: string; roles?: readonly string[] | null }): AppRole[] {
  const list = u.roles && u.roles.length ? u.roles : [u.role];
  return ALL_ROLES.filter((r) => list.includes(r));
}

export function hasRole(u: { role: string; roles?: readonly string[] | null }, role: AppRole): boolean {
  return rolesOf(u).includes(role);
}

/** Working as Boss right now (the identity picked after signing in) — the shareholders' powers:
 * approve and pay 报销, the Boss summaries. Pass the session user. */
export function isBossUser(u: { role: string }): boolean {
  return u.role === "BOSS";
}

/** A database query for accounts that have this identity (whatever they're working as now). */
export function usersWithRole(role: AppRole) {
  return { roles: { has: role } };
}

/** Accounts that have the Boss identity — the shareholders. */
export const BOSS_USERS_WHERE = usersWithRole("BOSS");

/** Tidy a list of identities for saving: known ones only, in the usual order, the main one
 * (`role`) first. Returns null when the list is empty. */
export function normaliseRoles(list: readonly string[], main?: string): { role: AppRole; roles: AppRole[] } | null {
  const roles = ALL_ROLES.filter((r) => list.includes(r));
  if (!roles.length) return null;
  const role = main && roles.includes(main as AppRole) ? (main as AppRole) : roles[0];
  return { role, roles: [role, ...roles.filter((r) => r !== role)] };
}

/** Every identity an account has, for showing next to a name: ["Admin", "Boss", "Agent"]. */
export function roleNames(u: { role: string; roles?: readonly string[] | null }, labels: Record<string, string>): string[] {
  return rolesOf(u).map((r) => labels[r] ?? r);
}
