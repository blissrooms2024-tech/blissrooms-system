"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { IconAlert, IconCheck, IconPlus, IconTrash } from "@/components/icons";
import { fmtMoney } from "@/lib/format";
import { claimsTotal, MAX_CLAIMS_PER_BATCH } from "@/lib/claims";
import ClaimItemFields, {
  draftBody,
  draftHasContent,
  draftProblem,
  newDraft,
  useDupeLine,
  type ClaimDraft,
  type ClaimUnit,
  type SameAs,
} from "./ClaimItemFields";

export type { ClaimUnit } from "./ClaimItemFields";

export interface Person {
  userCode: string;
  name: string;
  isMe: boolean;
}

/** How one claim on the form went when sent. */
type Sent =
  | { s: "sending" }
  | { s: "done"; claimCode: string }
  | { s: "failed"; message: string }
  | { s: "dupe"; sameAs: SameAs[] }
  | { s: "missing"; message: string };

interface Saved {
  forUserCode: string;
  items: ClaimDraft[];
}

const draftKey = (me: string) => `bliss.claimDraft.${me}`;

/** The draft kept on this phone (several claims, not sent yet). */
export function loadDraft(me: string): Saved | null {
  try {
    const raw = localStorage.getItem(draftKey(me));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Saved;
    if (!Array.isArray(saved.items)) return null;
    const items = saved.items.map((d) => ({ ...newDraft(), ...d })).filter(draftHasContent);
    return items.length ? { forUserCode: saved.forUserCode ?? "", items } : null;
  } catch {
    return null;
  }
}

function saveDraft(me: string, saved: Saved) {
  try {
    const items = saved.items.filter(draftHasContent);
    if (items.length) localStorage.setItem(draftKey(me), JSON.stringify({ ...saved, items }));
    else localStorage.removeItem(draftKey(me));
  } catch {
    // Private browsing / storage full: the form still works, just without the draft.
  }
}

/** Take claims that already reached the system off the phone's draft — each draft claim's key is
 *  the clientKey it was sent with. A draft could be left behind when the form closed right after
 *  sending (Chloe 12/12/2026). Returns how many are still in the draft. */
export function pruneDraft(me: string, sentKeys: Set<string>): number {
  const saved = loadDraft(me);
  if (!saved) return 0;
  const items = saved.items.filter((d) => !sentKeys.has(d.key));
  if (items.length !== saved.items.length) saveDraft(me, { ...saved, items });
  return items.length;
}

/**
 * 提交报销 — one claim or several at once (一次提交多笔, docs/RULES.md 第 17 条). Each claim keeps
 * its own receipt, date, unit and category, and becomes its own claim code. Everything typed is
 * kept on the phone as a draft (closing the sheet or a dropped signal loses nothing); claims that
 * go through leave the form, ones that fail stay with the reason and can be sent again — and
 * sending one twice never makes two claims.
 */
export default function NewClaimSheet({
  me,
  units,
  canRead,
  people,
  showReason = false,
  onClose,
  onSubmitted,
}: {
  /** The signed-in user's id — the draft is kept per person on a shared phone. */
  me: string;
  units: ClaimUnit[];
  canRead: boolean;
  /** 代报: Boss / Admin can claim for these people. Empty = only for myself. */
  people: Person[];
  showReason?: boolean;
  onClose: () => void;
  /** Some claims went through (the sheet may stay open for ones that didn't). */
  onSubmitted: (allDone: boolean) => void;
}) {
  const { t } = useLanguage();
  const toast = useToast();
  const dupeLine = useDupeLine();

  const [restored] = useState(() => loadDraft(me));
  const [items, setItems] = useState<ClaimDraft[]>(() => restored?.items ?? [newDraft()]);
  const [forUserCode, setForUserCode] = useState(() => restored?.forUserCode ?? "");
  const [sent, setSent] = useState<Record<string, Sent>>({});
  const [busyKeys, setBusyKeys] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (restored) toast.success(t(`已恢复上次没提交的 ${restored.items.length} 笔`, `Restored ${restored.items.length} unsent claim(s)`));
    // once, on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the draft on the phone as it changes.
  useEffect(() => {
    const timer = setTimeout(() => saveDraft(me, { forUserCode, items }), 300);
    return () => clearTimeout(timer);
  }, [me, forUserCode, items]);

  const update = useCallback((key: string, fn: (prev: ClaimDraft) => ClaimDraft) => {
    setItems((list) => list.map((d) => (d.key === key ? fn(d) : d)));
    // Changing a claim clears its last error.
    setSent((s) => (s[key] && s[key].s !== "sending" ? Object.fromEntries(Object.entries(s).filter(([k]) => k !== key)) : s));
  }, []);

  const setBusy = useCallback((key: string, busy: boolean) => {
    setBusyKeys((prev) => {
      if (busy === prev.has(key)) return prev;
      const next = new Set(prev);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  function addItem() {
    if (items.length >= MAX_CLAIMS_PER_BATCH) return toast.warning(t(`一次最多 ${MAX_CLAIMS_PER_BATCH} 笔`, `Up to ${MAX_CLAIMS_PER_BATCH} at a time`));
    setItems((l) => [...l, newDraft()]);
    setTimeout(() => bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);
  }

  function removeItem(key: string) {
    setBusy(key, false);
    setItems((l) => (l.length === 1 ? [newDraft()] : l.filter((d) => d.key !== key)));
  }

  async function sendOne(d: ClaimDraft, allowDuplicate: boolean): Promise<Sent> {
    try {
      const res = await fetch("/api/claims", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draftBody(d),
          readToken: d.readFor === d.photos.join("|") ? d.readToken : "",
          allowDuplicate,
          forUserCode,
          clientKey: d.key,
          notifyLater: true,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!data) return { s: "failed", message: t("网络不稳，请再提交一次（不会重复）", "Connection dropped — submit again (it won't duplicate)") };
      if (res.status === 409 && data.sameAs) return { s: "dupe", sameAs: data.sameAs };
      if (!data.success) return { s: "failed", message: data.message };
      return { s: "done", claimCode: data.claimCode };
    } catch {
      return { s: "failed", message: t("网络不稳，请再提交一次（不会重复）", "Connection dropped — submit again (it won't duplicate)") };
    }
  }

  /** Send every claim on the form (or just one, after 「还是提交」 on a possible duplicate). */
  async function submit(only?: { key: string; allowDuplicate: boolean }) {
    if (busyKeys.size) return toast.warning(t("照片还在上传 / 读取，请稍等", "Photos are still uploading / being read"));
    const list = only ? items.filter((d) => d.key === only.key) : items.filter(draftHasContent);
    if (!list.length) return toast.warning(t("先拍单据（或从相册选）", "Snap the receipt first (or pick one)"));

    // Check them all first, so every problem shows at once.
    const missing: Record<string, Sent> = {};
    const problems: string[] = [];
    for (const d of list) {
      const p = draftProblem(d, t);
      if (p) {
        missing[d.key] = { s: "missing", message: p };
        problems.push(p);
      }
    }
    if (problems.length) {
      setSent((s) => ({ ...s, ...missing }));
      return toast.warning(list.length > 1 ? t(`${problems.length} 笔还没填好，看红色提示`, `${problems.length} still incomplete — see the red notes`) : problems[0]);
    }

    setSending(true);
    const doneCodes: string[] = [];
    const doneKeys: string[] = [];
    let failed = 0;
    for (const d of list) {
      setSent((s) => ({ ...s, [d.key]: { s: "sending" } }));
      const r = await sendOne(d, only?.allowDuplicate ?? false);
      setSent((s) => ({ ...s, [d.key]: r }));
      if (r.s === "done") {
        doneCodes.push(r.claimCode);
        doneKeys.push(d.key);
      } else failed++;
    }
    setSending(false);

    if (doneCodes.length) {
      // One email to the approvers for the lot.
      fetch("/api/claims/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimCodes: doneCodes }),
      }).catch(() => {});
      const left = items.filter((d) => !doneKeys.includes(d.key) && draftHasContent(d));
      // Off the phone's draft right now — the form may close before the delayed save runs.
      saveDraft(me, { forUserCode, items: left });
      setItems((cur) => {
        const rest = cur.filter((d) => !doneKeys.includes(d.key) && draftHasContent(d));
        return rest.length ? rest : [newDraft()];
      });
      const total = fmtMoney(claimsTotal(list.filter((d) => doneKeys.includes(d.key)).map((d) => ({ amount: d.amount }))));
      toast.success(t(`✅ 已提交 ${doneCodes.length} 笔（${doneCodes.join("、")}），共 ${total}`, `✅ Submitted ${doneCodes.length} (${doneCodes.join(", ")}), ${total} in all`));
      onSubmitted(left.length === 0);
    }
    if (failed) toast.danger(t(`${failed} 笔没提交成功，留在表格里，看原因再提交`, `${failed} didn't go through — they're still on the form`));
  }

  const filled = items.filter(draftHasContent);
  const total = claimsTotal(filled.map((d) => ({ amount: Number(d.amount) > 0 ? d.amount : 0 })));
  const someoneElse = forUserCode && people.find((p) => p.userCode === forUserCode && !p.isMe);

  const footer = (
    <button type="button" onClick={() => submit()} disabled={sending || busyKeys.size > 0} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
      <IconCheck size={18} />
      {sending
        ? t("提交中…", "Submitting…")
        : busyKeys.size
          ? t("照片上传 / 读取中…", "Uploading / reading…")
          : filled.length > 1
            ? t(`提交 ${filled.length} 笔 · ${fmtMoney(total)}`, `Submit ${filled.length} claims · ${fmtMoney(total)}`)
            : t("提交报销", "Submit claim")}
    </button>
  );

  return (
    <Sheet open onClose={() => !sending && onClose()} title={t("提交报销", "New claim")} tall footer={footer}>
      <div className="space-y-4">
        {people.length > 0 && (
          <label className="block">
            <span className="mb-1 block text-sm text-gray-600">{t("这是谁的报销（代报）", "Whose claim is this (claim for someone)")}</span>
            <select className="input" value={forUserCode} onChange={(e) => setForUserCode(e.target.value)}>
              <option value="">{t("我自己的", "My own")}</option>
              {people
                .filter((p) => !p.isMe)
                .map((p) => (
                  <option key={p.userCode} value={p.userCode}>
                    {p.name}
                  </option>
                ))}
            </select>
            {someoneElse && (
              <span className="mt-1 block text-xs text-amber-700">
                {t(`这些报销会记在 ${someoneElse.name} 名下，钱也付给他；系统记下是你代报的`, `These go under ${someoneElse.name} and are paid to them; it's recorded that you entered them`)}
              </span>
            )}
          </label>
        )}

        {items.map((d, i) => {
          const st = sent[d.key];
          return (
            <section key={d.key} className={`rounded-2xl border p-3 ${st?.s === "failed" || st?.s === "missing" ? "border-red-300" : st?.s === "dupe" ? "border-amber-300" : "border-gray-200"}`}>
              {items.length > 1 && (
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold text-gray-700">
                    {t(`第 ${i + 1} 笔`, `Claim ${i + 1}`)}
                    {Number(d.amount) > 0 && <span className="ml-1.5 font-normal text-gray-500">{fmtMoney(Number(d.amount))}</span>}
                  </span>
                  <button type="button" onClick={() => removeItem(d.key)} className="flex items-center gap-1 text-xs text-gray-500" disabled={sending}>
                    <IconTrash size={14} />
                    {t("删掉这笔", "Remove")}
                  </button>
                </div>
              )}

              {st?.s === "sending" && (
                <p className="mb-2 flex items-center gap-2 rounded-lg bg-brand-light px-3 py-2 text-[13px] text-brand">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
                  {t("提交中…", "Submitting…")}
                </p>
              )}
              {(st?.s === "failed" || st?.s === "missing") && (
                <p className="mb-2 flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-700">
                  <IconAlert size={15} className="mt-0.5 shrink-0" />
                  {st.message}
                </p>
              )}
              {st?.s === "dupe" && (
                <div className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <IconAlert size={15} />
                    {t("这张单据好像已经报过", "This receipt may already be claimed")}
                  </p>
                  {st.sameAs.map((c) => (
                    <p key={c.claimCode} className="mt-0.5 text-xs text-amber-800">
                      {dupeLine(c)}
                    </p>
                  ))}
                  <p className="mt-1 text-xs text-gray-600">{t("确定不是同一张，才提交。", "Only submit if it's a different receipt.")}</p>
                  <button type="button" disabled={sending} onClick={() => submit({ key: d.key, allowDuplicate: true })} className="mt-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white">
                    {t("还是提交这笔", "Submit this one anyway")}
                  </button>
                </div>
              )}

              <ClaimItemFields value={d} onChange={(fn) => update(d.key, fn)} units={units} canRead={canRead} showReason={showReason} onBusy={(b) => setBusy(d.key, b)} />
            </section>
          );
        })}

        <button
          type="button"
          onClick={addItem}
          disabled={sending}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-brand/40 py-3 text-sm font-semibold text-brand hover:bg-brand-light/50"
        >
          <IconPlus size={16} />
          {t("再加一笔", "Add another claim")}
        </button>
        <p className="text-center text-xs text-gray-400" ref={bottom}>
          {t("填的东西会自动存在这部手机，关掉也不会不见", "What you type is saved on this phone — closing won't lose it")}
        </p>
      </div>
    </Sheet>
  );
}
