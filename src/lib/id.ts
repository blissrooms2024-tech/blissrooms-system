import { prisma } from "@/lib/prisma";

/**
 * Atomically allocates the next sequence number for `prefix` and formats it
 * the same way the original Apps Script `newId()` did: PREFIX-0001.
 */
export async function newId(prefix: string, db: Pick<typeof prisma, "counter"> = prisma): Promise<string> {
  // `db` = an open transaction's client, so a code handed out inside one doesn't wait on a second
  // connection.
  const counter = await db.counter.upsert({
    where: { prefix },
    create: { prefix, seq: 1 },
    update: { seq: { increment: 1 } },
  });
  return `${prefix}-${String(counter.seq).padStart(4, "0")}`;
}
