/**
 * 规则锁 — 活动记录「恢复」和删除后 10 秒「撤回」用的资料（src/lib/undo）。
 * 资料库的关系（谁删了会连带删谁）改了，这里会提醒要一起改 src/lib/undo/schemaInfo.ts。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CASCADES, SET_NULLS, MODEL_ORDER, JSON_FIELDS, PRIMARY_KEYS, NOT_JOURNALLED } from "@/lib/undo/schemaInfo";
import { toStored, fromStored, fingerprint, storeRow, rowData } from "@/lib/undo/journal";

const root = join(__dirname, "..");
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map((m) => ({ name: m[1], body: m[2] }));

/** The database's foreign keys as they stand after every migration. */
function foreignKeys() {
  const fks = new Map<string, { child: string; fk: string; parent: string; action: string }>();
  const dir = join(root, "prisma/migrations");
  for (const m of readdirSync(dir).filter((d) => /^\d/.test(d)).sort()) {
    const sql = readFileSync(join(dir, m, "migration.sql"), "utf8");
    for (const d of sql.matchAll(/ALTER TABLE "(\w+)" DROP CONSTRAINT "(\w+)"/g)) fks.delete(d[2]);
    for (const a of sql.matchAll(/ALTER TABLE "(\w+)" ADD CONSTRAINT "(\w+)" FOREIGN KEY \("(\w+)"\) REFERENCES "(\w+)"\("\w+"\) ON DELETE (CASCADE|SET NULL|RESTRICT|NO ACTION)/g)) {
      fks.set(a[2], { child: a[1], fk: a[3], parent: a[4], action: a[5] });
    }
  }
  return [...fks.values()];
}

const pairs = (m: Record<string, readonly { model: string; fk: string }[]>) =>
  Object.entries(m)
    .flatMap(([parent, list]) => list.map((c) => `${c.model}.${c.fk} → ${parent}`))
    .sort();

test("连带删除 / 清空的关系跟资料库一样", () => {
  const fks = foreignKeys();
  const want = (action: string) => fks.filter((f) => f.action === action).map((f) => `${f.child}.${f.fk} → ${f.parent}`).sort();
  assert.deepEqual(pairs(CASCADES), want("CASCADE"));
  assert.deepEqual(pairs(SET_NULLS), want("SET NULL"));
});

test("放回资料的顺序：被指向的先放", () => {
  const all = models.map((m) => m.name).filter((n) => !NOT_JOURNALLED.has(n));
  assert.deepEqual([...MODEL_ORDER].sort(), [...all].sort(), "MODEL_ORDER 要包含每个 model");
  for (const f of foreignKeys()) {
    if (NOT_JOURNALLED.has(f.child) || NOT_JOURNALLED.has(f.parent)) continue;
    assert.ok(MODEL_ORDER.indexOf(f.parent) < MODEL_ORDER.indexOf(f.child), `${f.parent} 要排在 ${f.child} 前面`);
  }
});

test("Json 栏位、主键跟 schema 一样", () => {
  const json: Record<string, string[]> = {};
  const pk: Record<string, string> = {};
  for (const m of models) {
    const fields = m.body.split("\n").map((l) => l.trim().split(/\s+/));
    const j = fields.filter((f) => /^Json\??$/.test(f[1] ?? "")).map((f) => f[0]);
    if (j.length && !NOT_JOURNALLED.has(m.name)) json[m.name] = j;
    const id = m.body.split("\n").find((l) => /@id\b/.test(l))?.trim().split(/\s+/)[0];
    if (id && id !== "id") pk[m.name] = id;
  }
  assert.deepEqual(Object.fromEntries(Object.entries(JSON_FIELDS).map(([k, v]) => [k, [...v]])), json);
  assert.deepEqual(PRIMARY_KEYS, pk);
});

test("存起来再拿出来，资料不变", () => {
  const row = { id: "x", at: new Date("2026-12-01T10:56:00.000Z"), amount: "800.00", n: 3, ok: true, none: null, photos: ["a.png"] };
  const back = rowData("Payment", JSON.parse(JSON.stringify(storeRow(row))));
  assert.equal((back.at as Date).toISOString(), "2026-12-01T10:56:00.000Z");
  assert.deepEqual({ ...back, at: null }, { ...row, at: null });
  assert.deepEqual(toStored(new Date("2026-01-01T00:00:00.000Z")), { $date: "2026-01-01T00:00:00.000Z" });
  assert.equal(fromStored("Room", "furniture", null) === null, false, "Json 栏位的空值要用 DbNull");
  assert.equal(fingerprint({ a: 1, b: 2 }), fingerprint({ b: 2, a: 1 }));
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
});
