"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { CARD, CardTitle, PageNote, PillSwitch } from "@/components/PageUI";
import Pill from "@/components/Pill";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import FilePicker from "@/components/FilePicker";
import { IconChevronLeft, IconCopy } from "@/components/icons";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { addDays } from "@/lib/todoText";
import {
  CHECK_ITEMS,
  PERMIT,
  SOURCES,
  STATUS_LABEL,
  URGENCIES,
  URGENCY,
  approveError,
  checkItemBlocked,
  internalLabourCost,
  moveError,
  nextSteps,
  workTimeError,
  type PermitStatus,
  type Source,
  type WorkOrderStatus,
} from "@/lib/workOrders";
import { dispatchChinese, dispatchMalay, tenantNotice } from "@/lib/workOrderMessages";
import type { WorkOrderDetail } from "@/lib/workOrderServer";
import { api, MediaThumb, StatusPill, toLocalInput, uploadWorkOrderFile, UrgencyPill } from "../ui";

type Jsonify<T> = T extends Date ? string : T extends (infer U)[] ? Jsonify<U>[] : T extends object ? { [K in keyof T]: Jsonify<T[K]> } : T;
type Detail = Jsonify<WorkOrderDetail>;
type T = (zh: string, en: string) => string;

const FLOW: WorkOrderStatus[] = ["NEW", "PENDING_APPROVAL", "PENDING_PERMIT", "DISPATCHED", "PENDING_CHECK", "CLOSED"];
const STEP_LABEL: Partial<Record<WorkOrderStatus, { zh: string; en: string }>> = {
  PENDING_APPROVAL: { zh: "送批准", en: "Send for approval" },
  PENDING_PERMIT: { zh: "下一步：等 permit", en: "Next: permit" },
  DISPATCHED: { zh: "派工", en: "Dispatch" },
  PENDING_CHECK: { zh: "完工，送验收", en: "Done — check it" },
  CLOSED: { zh: "验收通过，结案", en: "Passed — close" },
  REWORK: { zh: "退回返工", en: "Send back" },
};
/** 开工时间 choices: every half hour inside working hours. */
const TIMES = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "12:30", "13:00", "13:30", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30"];

export default function WorkOrderClient({ code, me }: { code: string; me: string }) {
  const { t } = useLanguage();
  const toast = useToast();
  const router = useRouter();
  const [o, setO] = useState<Detail | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [noteFor, setNoteFor] = useState<"REWORK" | "CANCELLED" | null>(null);
  const [note, setNote] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const d = await api<{ order: Detail; people: { id: string; name: string }[] }>(`/api/work-orders/${encodeURIComponent(code)}`, "GET");
    if (!d.success) return setError(d.message || t("载入失败", "Couldn't load"));
    setO(d.order);
    setPeople(d.people);
  }, [code, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  /** Every change goes through here: toast the answer, reload the order. */
  const send = useCallback(
    async (path: string, body: unknown, method = "POST") => {
      setBusy(true);
      const d = await api(`/api/work-orders/${encodeURIComponent(code)}${path}`, method, body);
      setBusy(false);
      if (d.success) toast.success(d.message || "✅");
      else toast.danger(d.message || t("出错了", "Something went wrong"));
      if (d.success) await load();
      return d.success;
    },
    [code, load, t, toast]
  );
  const patch = useCallback((body: Record<string, unknown>) => send("", body, "PATCH"), [send]);

  const holidays = useMemo(() => new Map(Object.entries(o?.building.holidays ?? {})), [o]);

  if (error) return <PageNote tone="error">{error}</PageNote>;
  if (!o) return <PageNote>{t("载入中...", "Loading...")}</PageNote>;

  const status = o.status as WorkOrderStatus;
  const open = status !== "CLOSED" && status !== "CANCELLED";
  const ctx = { settings: o.settings, bigApproverIds: o.bigApproverIds, holidays, check: o.checkFacts };
  const flow = {
    status: o.status,
    urgency: o.urgency,
    workerType: o.workerType,
    contractorId: o.contractorId,
    quoteAmount: o.quoteAmount,
    quoteFiles: o.quoteFiles,
    approvals: o.approvals,
    assigneeId: o.assigneeId,
    permitStatus: o.permitStatus,
    startDate: o.startDate,
    startTime: o.startTime,
    ownerConsentNeeded: o.ownerConsentNeeded,
    ownerConsentAt: o.ownerConsentAt,
    videosAfter: o.videosAfter,
    checklist: o.checklist,
    actualCost: o.actualCost,
  };
  const steps = nextSteps(o);

  function move(to: WorkOrderStatus) {
    if (to === "REWORK") {
      setNote("");
      return setNoteFor("REWORK");
    }
    send("/status", { to });
  }

  return (
    <div className="space-y-3">
      <Link href="/work-orders" className="inline-flex items-center gap-0.5 text-sm text-gray-500 hover:text-brand">
        <IconChevronLeft size={16} />
        {t("维修工单", "Work orders")}
      </Link>

      {/* Header + what to do next */}
      <div className={CARD}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-gray-400">{o.code}</span>
          <StatusPill status={o.status} t={t} />
          <UrgencyPill urgency={o.urgency} t={t} />
          {o.overdue && <Pill tone="rose">{t("逾期：超过时限还没派工", "Overdue")}</Pill>}
          {o.ownerConsentNeeded && !o.ownerConsentAt && <Pill tone="amber">{t("等 owner 同意", "Owner consent")}</Pill>}
          {o.followUpDue && <Pill tone="amber">{t("今天要跟进 tenant", "Follow up today")}</Pill>}
        </div>
        <h1 className="mt-1 text-lg font-semibold text-gray-900">
          {o.roomRef} · {o.problem}
        </h1>
        <div className="mt-0.5 space-y-0.5 text-xs text-gray-500">
          <div>
            {o.buildingName ?? o.propertyName} · {o.address ?? ""}
          </div>
          <div>
            {t(SOURCES[o.source as Source]?.zh ?? o.source, SOURCES[o.source as Source]?.en ?? o.source)} · {t("报修", "Reported")} {fmtDate(o.reportedDate)}
            {o.deadline ? ` · ${t("最迟开始", "Start by")} ${fmtDate(o.deadline)}` : ` · ${t("排入下次巡房", "Next inspection")}`}
          </div>
          <div>
            {t("负责人", "Owner")} <b className="text-gray-700">{o.assigneeName}</b>
            {o.tenancy ? ` · Tenant ${o.tenancy.tenantName}（${o.tenancy.contractCode}）` : ""}
            {o.requestCode ? ` · ${t("租客报修", "Tenant report")} ${o.requestCode}` : ""}
          </div>
        </div>
        {o.details && <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700">{o.details}</p>}
        {status === "CANCELLED" && o.cancelReason && <p className="mt-2 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">{t("取消原因", "Why cancelled")}：{o.cancelReason}</p>}

        {open && (
          <div className="mt-3 space-y-2 border-t border-gray-100 pt-3">
            <div className="flex flex-wrap gap-2">
              {steps.map((s) => {
                const err = s === "REWORK" ? null : moveError(flow, s, ctx, "x");
                const emergency = s === "DISPATCHED" && o.urgency === 1 && status !== "PENDING_PERMIT";
                return (
                  <button
                    key={s}
                    type="button"
                    disabled={busy || !!err}
                    onClick={() => move(s)}
                    className={`rounded-full px-4 py-2 text-sm font-medium ${s === "REWORK" ? "bg-amber-50 text-amber-800" : "bg-brand text-white"} disabled:opacity-40`}
                  >
                    {emergency ? t("紧急先派工", "Emergency dispatch") : t(STEP_LABEL[s]?.zh ?? s, STEP_LABEL[s]?.en ?? s)}
                  </button>
                );
              })}
              <button type="button" onClick={() => setEditing(true)} className="rounded-full bg-gray-100 px-4 py-2 text-sm text-gray-700">
                {t("编辑资料", "Edit")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setNote("");
                  setNoteFor("CANCELLED");
                }}
                className="rounded-full bg-gray-100 px-4 py-2 text-sm text-gray-700"
              >
                {t("取消工单", "Cancel")}
              </button>
            </div>
            {steps
              .filter((s) => s !== "REWORK")
              .map((s) => {
                const err = moveError(flow, s, ctx, "x");
                return err ? (
                  <p key={s} className="text-xs text-amber-700">
                    {t(STEP_LABEL[s]?.zh ?? s, STEP_LABEL[s]?.en ?? s)}：{err}
                  </p>
                ) : null;
              })}
          </div>
        )}
        {!open && !o.paidAt && (
          <div className="mt-3 border-t border-gray-100 pt-3">
            <button type="button" onClick={() => setDeleting(true)} className="text-xs text-rose-600">
              {t("删除这张工单", "Delete")}
            </button>
          </div>
        )}
      </div>

      <Progress o={o} t={t} />

      {o.ownerConsentNeeded && <OwnerConsent o={o} t={t} busy={busy} patch={patch} />}

      <WorkerQuote o={o} me={me} t={t} busy={busy} patch={patch} send={send} />

      <Schedule o={o} t={t} busy={busy} patch={patch} holidays={holidays} />

      <Messages o={o} t={t} />

      <Videos o={o} t={t} send={send} />

      {(status === "PENDING_CHECK" || status === "CLOSED") && <Checklist o={o} t={t} busy={busy} patch={patch} />}

      <Cost o={o} t={t} busy={busy} patch={patch} send={send} />

      {status === "CLOSED" && <FollowUp o={o} t={t} busy={busy} patch={patch} />}

      <History o={o} t={t} />

      <EditSheet open={editing} onClose={() => setEditing(false)} o={o} people={people} t={t} patch={patch} />

      <Sheet open={noteFor !== null} onClose={() => setNoteFor(null)} title={noteFor === "REWORK" ? t("退回返工", "Send back") : t("取消工单", "Cancel order")}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600">
            {noteFor === "REWORK" ? t("写哪一项漏了、哪里做得不好。返工费用由师傅承担。", "What was missed or done badly. The contractor pays for rework.") : t("写取消的原因。", "Why cancel?")}
          </p>
          <textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          <button
            type="button"
            disabled={busy || !note.trim()}
            className="btn-primary w-full"
            onClick={async () => {
              if (await send("/status", { to: noteFor, note })) setNoteFor(null);
            }}
          >
            {t("确定", "Confirm")}
          </button>
        </div>
      </Sheet>

      <ConfirmDialog
        open={deleting}
        danger
        title={t("删除工单", "Delete work order")}
        message={t(`确定删除 ${o.code}？10 秒内可以撤回。`, `Delete ${o.code}? You can undo for 10 seconds.`)}
        confirmLabel={t("删除", "Delete")}
        onCancel={() => setDeleting(false)}
        onConfirm={async () => {
          setDeleting(false);
          const d = await api(`/api/work-orders/${encodeURIComponent(code)}`, "DELETE");
          if (d.success) {
            toast.success(d.message || "✅");
            router.push("/work-orders");
          } else toast.danger(d.message || "");
        }}
      />
    </div>
  );
}

type Send = (path: string, body: unknown, method?: string) => Promise<boolean>;
type Patch = (body: Record<string, unknown>) => Promise<boolean>;

function Section({ title, sub, children, action }: { title: ReactNode; sub?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={CARD}>
      <CardTitle title={title} sub={sub} action={action} />
      {children}
    </div>
  );
}

const label = "mb-1 block text-sm text-gray-600";

function Progress({ o, t }: { o: Detail; t: T }) {
  const status = o.status as WorkOrderStatus;
  const at = status === "REWORK" ? FLOW.indexOf("PENDING_CHECK") : FLOW.indexOf(status);
  if (status === "CANCELLED") return null;
  return (
    <div className={`${CARD} overflow-x-auto`}>
      <ol className="flex min-w-max items-center gap-1 text-xs">
        {FLOW.map((s, i) => (
          <li key={s} className="flex items-center gap-1">
            <span className={`rounded-full px-2.5 py-1 ${i < at || status === "CLOSED" ? "bg-teal-50 text-teal-800" : i === at ? "bg-brand text-white" : "bg-gray-100 text-gray-400"}`}>
              {s === "PENDING_CHECK" && status === "REWORK" ? t("返工中", "Rework") : t(STATUS_LABEL[s].zh, STATUS_LABEL[s].en)}
            </span>
            {i < FLOW.length - 1 && <span className="text-gray-300">›</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function OwnerConsent({ o, t, busy, patch }: { o: Detail; t: T; busy: boolean; patch: Patch }) {
  const [text, setText] = useState("");
  return (
    <Section title={t("需要 owner 同意", "Owner consent")} sub={t("坏的是 owner 的家具或电器：先问 owner，由 owner 决定修还是换、谁付钱", "The owner decides: fix or replace, who pays")}>
      {o.ownerConsentAt ? (
        <p className="text-sm text-teal-800">
          {t("Owner 同意了", "Owner agreed")} · {fmtDateTime(o.ownerConsentAt)}
          {o.ownerConsentNote ? `：${o.ownerConsentNote}` : ""}
        </p>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-amber-800">{t("Owner 同意之前不能派工。", "No dispatch until the owner agrees.")}</p>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Owner 怎么说（例如：WhatsApp 同意换新，owner 付）", "What the owner said")} />
          <button type="button" disabled={busy || !text.trim() || o.status === "CLOSED" || o.status === "CANCELLED"} onClick={() => patch({ ownerConsent: text })} className="btn-primary text-sm">
            {t("记录：owner 同意了", "Owner agreed")}
          </button>
        </div>
      )}
    </Section>
  );
}

interface Contractor {
  id: string;
  name: string;
  idNumber: string | null;
  carPlate: string | null;
  phone: string | null;
  trade: string | null;
  active: boolean;
}

function WorkerQuote({ o, me, t, busy, patch, send }: { o: Detail; me: string; t: T; busy: boolean; patch: Patch; send: Send }) {
  const toast = useToast();
  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [quote, setQuote] = useState(o.quoteAmount === null ? "" : String(o.quoteAmount));
  const [uploading, setUploading] = useState<number | null>(null);
  const early = ["NEW", "PENDING_APPROVAL", "PENDING_PERMIT"].includes(o.status);
  const editable = o.status !== "CLOSED" && o.status !== "CANCELLED";

  useEffect(() => {
    api<{ contractors: Contractor[] }>("/api/contractors", "GET").then((d) => d.success && setContractors(d.contractors));
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQuote(o.quoteAmount === null ? "" : String(o.quoteAmount));
  }, [o.quoteAmount]);

  async function addQuote(file: File) {
    setUploading(0);
    try {
      const url = await uploadWorkOrderFile(file, setUploading);
      await send("/files", { kind: "quote", url });
    } catch (e) {
      toast.danger((e as Error).message);
    } finally {
      setUploading(null);
    }
  }

  const a = o.approval;
  const canApprove = approveError(
    { workerType: o.workerType, quoteAmount: o.quoteAmount, quoteFiles: o.quoteFiles, approvals: o.approvals, assigneeId: o.assigneeId },
    o.settings,
    o.bigApproverIds,
    me
  );
  const c = o.contractor;

  return (
    <Section
      title={t("谁修 · 报价 · 批准", "Who fixes it · quote · approval")}
      sub={o.settings.enabled ? t(`门槛：RM${o.settings.selfLimit} 以下负责人自己批；以上要 Chloe；RM${o.settings.twoQuotesAbove} 以上要 2 个报价`, "Approval threshold on") : t("批准门槛还没开（设定里可以开）：负责人批就可以", "Threshold off: the owner approves")}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("内部或外判", "Who")}</span>
            <select className="input" value={o.workerType} disabled={!early || busy} onChange={(e) => patch({ workerType: e.target.value })}>
              <option value="IN_HOUSE">{t("内部维修", "In-house")}</option>
              <option value="CONTRACTOR">{t("外判（师傅）", "Contractor")}</option>
            </select>
          </label>
          {o.workerType === "CONTRACTOR" && (
            <label className="block">
              <span className={label}>{t("师傅", "Contractor")}</span>
              <select className="input" value={o.contractorId ?? ""} disabled={!editable || busy} onChange={(e) => patch({ contractorId: e.target.value || null })}>
                <option value="">{t("— 选师傅 —", "— Choose —")}</option>
                {contractors
                  .filter((x) => x.active || x.id === o.contractorId)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                      {x.trade ? ` · ${x.trade}` : ""}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </div>
        {o.workerType === "CONTRACTOR" && c && (
          <div className="rounded-xl bg-gray-50 px-3 py-2 text-xs text-gray-600">
            <div className="mb-0.5 font-medium text-gray-700">{t("申请 permit 的资料（开工前 1 天交 management）", "For the permit (1 day before)")}</div>
            {t("名字", "Name")}：{c.name} · IC / Passport：{c.idNumber || <span className="text-rose-600">{t("没有", "missing")}</span>} · {t("车牌", "Car")}：{c.carPlate || <span className="text-rose-600">{t("没有", "missing")}</span>} · {t("电话", "Phone")}：{c.phone || <span className="text-rose-600">{t("没有", "missing")}</span>}
            <Link href="/work-orders/contractors" className="ml-1 text-brand">
              {t("改", "Edit")}
            </Link>
          </div>
        )}
        {o.workerType === "CONTRACTOR" && !contractors.length && (
          <p className="text-xs text-gray-500">
            {t("师傅资料库还没有人。", "No contractors yet.")}{" "}
            <Link href="/work-orders/contractors" className="text-brand">
              {t("先加师傅", "Add one")}
            </Link>
          </p>
        )}
        {o.workerType === "IN_HOUSE" ? (
          <p className="text-xs text-gray-500">{t("内部维修不用报价和批准。收费：头 30 分钟 RM30，之后每分钟 RM1（在下面「费用」记开始和结束时间）。超过 1 小时由负责人决定自己做完还是外判。", "In-house: no quote. RM30 for the first 30 min, then RM1 a minute.")}</p>
        ) : (
          <>
            <div className="flex items-end gap-2">
              <label className="block flex-1">
                <span className={label}>{t("报价 RM", "Quote RM")}</span>
                <input className="input" inputMode="decimal" value={quote} disabled={!editable} onChange={(e) => setQuote(e.target.value)} />
              </label>
              <button
                type="button"
                disabled={busy || !editable || quote === (o.quoteAmount === null ? "" : String(o.quoteAmount))}
                onClick={() => patch({ quoteAmount: quote.trim() === "" ? null : Number(quote) })}
                className="btn-primary text-sm"
              >
                {t("保存", "Save")}
              </button>
            </div>
            <div>
              <span className={label}>{t("报价单（WhatsApp 截图或照片都可以）", "Quotes")}</span>
              <div className="flex flex-wrap items-center gap-2">
                {o.quoteFiles.map((u) => (
                  <MediaThumb key={u} url={u} onRemove={editable ? () => send("/files", { kind: "quote", url: u, remove: true }) : undefined} />
                ))}
                {editable && <FilePicker onFiles={(fs) => fs[0] && addQuote(fs[0])} accept="image/*,application/pdf" size="sm" disabled={uploading !== null} label={uploading !== null ? `${uploading}%` : t("上传报价", "Upload")} />}
              </div>
            </div>
            <div className={`rounded-xl px-3 py-2 text-sm ${a.done ? "bg-teal-50 text-teal-800" : "bg-amber-50 text-amber-800"}`}>
              {a.done ? t("批准齐了", "Approved") : `${t("还要", "Still needs")}：${a.missing.join("、")}`}
              {o.approvals.length > 0 && (
                <ul className="mt-1 text-xs">
                  {o.approvals.map((x, i) => (
                    <li key={i} className={o.quoteAmount !== null && Math.abs(x.amount - o.quoteAmount) < 0.005 ? "" : "text-gray-400 line-through"}>
                      {x.name} {t("批准", "approved")} RM{x.amount.toFixed(2)} · {fmtDateTime(x.at)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {!a.done && editable && (
              <div>
                <button type="button" disabled={busy || !!canApprove} onClick={() => send("/approve", {})} className="btn-primary text-sm">
                  {t(`批准 RM${(o.quoteAmount ?? 0).toFixed(2)}`, `Approve RM${(o.quoteAmount ?? 0).toFixed(2)}`)}
                </button>
                {canApprove && <p className="mt-1 text-xs text-gray-500">{canApprove}</p>}
              </div>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

function Schedule({ o, t, busy, patch, holidays }: { o: Detail; t: T; busy: boolean; patch: Patch; holidays: Map<string, string> }) {
  const editable = o.status !== "CLOSED" && o.status !== "CANCELLED";
  const init = () => ({
    permitStatus: o.permitStatus ?? "",
    startDate: o.startDate ?? "",
    startTime: o.startTime ?? "",
    estDuration: o.estDuration ?? "",
    parking: o.parking ?? "",
    materialsBy: o.materialsBy ?? "",
    method: o.method ?? "",
    issues: o.issues.join("\n"),
  });
  const [f, setF] = useState(init);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setF(init());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o]);
  const timeErr = f.startDate && f.startTime ? workTimeError(f.startDate, f.startTime, holidays) : f.startDate ? workTimeError(f.startDate, "10:00", holidays) : null;
  const applyBy = f.startDate ? addDays(f.startDate, -1) : null;
  const upcoming = Object.entries(o.building.holidays).slice(0, 6);

  return (
    <Section title={t("Permit 和预约", "Permit and booking")} sub={t("Permit 和 tenant 确认一定要在跟师傅定时间之前完成", "Permit and tenant first, then the contractor")}>
      <div className="space-y-3">
        <div className="rounded-xl bg-gray-50 px-3 py-2 text-xs text-gray-600">
          <div>
            {t("公共假期跟", "Holidays")}：<b>{o.building.region === "PENANG" ? t("槟城", "Penang") : "KL"}</b> · {t("开工时间：星期一至五 9am–5pm，星期六 9am–1pm，星期天和公共假期不能做", "Mon–Fri 9–5, Sat 9–1; no Sundays or holidays")}
          </div>
          <div className="mt-0.5">
            {t("进出", "Access")}：{o.building.accessRules}
          </div>
          {o.building.mustHaveCard && <div className="mt-0.5 font-medium text-rose-700">{t("GT1：一定要先确认 mailbox 里有 access card，保安不会帮忙开；停车要先登记车牌", "GT1: card must be in the mailbox")}</div>}
          {upcoming.length > 0 && (
            <div className="mt-0.5 text-gray-400">
              {t("快到的公共假期", "Coming holidays")}：{upcoming.map(([d, n]) => `${fmtDate(d)} ${n}`).join("、")}
            </div>
          )}
          <div className="mt-0.5 text-gray-400">{t("提前 24 小时通知 tenant（紧急除外）；tenant 不在家就发 smart lock 临时密码，完工后马上作废", "Tell the tenant 24h ahead; one-time door code if they're out")}</div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("开工日期", "Start date")}</span>
            <input type="date" className="input" min={o.today} value={f.startDate} disabled={!editable} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
          </label>
          <label className="block">
            <span className={label}>{t("时间", "Time")}</span>
            <select className="input" value={f.startTime} disabled={!editable} onChange={(e) => setF({ ...f, startTime: e.target.value })}>
              <option value="">—</option>
              {TIMES.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </label>
        </div>
        {timeErr && <p className="text-xs text-rose-700">{timeErr}</p>}
        {applyBy && !timeErr && (
          <p className={`text-xs ${o.today > applyBy && f.permitStatus !== "APPROVED" && f.permitStatus !== "NOT_NEEDED" && f.permitStatus !== "APPLIED" ? "text-rose-700" : "text-amber-700"}`}>
            {t(`要在前 1 天申请 permit：最迟 ${fmtDate(applyBy)} 申请（附师傅名字、IC / passport、车牌、电话）`, `Apply for the permit by ${fmtDate(applyBy)}`)}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>Permit</span>
            <select className="input" value={f.permitStatus} disabled={!editable} onChange={(e) => setF({ ...f, permitStatus: e.target.value })}>
              <option value="">{t("还没申请", "Not applied")}</option>
              {(Object.keys(PERMIT) as PermitStatus[]).map((p) => (
                <option key={p} value={p}>
                  {t(PERMIT[p].zh, PERMIT[p].en)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={label}>{t("预计做多久", "Duration")}</span>
            <input className="input" value={f.estDuration} disabled={!editable} placeholder={t("例如 2 hours", "e.g. 2 hours")} onChange={(e) => setF({ ...f, estDuration: e.target.value })} />
          </label>
        </div>
        <label className="block">
          <span className={label}>{t("问题清单（派工单上，一行一项）", "Issues (one per line)")}</span>
          <textarea className="input" rows={3} value={f.issues} disabled={!editable} onChange={(e) => setF({ ...f, issues: e.target.value })} />
        </label>
        <label className="block">
          <span className={label}>{t("做法", "Method")}</span>
          <input className="input" value={f.method} disabled={!editable} onChange={(e) => setF({ ...f, method: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("材料由谁买", "Materials by")}</span>
            <select className="input" value={f.materialsBy} disabled={!editable} onChange={(e) => setF({ ...f, materialsBy: e.target.value })}>
              <option value="">—</option>
              <option value="COMPANY">Bliss Rooms</option>
              <option value="WORKER">{t("师傅", "Contractor")}</option>
            </select>
          </label>
          <label className="block">
            <span className={label}>{t("停车", "Parking")}</span>
            <input className="input" value={f.parking} disabled={!editable} onChange={(e) => setF({ ...f, parking: e.target.value })} />
          </label>
        </div>
        {editable && (
          <button
            type="button"
            disabled={busy || !!(f.startDate && f.startTime && timeErr)}
            className="btn-primary text-sm"
            onClick={() =>
              patch({
                permitStatus: f.permitStatus || null,
                startDate: f.startDate || null,
                startTime: f.startTime || null,
                estDuration: f.estDuration || null,
                parking: f.parking || null,
                materialsBy: f.materialsBy || null,
                method: f.method || null,
                issues: f.issues.split("\n").map((x) => x.trim()).filter(Boolean),
              })
            }
          >
            {t("保存预约", "Save")}
          </button>
        )}
      </div>
    </Section>
  );
}

function Messages({ o, t }: { o: Detail; t: T }) {
  const toast = useToast();
  const [which, setWhich] = useState<"ms" | "zh" | "en">("ms");
  const input = {
    startDate: o.startDate,
    startTime: o.startTime,
    address: o.address,
    roomRef: o.roomRef,
    problem: o.problem,
    issues: o.issues,
    method: o.method,
    materialsBy: o.materialsBy,
    permitStatus: o.permitStatus,
    parking: o.parking,
    estDuration: o.estDuration,
    tenantName: o.tenancy?.tenantName ?? null,
  };
  const text = which === "ms" ? dispatchMalay(input) : which === "zh" ? dispatchChinese(input) : tenantNotice(input);
  const phone = which === "en" ? "" : (o.contractor?.phone ?? "").replace(/\D/g, "").replace(/^0/, "60");
  return (
    <Section title={t("一键生成信息", "Messages")} sub={t("照 SOP 模板填好，copy 到 WhatsApp；____ 自己填（临时密码不存在系统里）", "From the SOP templates; fill in the ____ yourself")}>
      <PillSwitch
        items={[
          { key: "ms", label: t("派工单（马来文）", "Dispatch (Malay)") },
          { key: "zh", label: t("派工单（中文）", "Dispatch (Chinese)") },
          { key: "en", label: t("Tenant 通知（英文）", "Tenant notice") },
        ]}
        value={which}
        onChange={setWhich}
      />
      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-xl bg-gray-50 p-3 text-xs text-gray-800">{text}</pre>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary flex items-center gap-1 text-sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              toast.success(t("已复制", "Copied"));
            } catch {
              toast.danger(t("复制不到，请长按文字自己复制", "Couldn't copy"));
            }
          }}
        >
          <IconCopy size={16} />
          {t("复制", "Copy")}
        </button>
        <a href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className="rounded-full bg-teal-50 px-4 py-2 text-sm text-teal-800">
          {which === "en" ? t("用 WhatsApp 发", "WhatsApp") : phone ? t("WhatsApp 发给师傅", "WhatsApp the contractor") : t("用 WhatsApp 发", "WhatsApp")}
        </a>
      </div>
      {which !== "en" && <p className="mt-1.5 text-xs text-gray-400">{t("附上报修视频。师傅回复「OK」才算派工成功。", "Attach the report video. Dispatched once the contractor replies OK.")}</p>}
    </Section>
  );
}

function Videos({ o, t, send }: { o: Detail; t: T; send: Send }) {
  const toast = useToast();
  const [uploading, setUploading] = useState<{ kind: string; pct: number } | null>(null);
  const editable = o.status !== "CANCELLED";
  async function add(kind: string, file: File) {
    setUploading({ kind, pct: 0 });
    try {
      const url = await uploadWorkOrderFile(file, (pct) => setUploading({ kind, pct }));
      await send("/files", { kind, url });
    } catch (e) {
      toast.danger((e as Error).message);
    } finally {
      setUploading(null);
    }
  }
  const groups = [
    { kind: "report", list: o.videosReport, zh: "报修", en: "Report", hint: "门牌号 → 房间号 → 问题特写 → 周围环境", locked: false },
    { kind: "before", list: o.videosBefore, zh: "修前", en: "Before", hint: "师傅开工前拍：门牌号和房间号、每一项问题的现状", locked: false },
    { kind: "after", list: o.videosAfter, zh: "修后", en: "After", hint: "同一个角度拍每一项做好的结果、试用、清理好的现场", locked: false },
    { kind: "receipt", list: o.receiptFiles, zh: "收据 / invoice", en: "Receipt / invoice", hint: "验收过了才付款；每一笔都要有收据或 invoice", locked: false },
  ];
  return (
    <Section title={t("视频和文件", "Videos and files")} sub={t("视频只存在工单里，不转发到其他群组；拍租客房间避开私人物品和证件", "Videos stay on the order only")}>
      <div className="space-y-3">
        {groups.map((g) => {
          const canEdit = editable && (o.status !== "CLOSED" || g.kind === "receipt");
          return (
            <div key={g.kind}>
              <div className="text-sm font-medium text-gray-800">
                {t(g.zh, g.en)} <span className="text-xs font-normal text-gray-400">· {g.hint}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {g.list.map((u) => (
                  <MediaThumb key={u} url={u} onRemove={canEdit ? () => send("/files", { kind: g.kind, url: u, remove: true }) : undefined} />
                ))}
                {g.list.length === 0 && !canEdit && <span className="text-xs text-gray-400">{t("没有", "None")}</span>}
                {canEdit && (
                  <FilePicker
                    onFiles={(fs) => fs[0] && add(g.kind, fs[0])}
                    accept={g.kind === "receipt" ? "image/*,application/pdf" : "video/*,image/*"}
                    size="sm"
                    disabled={uploading !== null}
                    label={uploading?.kind === g.kind ? `${t("上传中", "Uploading")} ${uploading.pct}%` : t("上传", "Upload")}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function Checklist({ o, t, busy, patch }: { o: Detail; t: T; busy: boolean; patch: Patch }) {
  const checking = o.status === "PENDING_CHECK";
  const done = CHECK_ITEMS.filter((c) => o.checklist[c.key]).length;
  return (
    <Section title={t("验收清单", "Check list")} sub={t(`${done} / ${CHECK_ITEMS.length} · 全部打完才能结案；有漏就退回返工`, `${done} / ${CHECK_ITEMS.length}`)}>
      <ul className="space-y-1.5">
        {CHECK_ITEMS.map((c) => {
          const blocked = checkItemBlocked(c.key, o.checkFacts);
          const on = !!o.checklist[c.key];
          return (
            <li key={c.key}>
              <label className={`flex items-start gap-2 text-sm ${blocked && !on ? "text-gray-400" : "text-gray-800"}`}>
                <input type="checkbox" className="mt-1" checked={on} disabled={!checking || busy || (!!blocked && !on)} onChange={(e) => patch({ checklist: { [c.key]: e.target.checked } })} />
                <span>
                  {c.zh}
                  {blocked && !on && <span className="block text-xs text-amber-700">{blocked}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Cost({ o, t, busy, patch, send }: { o: Detail; t: T; busy: boolean; patch: Patch; send: Send }) {
  const editable = o.status !== "CLOSED" && o.status !== "CANCELLED";
  const [start, setStart] = useState(toLocalInput(o.workStartedAt));
  const [end, setEnd] = useState(toLocalInput(o.workEndedAt));
  const [material, setMaterial] = useState(o.materialCost === null ? "" : String(o.materialCost));
  const [actual, setActual] = useState(o.actualCost === null ? "" : String(o.actualCost));
  const [bill, setBill] = useState({ amount: "", dueDate: addDays(o.today, 7) });
  const [claim, setClaim] = useState("");
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    setStart(toLocalInput(o.workStartedAt));
    setEnd(toLocalInput(o.workEndedAt));
    setMaterial(o.materialCost === null ? "" : String(o.materialCost));
    setActual(o.actualCost === null ? "" : String(o.actualCost));
    setBill((b) => ({ ...b, amount: String(o.actualCost ?? o.quoteAmount ?? "") }));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [o]);
  const minutes = start && end ? Math.ceil((new Date(end).getTime() - new Date(start).getTime()) / 60_000) : null;
  const labour = minutes && minutes > 0 ? internalLabourCost(minutes) : null;
  const internal = labour !== null ? labour + (Number(material) || 0) : null;

  return (
    <Section title={t("费用", "Cost")} sub={o.payer === "TENANT" ? t("Tenant 付（tenant 弄坏）", "Tenant pays") : t("公司付（正常损耗）", "Company pays")}>
      <div className="space-y-3">
        {o.workerType === "IN_HOUSE" && (
          <div className="space-y-2 rounded-xl bg-gray-50 p-3">
            <div className="text-sm font-medium text-gray-800">{t("内部维修：开始和结束时间", "In-house: start and end")}</div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" className="input" value={start} disabled={!editable} onChange={(e) => setStart(e.target.value)} aria-label={t("开始", "Start")} />
              <input type="datetime-local" className="input" value={end} disabled={!editable} onChange={(e) => setEnd(e.target.value)} aria-label={t("结束", "End")} />
            </div>
            <label className="block">
              <span className={label}>{t("材料费 RM（附收据）", "Materials RM")}</span>
              <input className="input" inputMode="decimal" value={material} disabled={!editable} onChange={(e) => setMaterial(e.target.value)} />
            </label>
            {minutes !== null && minutes > 0 && (
              <p className="text-xs text-gray-600">
                {minutes} {t("分钟", "min")} → {t("工钱", "labour")} {fmtMoney(labour)}（{t("头 30 分钟 RM30，之后每分钟 RM1", "RM30 first 30 min, then RM1/min")}）+ {t("材料", "materials")} {fmtMoney(Number(material) || 0)} = <b>{fmtMoney(internal)}</b>
                {minutes > 60 && <span className="block text-amber-700">{t("超过 1 小时：负责人决定自己做完还是外判", "Over an hour: finish or hand to a contractor")}</span>}
              </p>
            )}
            {editable && (
              <button
                type="button"
                disabled={busy}
                className="btn-primary text-sm"
                onClick={() =>
                  patch({
                    workStartedAt: start ? new Date(start).toISOString() : null,
                    workEndedAt: end ? new Date(end).toISOString() : null,
                    materialCost: material.trim() === "" ? null : Number(material),
                    ...(internal !== null ? { actualCost: internal } : {}),
                  })
                }
              >
                {t("保存（实际费用用算出来的数）", "Save (sets the actual cost)")}
              </button>
            )}
          </div>
        )}

        <div className="flex items-end gap-2">
          <label className="block flex-1">
            <span className={label}>{t("实际费用 RM", "Actual cost RM")}</span>
            <input className="input" inputMode="decimal" value={actual} disabled={!editable || !!o.paidAt} onChange={(e) => setActual(e.target.value)} />
          </label>
          {editable && (
            <button type="button" disabled={busy || actual === (o.actualCost === null ? "" : String(o.actualCost))} onClick={() => patch({ actualCost: actual.trim() === "" ? null : Number(actual) })} className="btn-primary text-sm">
              {t("保存", "Save")}
            </button>
          )}
        </div>

        {o.payer === "TENANT" && (
          <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm">
            {o.billCode ? (
              <p className="text-amber-900">
                {t("已开账单给 tenant", "Billed to the tenant")}：{o.billCode}
                {o.tenancy && (
                  <Link href={`/contracts/${o.tenancy.contractCode}`} className="ml-1 text-brand">
                    {o.tenancy.contractCode}
                  </Link>
                )}
              </p>
            ) : o.tenantCharge === "DEPOSIT" ? (
              <p className="text-amber-900">{t("标记：从 tenant 押金扣（退押金时扣）", "Deduct from the deposit")}</p>
            ) : (
              <>
                <p className="text-amber-900">{t("Tenant 要付：开账单，或 tenant 不付就从押金扣", "Bill the tenant, or deduct from the deposit")}</p>
                {o.tenancy ? (
                  <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                    <label className="block">
                      <span className="mb-1 block text-xs text-gray-600">RM</span>
                      <input className="input" inputMode="decimal" value={bill.amount} onChange={(e) => setBill({ ...bill, amount: e.target.value })} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs text-gray-600">{t("到期日", "Due")}</span>
                      <input type="date" className="input" value={bill.dueDate} onChange={(e) => setBill({ ...bill, dueDate: e.target.value })} />
                    </label>
                    <button type="button" disabled={busy || !(Number(bill.amount) > 0)} onClick={() => send("/bill-tenant", { amount: Number(bill.amount), dueDate: bill.dueDate })} className="btn-primary text-sm">
                      {t("开账单", "Bill")}
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-gray-600">{t("这间房现在没有生效中的合同，开不了账单。", "No active contract on this room.")}</p>
                )}
                <button type="button" disabled={busy || o.status === "CANCELLED"} onClick={() => patch({ tenantCharge: "DEPOSIT" })} className="rounded-full bg-white px-3 py-1.5 text-xs text-amber-900 shadow-sm">
                  {t("Tenant 不付：标记从押金扣", "Mark: deduct from deposit")}
                </button>
              </>
            )}
          </div>
        )}

        {o.status === "CLOSED" && (
          <div className="rounded-xl bg-gray-50 p-3 text-sm">
            {o.paidAt ? (
              <p className="text-teal-800">
                {t("已付款", "Paid")} · {fmtDateTime(o.paidAt)}
                {o.claimCode ? ` · ${t("报销", "Claim")} ${o.claimCode}` : ""}
              </p>
            ) : (
              <div className="space-y-2">
                <p className="text-gray-700">{t("验收过了才付款：按公司报销流程，由 Tan Phui Yian 转账。报销批准就会记支出，这里只记已经付了。", "Pay through 报销; this only notes it's paid.")}</p>
                <div className="flex flex-wrap items-end gap-2">
                  <input className="input w-40" value={claim} onChange={(e) => setClaim(e.target.value)} placeholder={t("报销编号 CL-xxxx（可不填）", "Claim no. (optional)")} />
                  <button type="button" disabled={busy} onClick={() => send("/pay", { claimCode: claim })} className="btn-primary text-sm">
                    {t("记录：已付款", "Mark paid")}
                  </button>
                  <Link href="/claims?new=1" className="rounded-full bg-white px-3 py-2 text-xs text-brand shadow-sm">
                    {t("去报销", "New claim")}
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}
        <p className="text-xs text-gray-400">{t("外判师傅：同一个问题 30 天内复发免费再修；师傅弄坏 tenant 的东西或公共区域由师傅负责", "30-day warranty on the same problem")}</p>
      </div>
    </Section>
  );
}

function FollowUp({ o, t, busy, patch }: { o: Detail; t: T; busy: boolean; patch: Patch }) {
  const [text, setText] = useState("");
  return (
    <Section title={t("结案后 7 天跟进", "7-day follow-up")} sub={o.closedAt ? `${t("结案", "Closed")} ${fmtDate(o.closedAt)} · ${t("第 7 天问 tenant 有没有复发", "Ask the tenant on day 7")}` : undefined}>
      {o.followUpAt ? (
        <p className="text-sm text-teal-800">
          {fmtDateTime(o.followUpAt)}：{o.followUpNote}
        </p>
      ) : (
        <div className="space-y-2">
          {!o.followUpDue && <p className="text-xs text-gray-500">{t("还没到第 7 天", "Not day 7 yet")}</p>}
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Tenant 怎么说（例如：没有复发）", "What the tenant said")} />
          <button type="button" disabled={busy || !text.trim()} onClick={() => patch({ followUpNote: text })} className="btn-primary text-sm">
            {t("记录跟进", "Save")}
          </button>
          <p className="text-xs text-gray-400">{t("有复发：外判师傅 30 天内免费再修，开一张新工单。", "If it came back: new order; contractor fixes free within 30 days.")}</p>
        </div>
      )}
    </Section>
  );
}

function History({ o, t }: { o: Detail; t: T }) {
  return (
    <Section title={t("记录", "History")} sub={t(`${o.createdByName} 开单 · ${fmtDateTime(o.createdAt)}`, `Opened by ${o.createdByName}`)}>
      <ol className="space-y-1.5 text-sm">
        {[...o.history].reverse().map((h, i) => (
          <li key={i} className="border-l-2 border-gray-100 pl-2.5">
            <div className="text-gray-800">
              {h.action}
              {h.note ? <span className="text-gray-500">：{h.note}</span> : null}
            </div>
            <div className="text-xs text-gray-400">
              {fmtDateTime(h.at)} · {h.byName}
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function EditSheet({ open, onClose, o, people, t, patch }: { open: boolean; onClose: () => void; o: Detail; people: { id: string; name: string }[]; t: T; patch: Patch }) {
  const init = () => ({
    problem: o.problem,
    details: o.details ?? "",
    source: o.source,
    reportedDate: o.reportedDate,
    urgency: o.urgency,
    assigneeId: o.assigneeId,
    payer: o.payer,
    ownerConsentNeeded: o.ownerConsentNeeded,
  });
  const [f, setF] = useState(init);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) setF(init());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      tall
      title={t("编辑资料", "Edit")}
      footer={
        <button
          type="button"
          className="btn-primary w-full"
          onClick={async () => {
            if (await patch({ ...f, details: f.details || null })) onClose();
          }}
        >
          {t("保存", "Save")}
        </button>
      }
    >
      <div className="space-y-3">
        <label className="block">
          <span className={label}>{t("问题", "Problem")}</span>
          <input className="input" value={f.problem} onChange={(e) => setF({ ...f, problem: e.target.value })} />
        </label>
        <label className="block">
          <span className={label}>{t("详细说明", "Details")}</span>
          <textarea className="input" rows={2} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("来源", "Source")}</span>
            <select className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
              {(Object.keys(SOURCES) as Source[]).map((s) => (
                <option key={s} value={s}>
                  {t(SOURCES[s].zh, SOURCES[s].en)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={label}>{t("报修日期", "Reported")}</span>
            <input type="date" className="input" max={o.today} value={f.reportedDate} onChange={(e) => setF({ ...f, reportedDate: e.target.value })} />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("紧急程度", "Urgency")}</span>
            <select className="input" value={f.urgency} onChange={(e) => setF({ ...f, urgency: Number(e.target.value) })}>
              {URGENCIES.map((u) => (
                <option key={u} value={u}>
                  {u} {URGENCY[u].zh} · {URGENCY[u].start}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={label}>{t("负责人（一单只有 1 个）", "Owner")}</span>
            <select className="input" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block">
          <span className={label}>{t("谁付钱", "Who pays")}</span>
          <select className="input" value={f.payer} disabled={!!o.billCode} onChange={(e) => setF({ ...f, payer: e.target.value })}>
            <option value="COMPANY">{t("公司（正常损耗）", "Company")}</option>
            <option value="TENANT">{t("Tenant（tenant 弄坏）", "Tenant")}</option>
          </select>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={f.ownerConsentNeeded} onChange={(e) => setF({ ...f, ownerConsentNeeded: e.target.checked })} />
          <span>{t("坏的是 owner 的家具或电器（需要 owner 同意才派工）", "Owner's item (needs owner consent)")}</span>
        </label>
      </div>
    </Sheet>
  );
}
