import { prisma } from "@/lib/prisma";
import { seqOfPayCode } from "@/lib/payCode";

type CounterDb = Pick<typeof prisma, "counter">;

/**
 * 出钱的编号 (src/lib/payCode.ts): the pay page shows the next number of the month first (it goes in
 * the bank transfer reference), and recording the payment takes exactly that number. Same atomic
 * counter as `newId`; a number is never handed out twice, and an undone payment doesn't give its
 * number back (the counter isn't journalled).
 */

/** The number the next payment of this month will get — only a look, nothing is taken. */
export async function peekPayCodeSeq(prefix: string, db: CounterDb = prisma): Promise<number> {
  const c = await db.counter.findUnique({ where: { prefix } });
  return (c?.seq ?? 0) + 1;
}

/** Take number `want` (the one the pay page showed). Null = someone else took it first. Without
 *  `want` (an older page) the next free number is taken. */
export async function takePayCodeSeq(db: CounterDb, prefix: string, want?: number | null): Promise<number | null> {
  if (!want) {
    const c = await db.counter.upsert({ where: { prefix }, create: { prefix, seq: 1 }, update: { seq: { increment: 1 } } });
    return c.seq;
  }
  // First payment of the month: the counter starts at 0, then the number is taken like any other.
  await db.counter.upsert({ where: { prefix }, create: { prefix, seq: 0 }, update: {} });
  const r = await db.counter.updateMany({ where: { prefix, seq: want - 1 }, data: { seq: want } });
  return r.count === 1 ? want : null;
}

/** Why the number the page showed can't be used: it isn't this payment month's. Null = fine. */
export function shownPayCodeError(shown: string | null | undefined, prefix: string): string | null {
  if (!shown) return null;
  return seqOfPayCode(shown, prefix) ? null : `编号 ${shown} 跟付款日期的月份对不上，请关掉再打开，用新的编号`;
}

/** The message when someone else took the shown number first. */
export const payCodeTakenMessage = (shown: string) =>
  `编号 ${shown} 刚被别人先用了。请关掉再打开，拿新的编号；银行转账的 reference 也要改成新的`;

/** Take the number the page showed (or the next free one), formatted. */
export async function takePayCode(
  prefix: string,
  format: (seq: number) => string,
  shown?: string | null,
  db: CounterDb = prisma
): Promise<{ ok: true; code: string } | { ok: false; message: string; status: number }> {
  const bad = shownPayCodeError(shown, prefix);
  if (bad) return { ok: false, message: bad, status: 400 };
  const seq = await takePayCodeSeq(db, prefix, shown ? seqOfPayCode(shown, prefix) : null);
  if (!seq) return { ok: false, message: payCodeTakenMessage(shown!), status: 409 };
  return { ok: true, code: format(seq) };
}
