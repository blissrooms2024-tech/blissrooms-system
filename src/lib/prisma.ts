import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { withJournal } from "@/lib/undo/journal";

function createClients() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const base = new PrismaClient({ adapter });
  return { base, client: withJournal(base) };
}

declare global {
  var __prismaClients: ReturnType<typeof createClients> | undefined;
}

const clients = globalThis.__prismaClients ?? createClients();

if (process.env.NODE_ENV !== "production") {
  globalThis.__prismaClients = clients;
}

/** The database. Writes made during an API request are noted in the undo journal
 * (src/lib/undo/journal.ts), so 活动记录 can put them back. */
export const prisma = clients.client;
/** The same database without the journal — only for the journal's own reads and writes. */
export const prismaBase = clients.base;
