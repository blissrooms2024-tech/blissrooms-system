/**
 * 出钱的编号 — ECF 报销付款单（docs/RULES.md 第 17 条）、MNT 维修工钱付款单（第 31 条）、ACC 佣金
 * Receipt（第 6 条）: prefix + 年 2 位 + 月 2 位 + 那个月第几张 2 位. The pay page shows the number
 * before paying, so it can go in the bank transfer reference and be matched later (对账); the
 * payment then takes exactly that number (Chloe 12/12/2026). Pure — the pages use it too.
 */

/** The 第几张 in a number of this month: ("ECF261203", "ECF2612") → 3. Null = not this month's. */
export function seqOfPayCode(code: string | null | undefined, prefix: string): number | null {
  if (!code || !code.startsWith(prefix)) return null;
  const rest = code.slice(prefix.length);
  if (!/^\d{2,}$/.test(rest)) return null;
  const n = Number(rest);
  return n > 0 ? n : null;
}
