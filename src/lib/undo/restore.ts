import { prisma, prismaBase } from "@/lib/prisma";
import { delegateOf, fingerprint, rowData, sameAsStored, type Row, type StoredChange } from "./journal";
import { MODEL_ORDER, pkOf } from "./schemaInfo";

/** ok: message says what was put back, e.g. 已改回「PY-0189 已批准」之前的样子. */
export type RestoreResult = { ok: true; message: string; summary: string } | { ok: false; message: string; status: number };

type Writer = {
  create(a: unknown): Promise<unknown>;
  update(a: unknown): Promise<unknown>;
  delete(a: unknown): Promise<unknown>;
};
const writerOf = (tx: unknown, model: string) =>
  (tx as Record<string, Writer>)[model.charAt(0).toLowerCase() + model.slice(1)];

/** Who may put a journal back: Boss / Admin any time; whoever made the change, for a couple of
 * minutes (the「撤回」after a delete). */
export function mayRestore(user: { sub: string; role: string }, j: { userId: string | null; createdAt: Date }) {
  if (user.role === "BOSS" || user.role === "ADMIN") return true;
  return j.userId === user.sub && Date.now() - j.createdAt.getTime() < 2 * 60_000;
}

/**
 * Puts back what one journalled change did: deleted rows come back, changed fields go back to
 * what they were, created rows are taken away — all in one transaction. Refused (nothing
 * touched) if any of those rows has been changed again since, so a restore never overwrites
 * later work. The restore itself runs inside the request's own journal, so it can be put back
 * too (「恢复」 of a 恢复 = redo).
 */
export async function restoreJournal(id: string, actorName: string): Promise<RestoreResult> {
  const j = await prismaBase.undoJournal.findUnique({ where: { id } });
  if (!j) return { ok: false, status: 404, message: "找不到这个改动的记录（超过 90 天的不会保留）" };
  if (j.undoneAt) return { ok: false, status: 409, message: `这个已经恢复过了（${j.undoneBy ?? ""}）` };
  if (j.partial) return { ok: false, status: 409, message: "这个动作有些改动系统没办法完整记下，不能自动恢复，请手动改回去" };

  const changes = j.changes as unknown as StoredChange[];
  const conflicts: string[] = [];
  const stillThere = new Set<StoredChange>();
  for (const c of changes) {
    const now = (await delegateOf(prismaBase, c.model).findUnique({ where: { [pkOf(c.model)]: c.key } })) as Row | null;
    if (c.op === "create") {
      if (now && fingerprint(now) !== c.after) conflicts.push(`${c.label} 之后又被改过`);
      if (now) stillThere.add(c);
    } else if (c.op === "update") {
      if (!now) conflicts.push(`${c.label} 已经被删除了`);
      else if (Object.keys(c.after).some((f) => !sameAsStored(now[f], c.after[f]))) conflicts.push(`${c.label} 之后又被改过`);
    } else if (now) {
      conflicts.push(`${c.label} 已经在了`);
    }
  }
  if (conflicts.length) {
    const list = [...new Set(conflicts)];
    return {
      ok: false,
      status: 409,
      message: `不能自动恢复：${list.slice(0, 3).join("、")}${list.length > 3 ? ` 等 ${list.length} 笔` : ""}。为了不盖掉之后的改动，请手动改回去。`,
    };
  }

  const rank = (m: string) => {
    const i = MODEL_ORDER.indexOf(m);
    return i < 0 ? MODEL_ORDER.length : i;
  };
  const deleted = changes.filter((c) => c.op === "delete").sort((a, b) => rank(a.model) - rank(b.model));
  const updated = changes.filter((c) => c.op === "update");
  const created = changes.filter((c) => c.op === "create" && stillThere.has(c)).sort((a, b) => rank(b.model) - rank(a.model));

  try {
    await prisma.$transaction(
      async (tx) => {
        // Parents before children; then fields back (their links may point at rows just put
        // back); then rows this change created, children before parents.
        for (const c of deleted) if (c.op === "delete") await writerOf(tx, c.model).create({ data: rowData(c.model, c.before) });
        for (const c of updated)
          if (c.op === "update") await writerOf(tx, c.model).update({ where: { [pkOf(c.model)]: c.key }, data: rowData(c.model, c.before) });
        for (const c of created) await writerOf(tx, c.model).delete({ where: { [pkOf(c.model)]: c.key } });
      },
      { timeout: 30_000, maxWait: 10_000 }
    );
  } catch (e) {
    console.error("[undo] restore failed", id, e);
    return { ok: false, status: 409, message: "恢复不了：资料之间对不上（可能有相关的资料被改过或删了），什么都没有改。" };
  }

  await prismaBase.undoJournal.update({ where: { id }, data: { undoneAt: new Date(), undoneBy: actorName } });
  const log = await prismaBase.activityLog.findFirst({ where: { undoId: id }, select: { summary: true } });
  const summary = log?.summary ?? `${changes.length} 笔资料`;
  return { ok: true, summary, message: `✅ 已改回「${summary}」之前的样子` };
}

/** Approving a slip only flips it to Paid — so one approved before the journal existed can still
 * be put back to 待审核, if nothing has happened to it since. */
export async function restoreOldApproval(log: { id: string; path: string; createdAt: Date }, actorName: string): Promise<RestoreResult> {
  const m = /^\/api\/payments\/([^/]+)\/approve$/.exec(log.path);
  if (!m) {
    return { ok: false, status: 409, message: "这个动作是在「恢复」功能上线之前做的，系统没有记下改了什么，不能自动恢复" };
  }
  const p = await prismaBase.payment.findUnique({ where: { id: m[1] } });
  if (!p) return { ok: false, status: 404, message: "找不到这笔交易单了（可能已经删除）" };
  const sameApproval = p.status === "Paid" && p.reviewedAt && Math.abs(p.reviewedAt.getTime() - log.createdAt.getTime()) < 5 * 60_000;
  if (!sameApproval) return { ok: false, status: 409, message: `${p.paymentCode} 之后又被改过了，不能自动恢复` };

  await prisma.payment.update({
    where: { id: p.id },
    data: { status: "PENDING_REVIEW", reviewedBy: null, reviewedAt: null, reviewNote: null },
  });
  // Remember it was put back, so the button doesn't show again.
  const j = await prismaBase.undoJournal.create({
    data: {
      userId: null,
      userName: actorName,
      method: "POST",
      path: log.path,
      changes: [],
      undoneAt: new Date(),
      undoneBy: actorName,
    },
  });
  await prismaBase.activityLog.update({ where: { id: log.id }, data: { undoId: j.id } });
  return { ok: true, summary: `${p.paymentCode} 已批准`, message: `✅ ${p.paymentCode} 已改回「待审核」` };
}
