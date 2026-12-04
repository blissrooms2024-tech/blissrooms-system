/**
 * 谁可以当合同的「负责 Agent」（签 Agent 那栏、拿佣金、进销售排行）— docs/RULES.md 第 6、16 条。
 * 账号有 Agent 这个身份的人（不管他现在用哪个身份登入）。所有 Agent 名单都用这里，不要自己写 role: "AGENT"。
 */
export const AGENT_USERS_WHERE = { roles: { has: "AGENT" as const } };

export function isAgentUser(u: { role: string; roles?: readonly string[] | null }): boolean {
  const list = u.roles && u.roles.length ? u.roles : [u.role];
  return list.includes("AGENT");
}
