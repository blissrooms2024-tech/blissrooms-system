/**
 * 身份 — docs/RULES.md 第 16 条. Every account has one main role (Boss / Admin / Agent / 租客 /
 * Worker). An Admin can also be ticked 「也是 Boss」(a shareholder: Boss-only things on top of
 * Admin's work) and 「也做 Agent」(can be a contract's 负责 Agent and earn commission) — so
 * Lai Yi Xuan and Tan Phui Yian are Admin + 也是 Boss + 也做 Agent.
 *
 * Every Boss-only check uses isBossUser, every agent list isAgentUser / AGENT_USERS_WHERE
 * (lib/agents) — never `role === "BOSS"` or `role: "AGENT"` on their own.
 */
export { AGENT_USERS_WHERE, isAgentUser } from "./agents";

type Who = { role: string; alsoBoss?: boolean | null; alsoAgent?: boolean | null };

/** A Boss, or an Admin ticked 「也是 Boss」— the shareholders. */
export function isBossUser(u: Who): boolean {
  return u.role === "BOSS" || (u.role === "ADMIN" && u.alsoBoss === true);
}

/** Bosses for a database query (the same people isBossUser says yes to). */
export const BOSS_USERS_WHERE = {
  OR: [{ role: "BOSS" as const }, { role: "ADMIN" as const, alsoBoss: true }],
};

/** Every role an account has, for showing next to a name: ["Admin", "Boss", "Agent"]. */
export function roleNames(u: Who, labels: Record<string, string>): string[] {
  const out = [labels[u.role] ?? u.role];
  if (u.role === "ADMIN" && u.alsoBoss) out.push(labels.BOSS ?? "Boss");
  if (u.role === "ADMIN" && u.alsoAgent) out.push(labels.AGENT ?? "Agent");
  return out;
}
