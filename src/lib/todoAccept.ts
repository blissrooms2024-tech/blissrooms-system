/**
 * 待办「受理」 (docs/RULES.md 第 27 条, Chloe 12/12/2026): a to-do someone else gave you (Boss /
 * Admin, a meeting, a 每月重复) shows 「待受理」 until you press 受理 — ticking it done counts as
 * accepting too. Your own to-dos never need it. Handing it to someone else asks them again. Pure —
 * the pages use it too.
 */
export function needsAccept(t: { status: string; ownerId: string | null; createdById: string | null; acceptedAt: Date | string | null }): boolean {
  return t.status === "OPEN" && !!t.ownerId && t.createdById !== t.ownerId && !t.acceptedAt;
}
