/**
 * 谁可以当合同的「负责 Agent」（签 Agent 那栏、拿佣金、进销售排行）— docs/RULES.md 第 6 条。
 * Agent 本身，或打勾「也做 Agent」的 Admin。所有 Agent 名单都用这里，不要自己写 role: "AGENT"。
 */
export const AGENT_USERS_WHERE = {
  OR: [{ role: "AGENT" as const }, { role: "ADMIN" as const, alsoAgent: true }],
};

export function isAgentUser(u: { role: string; alsoAgent?: boolean | null }): boolean {
  return u.role === "AGENT" || (u.role === "ADMIN" && u.alsoAgent === true);
}
