import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { CASCADES, JSON_FIELDS, NOT_JOURNALLED, SET_NULLS, pkOf } from "./schemaInfo";

/**
 * The undo journal: while a request runs inside journalStore.run(), every database write it makes
 * is noted — the row as it was before the request first touched it. When the request succeeds,
 * saveJournal() compares those rows with how they are now and stores the difference
 * (UndoJournal), so restoreJournal() can put them back later: 活动记录「恢复」, and the
 * 10-second「撤回」after a delete.
 *
 * Wired in two places only: the Prisma client (withJournal, src/lib/prisma.ts) and withActivity
 * (src/lib/activity.ts), so every API route that changes data is covered without touching it.
 */

export type Row = Record<string, unknown>;

interface Noted {
  model: string;
  key: string;
  /** The row before this request first touched it; null if the request created it. */
  before: Row | null;
}

export interface JournalContext {
  noted: Noted[];
  seen: Set<string>;
  /** Something changed that the journal can't see (or chose not to copy) — not restorable. */
  partial: boolean;
}

export const journalStore = new AsyncLocalStorage<JournalContext>();
export const newJournal = (): JournalContext => ({ noted: [], seen: new Set(), partial: false });
/** The open interactive transaction, so "before" is read inside it (same view, no second
 * connection waiting on the first). */
const txStore = new AsyncLocalStorage<unknown>();

/** One change as stored in UndoJournal.changes. */
export type StoredChange =
  | { model: string; key: string; label: string; op: "create"; after: string }
  | { model: string; key: string; label: string; op: "update"; before: Row; after: Row }
  | { model: string; key: string; label: string; op: "delete"; before: Row };

const WRITE_OPS = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
]);
/** Relation writes inside data — rows the journal wouldn't see. ("set" is also a plain scalar update.) */
const NESTED_KEYS = new Set(["create", "createMany", "connectOrCreate", "connect", "disconnect", "upsert", "update", "updateMany", "delete", "deleteMany"]);
/** More rows than this in one updateMany / deleteMany isn't copied (marked not restorable). */
const MAX_ROWS = 500;

type Delegate = {
  findUnique(a: unknown): Promise<Row | null>;
  findMany(a: unknown): Promise<Row[]>;
};
export const delegateOf = <T>(client: T, model: string) =>
  (client as unknown as Record<string, unknown>)[model.charAt(0).toLowerCase() + model.slice(1)] as Delegate;

function hasNestedWrite(data: unknown): boolean {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  return Object.values(data as Row).some(
    (v) =>
      v !== null &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      !(v instanceof Date) &&
      !Prisma.Decimal.isDecimal(v) &&
      Object.keys(v as Row).some((k) => NESTED_KEYS.has(k))
  );
}

function note(ctx: JournalContext, model: string, key: unknown, before: Row | null) {
  const k = `${model}:${String(key)}`;
  if (ctx.seen.has(k)) return; // the first "before" is the one that counts
  ctx.seen.add(k);
  ctx.noted.push({ model, key: String(key), before });
}

/** Rows the database deletes or empties along with these ones (onDelete Cascade / SetNull). */
async function noteDependents(reader: unknown, ctx: JournalContext, model: string, keys: unknown[]) {
  for (const { model: child, fk } of CASCADES[model] ?? []) {
    const rows = await delegateOf(reader, child).findMany({ where: { [fk]: { in: keys } } });
    if (!rows.length) continue;
    await noteDependents(reader, ctx, child, rows.map((r) => r[pkOf(child)]));
    for (const r of rows) note(ctx, child, r[pkOf(child)], r);
  }
  for (const { model: child, fk } of SET_NULLS[model] ?? []) {
    const rows = await delegateOf(reader, child).findMany({ where: { [fk]: { in: keys } } });
    for (const r of rows) note(ctx, child, r[pkOf(child)], r);
  }
}

/** Makes sure a write returns its row's key (taken back off if the caller didn't ask for it). */
function withKey(args: Row, pk: string): { args: Row; added: boolean } {
  const select = args.select as Row | undefined;
  if (!select || select[pk]) return { args, added: false };
  return { args: { ...args, select: { ...select, [pk]: true } }, added: true };
}

async function journalled(
  base: PrismaClient,
  ctx: JournalContext,
  model: string,
  operation: string,
  args: Row,
  query: (a: Row) => Promise<unknown>
): Promise<unknown> {
  const pk = pkOf(model);
  const reader = txStore.getStore() ?? base;
  const d = delegateOf(reader, model);
  switch (operation) {
    case "create": {
      if (hasNestedWrite(args.data)) ctx.partial = true;
      const w = withKey(args, pk);
      const res = (await query(w.args)) as Row;
      note(ctx, model, res[pk], null);
      if (w.added) delete res[pk];
      return res;
    }
    case "update":
    case "upsert":
    case "delete": {
      if (hasNestedWrite(args.data) || hasNestedWrite(args.create) || hasNestedWrite(args.update)) ctx.partial = true;
      const before = await d.findUnique({ where: args.where });
      if (before && operation === "delete") await noteDependents(reader, ctx, model, [before[pk]]);
      if (before) note(ctx, model, before[pk], before);
      const w = withKey(args, pk);
      const res = (await query(w.args)) as Row | null;
      if (!before && res) note(ctx, model, res[pk], null); // upsert that created the row
      if (w.added && res) delete res[pk];
      return res;
    }
    case "updateMany":
    case "updateManyAndReturn":
    case "deleteMany": {
      if (hasNestedWrite(args.data)) ctx.partial = true;
      const rows = await d.findMany({ where: args.where, take: MAX_ROWS + 1 });
      if (rows.length > MAX_ROWS) ctx.partial = true;
      else {
        if (operation === "deleteMany" && rows.length) await noteDependents(reader, ctx, model, rows.map((r) => r[pk]));
        for (const r of rows) note(ctx, model, r[pk], r);
      }
      return query(args);
    }
    default:
      // createMany: the new rows' keys never come back — not restorable.
      ctx.partial = true;
      return query(args);
  }
}

/** The Prisma client with the journal hooked in. Outside a journalled request it does nothing. */
export function withJournal(base: PrismaClient) {
  const client = base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const ctx = journalStore.getStore();
          if (!ctx || !WRITE_OPS.has(operation) || NOT_JOURNALLED.has(model)) return query(args);
          return journalled(base, ctx, model, operation, args as Row, query as (a: Row) => Promise<unknown>);
        },
      },
    },
  });
  // An interactive transaction's own client is remembered for the hook above.
  return new Proxy(client, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (prop !== "$transaction" || typeof v !== "function") return v;
      return (arg: unknown, opts?: unknown) =>
        typeof arg === "function"
          ? v.call(target, (tx: unknown) => txStore.run(tx, () => (arg as (t: unknown) => unknown)(tx)), opts)
          : v.call(target, arg, opts);
    },
  });
}

// ── Stored form ────────────────────────────────────────────────────────────────────────────────

/** A value as JSON: dates and decimals tagged, so they come back as what they were. */
export function toStored(v: unknown): unknown {
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Prisma.Decimal.isDecimal(v)) return { $dec: (v as Prisma.Decimal).toString() };
  if (typeof v === "bigint") return { $big: v.toString() };
  return v;
}
export function fromStored(model: string, field: string, v: unknown): unknown {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Row;
    if (typeof o.$date === "string" && Object.keys(o).length === 1) return new Date(o.$date);
    if (typeof o.$dec === "string" && Object.keys(o).length === 1) return o.$dec;
    if (typeof o.$big === "string" && Object.keys(o).length === 1) return BigInt(o.$big);
  }
  if (v === null && JSON_FIELDS[model]?.includes(field)) return Prisma.DbNull;
  return v;
}
export const storeRow = (r: Row): Row => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, toStored(v)]));
export const rowData = (model: string, r: Row): Row =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k, fromStored(model, k, v)]));

const same = (a: unknown, b: unknown) => JSON.stringify(toStored(a)) === JSON.stringify(toStored(b));
export function fingerprint(r: Row): string {
  const keys = Object.keys(r).sort();
  return createHash("sha256")
    .update(JSON.stringify(keys.map((k) => [k, toStored(r[k])])))
    .digest("hex")
    .slice(0, 32);
}

/** A human handle for a row: its code (CT-0012, PY-0105 …) if it has one. */
export function labelOf(model: string, r: Row | null, key: string): string {
  if (r) {
    for (const [k, v] of Object.entries(r)) if (/[cC]ode$/.test(k) && typeof v === "string" && v) return v;
  }
  return `${model} ${key.slice(0, 8)}`;
}

/** What the noted rows look like now, against how they were: the changes to store. */
export async function collectChanges(base: PrismaClient, ctx: JournalContext): Promise<StoredChange[]> {
  const out: StoredChange[] = [];
  for (const n of ctx.noted) {
    const now = await delegateOf(base, n.model).findUnique({ where: { [pkOf(n.model)]: n.key } });
    if (!n.before && now) {
      out.push({ model: n.model, key: n.key, label: labelOf(n.model, now, n.key), op: "create", after: fingerprint(now) });
    } else if (n.before && !now) {
      out.push({ model: n.model, key: n.key, label: labelOf(n.model, n.before, n.key), op: "delete", before: storeRow(n.before) });
    } else if (n.before && now) {
      const fields = Object.keys(now).filter((f) => !same(n.before![f], now[f]));
      if (!fields.length) continue;
      out.push({
        model: n.model,
        key: n.key,
        label: labelOf(n.model, now, n.key),
        op: "update",
        before: Object.fromEntries(fields.map((f) => [f, toStored(n.before![f])])),
        after: Object.fromEntries(fields.map((f) => [f, toStored(now[f])])),
      });
    }
  }
  return out;
}

/** Same value as stored? (for spotting a later change before restoring) */
export const sameAsStored = (current: unknown, stored: unknown) => JSON.stringify(toStored(current)) === JSON.stringify(stored);
