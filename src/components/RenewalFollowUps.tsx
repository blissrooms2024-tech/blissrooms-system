"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Modal from "@/components/Modal";
import ConfirmDialog from "@/components/ConfirmDialog";
import Pill from "@/components/Pill";
import { CardTitle } from "@/components/PageUI";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate } from "@/lib/format";
import {
  defaultNextOn,
  FOLLOW_UP_LABEL,
  FOLLOW_UP_STATUSES,
  followUpError,
  followUpWarning,
  isOpenStatus,
  METHOD_LABEL,
  type FollowUpMethod,
  type FollowUpStatus,
  type RenewalState,
} from "@/lib/renewalFollowUp";

/** One follow-up as the API sends it (docs/RULES.md 第 18 条). */
export interface FollowUpRow {
  followUpCode: string;
  status: FollowUpStatus;
  method: string | null;
  contactedOn: string | null;
  nextOn: string | null;
  months: number | null;
  note: string | null;
  ownerId: string | null;
  ownerName: string | null;
  createdById: string;
  createdByName: string;
  createdAt: string;
}

interface Loaded {
  today: string;
  me: string;
  contract: { contractCode: string; status: string; expiredDate: string | null };
  state: RenewalState;
  due: { daysLate: number } | null;
  followUps: FollowUpRow[];
  staff: { id: string; name: string }[];
}

type L = { zh: string; en: string };
const pick = (locale: string, l: L) => (locale === "en" ? l.en : l.zh);

/** Where a renewal stands, as a pill: the newest answer, or 未联系 when nothing is recorded yet. */
export function RenewalStatePill({ state, latest, tenantAsked }: { state: RenewalState; latest: FollowUpRow | null; tenantAsked?: boolean }) {
  const { locale, t } = useLanguage();
  if (latest) {
    const l = FOLLOW_UP_LABEL[latest.status];
    return <Pill tone={l.tone}>{pick(locale, l)}</Pill>;
  }
  if (state === "RENEW_REQUESTED") return <Pill tone="teal">{tenantAsked ? t("租客要续约", "Tenant renewing") : t("要续约", "Renewing")}</Pill>;
  if (state === "MOVING_OUT") return <Pill tone="gray">{t("要搬走", "Moving out")}</Pill>;
  return <Pill tone="amber">{t("未联系", "Not contacted")}</Pill>;
}

/** "12/12 · WhatsApp · Yi Xuan" — when, how and who, for a follow-up. */
export function followUpLine(f: FollowUpRow, locale: string) {
  const how = f.method && f.method in METHOD_LABEL ? pick(locale, METHOD_LABEL[f.method as FollowUpMethod]) : null;
  return [fmtDate(f.contactedOn ?? f.createdAt), how, f.method === "SYSTEM" ? null : f.createdByName].filter(Boolean).join(" · ");
}

/** "下次跟进 15/12/2026 · 负责人 Yi Xuan", red once it's due. */
export function NextFollowUp({ f, due }: { f: FollowUpRow; due: { daysLate: number } | null }) {
  const { t } = useLanguage();
  if (!isOpenStatus(f.status) || !f.nextOn) return null;
  const when = fmtDate(f.nextOn);
  return (
    <span className={due ? "font-semibold text-rose-600" : "text-gray-500"}>
      {f.status === "CONSIDERING" ? t(`租客说 ${when} 回复`, `Tenant replies by ${when}`) : t(`下次跟进 ${when}`, `Follow up on ${when}`)}
      {due ? (due.daysLate > 0 ? t(`（迟了 ${due.daysLate} 天）`, ` (${due.daysLate} days late)`) : t("（今天）", " (today)")) : ""}
      {f.ownerName ? ` · ${t("负责人", "Owner")} ${f.ownerName}` : ""}
    </span>
  );
}

const STATUS_BTN = "rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors";

/**
 * 续约跟进 for one contract: what the tenant said, how and when, when to follow up next and who
 * is 负责人 — plus every earlier follow-up, which can be fixed or deleted (the tenant's own answers
 * in the system stay as they are).
 */
export function FollowUpModal({ contractCode, heading, onClose, onSaved }: { contractCode: string; heading?: ReactNode; onClose: () => void; onSaved: () => void }) {
  const { locale, t } = useLanguage();
  const toast = useToast();
  const [data, setData] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState<FollowUpRow | null>(null);
  const [deleting, setDeleting] = useState<FollowUpRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<FollowUpStatus | "">("");
  const [method, setMethod] = useState<string>("WHATSAPP");
  const [contactedOn, setContactedOn] = useState("");
  const [nextOn, setNextOn] = useState("");
  const [months, setMonths] = useState("12");
  const [ownerId, setOwnerId] = useState("");
  const [note, setNote] = useState("");

  const [failed, setFailed] = useState<string | null>(null);

  const load = useCallback(async (): Promise<Loaded | null> => {
    const res = await fetch(`/api/contracts/${contractCode}/follow-ups`).then((r) => r.json()).catch(() => null);
    if (!res?.success) {
      setFailed(res?.message ?? "");
      return null;
    }
    setData(res);
    return res as Loaded;
  }, [contractCode]);

  /** A fresh form: today, follow up again in 3 days, the last 负责人 (or me). */
  const fresh = useCallback((d: Loaded) => {
    setEditing(null);
    setStatus("");
    setMethod("WHATSAPP");
    setContactedOn(d.today);
    setNextOn(defaultNextOn(d.today));
    setMonths("12");
    setOwnerId(d.followUps[0]?.ownerId ?? d.me);
    setNote("");
  }, []);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load().then((d) => d && fresh(d));
  }, [load, fresh]);

  function edit(f: FollowUpRow) {
    if (!data) return;
    setEditing(f);
    setStatus(f.status);
    setMethod(f.method ?? "");
    setContactedOn(f.contactedOn ?? "");
    setNextOn(f.nextOn ?? defaultNextOn(data.today));
    setMonths(f.months ? String(f.months) : "12");
    setOwnerId(f.ownerId ?? "");
    setNote(f.note ?? "");
  }

  const input = useMemo(
    () => ({
      status,
      method: method || null,
      contactedOn: contactedOn || null,
      nextOn: status && isOpenStatus(status) ? nextOn || null : null,
      months: status === "RENEWING" && months ? Number(months) : null,
      note: note.trim() || null,
    }),
    [status, method, contactedOn, nextOn, months, note]
  );
  // An old follow-up keeps its contact date when it's fixed later.
  const error = data ? followUpError({ ...input, contactedOn: editing && input.contactedOn === editing.contactedOn ? null : input.contactedOn }, data.today) : null;
  const warning = data ? followUpWarning(input, data.contract.expiredDate) : null;

  async function save() {
    if (!data || error) return;
    setSaving(true);
    try {
      const res = await fetch(editing ? `/api/follow-ups/${editing.followUpCode}` : `/api/contracts/${contractCode}/follow-ups`, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, ownerId: ownerId || null }),
      }).then((r) => r.json());
      if (res.success) {
        toast.success(res.message);
        const d = await load();
        if (d) fresh(d);
        onSaved();
      } else {
        toast.danger(res.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    const f = deleting;
    setDeleting(null);
    if (!f) return;
    const res = await fetch(`/api/follow-ups/${f.followUpCode}`, { method: "DELETE" }).then((r) => r.json()).catch(() => null);
    if (res?.success) {
      toast.success(res.message);
      const d = await load();
      if (d && editing?.followUpCode === f.followUpCode) fresh(d);
      onSaved();
    } else {
      toast.danger(res?.message ?? t("系统出错，请稍后再试", "System error — please try again later"));
    }
  }

  const live = data && ["ACTIVE", "EXPIRING"].includes(data.contract.status);

  return (
    <Modal onClose={onClose}>
      <h3 className="text-base font-semibold text-gray-900">
        {t("续约跟进", "Renewal follow-up")} · {contractCode}
      </h3>
      {heading && <div className="mt-0.5 text-xs text-gray-500">{heading}</div>}
      {data && <p className="text-xs text-gray-500">{t("到期日", "Expiry")}: {fmtDate(data.contract.expiredDate)}</p>}
      {!data && failed === null && <p className="py-6 text-center text-sm text-gray-400">{t("载入中...", "Loading...")}</p>}
      {!data && failed !== null && <p className="py-6 text-center text-sm text-rose-600">{failed || t("系统出错，请稍后再试", "System error — please try again later")}</p>}

      {data && live && (
        <div className="mt-3 space-y-3 rounded-xl bg-gray-50 p-3">
          <div className="text-sm font-medium text-gray-800">
            {editing ? t(`改 ${editing.followUpCode}`, `Edit ${editing.followUpCode}`) : t("记一条跟进", "Record a follow-up")}
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-gray-500">{t("租客怎么说", "What the tenant said")}</label>
            <div className="flex flex-wrap gap-1.5">
              {FOLLOW_UP_STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={status === s}
                  onClick={() => setStatus(s)}
                  className={`${STATUS_BTN} ${status === s ? "bg-brand text-white" : "bg-white text-gray-700 shadow-sm hover:bg-gray-100"}`}
                >
                  {pick(locale, FOLLOW_UP_LABEL[s])}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-gray-500">{t("怎样联系", "How")}</label>
              <select className="input w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
                {(["WHATSAPP", "CALL", "MEET", "OTHER"] as const).map((m) => (
                  <option key={m} value={m}>
                    {pick(locale, METHOD_LABEL[m])}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-gray-500">{t("联系日期", "Contacted on")}</label>
              <input type="date" className="input w-full" value={contactedOn} max={data.today} onChange={(e) => setContactedOn(e.target.value)} />
            </div>
            {status && isOpenStatus(status) && (
              <div>
                <label className="mb-1.5 block text-xs text-gray-500">
                  {status === "CONSIDERING" ? t("租客说几号回复", "Tenant will reply by") : t("下次跟进", "Follow up again on")}
                </label>
                <input type="date" className="input w-full" value={nextOn} min={data.today} onChange={(e) => setNextOn(e.target.value)} />
              </div>
            )}
            {status === "RENEWING" && (
              <div>
                <label className="mb-1.5 block text-xs text-gray-500">{t("续约几个月", "Renew for (months)")}</label>
                <input type="number" min={1} max={60} className="input w-full" value={months} onChange={(e) => setMonths(e.target.value)} />
              </div>
            )}
            <div>
              <label className="mb-1.5 block text-xs text-gray-500">{t("负责人（跟进日会提醒他 / 她）", "Owner (reminded on the follow-up day)")}</label>
              <select className="input w-full" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                <option value="">{t("— 没有 —", "— None —")}</option>
                {data.staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.id === data.me ? t("（我）", " (me)") : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-gray-500">{t("备注", "Note")}</label>
            <textarea
              className="input min-h-[72px] w-full"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("例如：租客说下个月才知道会不会调工作", "e.g. Tenant will know next month whether they're relocating")}
            />
          </div>
          {status && error && <p className="text-xs text-rose-600">{pick(locale, error)}</p>}
          {!error && warning && <p className="text-xs text-amber-700">⚠ {pick(locale, warning)}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary text-sm" disabled={!status || !!error || saving} onClick={save}>
              {saving ? t("保存中...", "Saving...") : editing ? t("保存修改", "Save changes") : t("保存", "Save")}
            </button>
            {editing && (
              <button type="button" className="btn-soft text-sm" onClick={() => fresh(data)}>
                {t("取消修改", "Cancel edit")}
              </button>
            )}
          </div>
        </div>
      )}
      {data && !live && (
        <p className="mt-3 text-xs text-gray-500">{t("这份合同已经结束，只能看以前的跟进。", "This contract has ended — earlier follow-ups only.")}</p>
      )}

      {data && (
        <div className="mt-4">
          <div className="mb-2 text-sm font-medium text-gray-800">
            {t("跟进记录", "History")} <span className="text-gray-400">{data.followUps.length}</span>
          </div>
          {data.followUps.length === 0 && <p className="text-xs text-gray-400">{t("还没有跟进记录。", "No follow-ups yet.")}</p>}
          <ul className="space-y-2">
            {data.followUps.map((f, i) => (
              <li key={f.followUpCode} className="rounded-lg border border-gray-100 p-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Pill tone={FOLLOW_UP_LABEL[f.status].tone}>{pick(locale, FOLLOW_UP_LABEL[f.status])}</Pill>
                  {f.status === "RENEWING" && f.months ? <span className="text-xs text-gray-600">{t(`${f.months} 个月`, `${f.months} months`)}</span> : null}
                  <span className="text-xs text-gray-500">{followUpLine(f, locale)}</span>
                  {i === 0 && <span className="text-[11px] text-gray-400">{t("（最新）", "(latest)")}</span>}
                </div>
                {f.note && <p className="mt-1 whitespace-pre-wrap text-gray-700">{f.note}</p>}
                <div className="mt-1 text-xs">
                  <NextFollowUp f={f} due={i === 0 ? data.due : null} />
                </div>
                {live && f.method !== "SYSTEM" && (
                  <div className="mt-1.5 flex gap-3 text-xs">
                    <button type="button" className="text-brand hover:underline" onClick={() => edit(f)}>
                      {t("改", "Edit")}
                    </button>
                    <button type="button" className="text-rose-600 hover:underline" onClick={() => setDeleting(f)}>
                      {t("删除", "Delete")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ConfirmDialog
        open={!!deleting}
        danger
        title={t("删除这条跟进", "Delete this follow-up")}
        message={t("删除后可以在 10 秒内撤回，或者在活动记录恢复。", "You can undo it within 10 seconds, or restore it from the activity log.")}
        confirmLabel={t("删除", "Delete")}
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />
    </Modal>
  );
}

/** The 续约跟进 card on the contract page (Boss / Admin): where it stands, the newest follow-ups,
 * and a button to record one — also for contracts outside the 续约管理 list. */
export function FollowUpPanel({ contractCode }: { contractCode: string }) {
  const { locale, t } = useLanguage();
  const [data, setData] = useState<Loaded | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/contracts/${contractCode}/follow-ups`).then((r) => r.json()).catch(() => null);
    if (res?.success) setData(res);
  }, [contractCode]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (!data) return null;
  const live = ["ACTIVE", "EXPIRING"].includes(data.contract.status);
  if (!live && data.followUps.length === 0) return null;
  const latest = data.followUps[0] ?? null;

  return (
    <div className="card">
      <CardTitle
        title={t("续约跟进", "Renewal follow-up")}
        sub={t("问租客要不要续约，记下答复和下次跟进的日期", "Ask the tenant about renewing; note the answer and when to follow up")}
        action={
          <button type="button" className="btn-soft text-sm" onClick={() => setOpen(true)}>
            {live ? t("记一条", "Record") : t("看记录", "View")}
          </button>
        }
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <RenewalStatePill state={data.state} latest={latest} />
        {latest && <span className="text-xs text-gray-500">{followUpLine(latest, locale)}</span>}
      </div>
      {latest?.note && <p className="mt-1 line-clamp-2 text-sm text-gray-700">{latest.note}</p>}
      {latest && (
        <div className="mt-1 text-xs">
          <NextFollowUp f={latest} due={data.due} />
        </div>
      )}
      {data.followUps.length > 1 && (
        <button type="button" className="mt-1.5 text-xs text-brand hover:underline" onClick={() => setOpen(true)}>
          {t(`全部 ${data.followUps.length} 条记录`, `All ${data.followUps.length} follow-ups`)}
        </button>
      )}
      {open && <FollowUpModal contractCode={contractCode} onClose={() => setOpen(false)} onSaved={load} />}
    </div>
  );
}
