"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Modal from "@/components/Modal";
import PayCodeBox, { usePayCode } from "@/components/PayCodeBox";
import ConfirmDialog from "@/components/ConfirmDialog";
import Lightbox from "@/components/Lightbox";
import FilePicker from "@/components/FilePicker";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { expenseCategoryLabelLocale } from "@/lib/config";
import { claimsTotal, isClaimVoucher, PAYEE_GAP_LABELS, payeeBankGaps, type ClaimPayee } from "@/lib/claims";
import { isOversized } from "@/lib/imageUpload";
import { FileThumb, isPdfUrl, todayStr, uploadClaimFile } from "./claimFiles";
import NewClaimSheet, { loadDraft, pruneDraft, type ClaimUnit, type Person } from "./NewClaimSheet";
import EditClaimSheet from "./EditClaimSheet";
import MaintenanceWages, { type WageBoard } from "./MaintenanceWages";
import { sameReceipt } from "@/lib/receiptMatch";
import { IconChevronRight } from "@/components/icons";
import RoomRef, { UnitRef, useCodeText } from "@/components/RoomRef";

type ClaimStatus = "PENDING" | "RETURNED" | "APPROVED" | "REJECTED" | "PAID";

interface HistoryEntry {
  at: string;
  by: string;
  action: string;
  reason?: string;
  before?: Record<string, unknown>;
}

interface Claim {
  claimCode: string;
  status: ClaimStatus;
  isMine: boolean;
  submittedById: string;
  submittedByName: string;
  createdByName: string | null;
  propertyCode: string | null;
  propertyName: string | null;
  roomCode: string | null;
  category: string;
  customLabel: string | null;
  amount: number;
  expenseDate: string;
  periodMonth: string;
  notes: string | null;
  receipts: string[];
  merchant: string | null;
  receiptNo: string | null;
  receiptAmount: number | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  rejectReason: string | null;
  expenseCode: string | null;
  paidAt: string | null;
  paidRef: string | null;
  paidSlip: string | null;
  paidByName: string | null;
  paidMethod: string | null;
  paidFrom: string | null;
  payBatch: string | null;
  history: HistoryEntry[];
  createdAt: string;
  can: { approve: boolean; pay: boolean; unapprove: boolean; edit: boolean; editNeedsReason: boolean; withdraw: boolean };
}

type Tab = "review" | "topay" | "all" | "mine" | "wages";

function StatusBadge({ status }: { status: ClaimStatus }) {
  const { t } = useLanguage();
  const map: Record<ClaimStatus, { label: string; cls: string }> = {
    PENDING: { label: t("待审批", "Pending"), cls: "bg-amber-100 text-amber-800" },
    RETURNED: { label: t("退回修改", "Returned"), cls: "bg-red-100 text-red-700" },
    APPROVED: { label: t("已批准·待付款", "Approved · to pay"), cls: "bg-blue-100 text-blue-800" },
    REJECTED: { label: t("已拒绝", "Rejected"), cls: "bg-gray-100 text-gray-600" },
    PAID: { label: t("已付款", "Paid"), cls: "bg-teal-100 text-teal-800" },
  };
  const m = map[status];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${m.cls}`}>{m.label}</span>;
}

const HISTORY_ZH: Record<string, string> = {
  edit: "修改",
  return: "退回修改",
  resubmit: "改好重新提交",
  reject: "拒绝",
  approve: "批准",
  pay: "记录付款",
  unapprove: "撤销批准",
};
const HISTORY_EN: Record<string, string> = {
  edit: "Edited",
  return: "Returned",
  resubmit: "Fixed & resent",
  reject: "Rejected",
  approve: "Approved",
  pay: "Paid",
  unapprove: "Approval undone",
};

const PAY_METHODS = [
  { value: "转账", en: "Bank transfer" },
  { value: "现金", en: "Cash" },
];

type ReasonKind = "return" | "reject";

export default function ClaimsClient({
  role,
  openNew = false,
  wagesTab = false,
  openJob,
  payJob,
}: {
  role: string;
  openNew?: boolean;
  /** Opened from the 报修页 (docs/RULES.md 第 31 条): 「自己去报销上传」 → openJob, 「出工钱」 → payJob. */
  wagesTab?: boolean;
  openJob?: string;
  payJob?: string;
}) {
  const codeText = useCodeText();
  const { t, locale } = useLanguage();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [me, setMe] = useState("");
  const [canSubmit, setCanSubmit] = useState(false);
  const [canSeeAll, setCanSeeAll] = useState(false);
  const [canApprove, setCanApprove] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const [companyAccount, setCompanyAccount] = useState("");
  const [claims, setClaims] = useState<Claim[]>([]);
  const [mine, setMine] = useState<Claim[]>([]);
  const [properties, setProperties] = useState<ClaimUnit[]>([]);
  const [canRead, setCanRead] = useState(false);
  const [summary, setSummary] = useState<Record<string, { count: number; amount: number }>>({});
  const [tab, setTab] = useState<Tab>(wagesTab && (role === "BOSS" || role === "ADMIN" || role === "ACCOUNTANT") ? "wages" : role === "BOSS" || role === "ADMIN" ? "review" : "mine");
  const [search, setSearch] = useState("");
  const [viewing, setViewing] = useState<string | null>(null);
  const [draftCount, setDraftCount] = useState(0);

  // /claims?new=1 (the home page's "+" → 提交报销) opens the form straight away.
  const [showForm, setShowForm] = useState(openNew);
  useEffect(() => {
    // Drop ?new=1 so a refresh or Back doesn't pop the form open again.
    if (openNew) window.history.replaceState(null, "", "/claims");
  }, [openNew]);

  // actions
  const [busy, setBusy] = useState(false);
  const [reasonFor, setReasonFor] = useState<{ claim: Claim; kind: ReasonKind } | null>(null);
  const [reason, setReason] = useState("");
  const [paying, setPaying] = useState<Claim[] | null>(null);
  // 记录付款: who each approved claim pays back, with the bank details the 付款单 prints.
  const [payees, setPayees] = useState<Record<string, ClaimPayee>>({});
  const router = useRouter();
  const [payForm, setPayForm] = useState({ paidAt: todayStr(), paidMethod: "转账", paidFrom: "", paidRef: "", paidSlip: "" });
  const [slipUploading, setSlipUploading] = useState(false);
  const [confirm, setConfirm] = useState<{ claims: Claim[]; kind: "approve" | "unapprove" | "delete" } | null>(null);
  const [editing, setEditing] = useState<Claim | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  // Cards start folded so a phone shows several; tap one to open it, tap again to fold it.
  const [openClaims, setOpenClaims] = useState<Set<string>>(() => new Set());
  const toggleClaim = (code: string) =>
    setOpenClaims((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  // 维修工钱 (docs/RULES.md 第 21、31 条) — Boss / Admin / 会计.
  const [wageBoard, setWageBoard] = useState<WageBoard | null>(null);
  const wages = wageBoard?.wages ?? [];
  const [canPayWages, setCanPayWages] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const seeAll = role === "BOSS" || role === "ADMIN" || role === "ACCOUNTANT";
      const [allRes, mineRes, wageRes] = await Promise.all([
        seeAll ? fetch("/api/claims?scope=all").then((r) => r.json()) : Promise.resolve(null),
        fetch("/api/claims?scope=mine").then((r) => r.json()),
        seeAll ? fetch("/api/claims/maintenance-wages").then((r) => r.json()).catch(() => null) : Promise.resolve(null),
      ]);
      if (wageRes?.success) {
        setWageBoard(wageRes as WageBoard);
        setCanPayWages(!!wageRes.canPay);
      }
      if (!mineRes.success) throw new Error(mineRes.message);
      if (allRes && !allRes.success) throw new Error(allRes.message);
      setMe(mineRes.me);
      setCanSubmit(mineRes.canSubmit);
      setCanSeeAll(mineRes.canSeeAll);
      setCanApprove(mineRes.canApprove);
      setPeople(mineRes.canClaimForOthers ? mineRes.people : []);
      setCompanyAccount(mineRes.companyAccount ?? "");
      setMine(mineRes.claims);
      setProperties(mineRes.properties);
      setCanRead(!!mineRes.canRead);
      if (allRes) {
        setClaims(allRes.claims);
        setSummary(allRes.summary);
      }
      setPayees({ ...(mineRes.payees ?? {}), ...(allRes?.payees ?? {}) });
      // Claims already in the system come off the phone's draft (a leftover draft kept showing).
      const sentKeys = new Set<string>(
        [...(mineRes.claims ?? []), ...(allRes?.claims ?? [])].map((c: { clientKey?: string | null }) => c.clientKey).filter((k: string | null | undefined): k is string => !!k)
      );
      setDraftCount(pruneDraft(mineRes.me, sentKeys));
    } catch (e) {
      setError((e as Error).message || t("加载失败", "Failed to load"));
    } finally {
      setLoading(false);
    }
  }, [role, t]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // A tab change drops the selection.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected(new Set());
  }, [tab]);

  const tabClaims = useMemo(() => {
    let list: Claim[];
    if (tab === "mine") list = mine;
    else if (tab === "review") list = claims.filter((c) => c.status === "PENDING");
    else if (tab === "topay") list = claims.filter((c) => c.status === "APPROVED");
    else list = claims;
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) =>
      [
        c.claimCode,
        c.submittedByName,
        c.propertyCode,
        codeText.unitSearch(c.propertyCode),
        c.propertyName,
        c.roomCode,
        codeText.roomSearch(c.roomCode),
        c.notes,
        c.customLabel,
        c.merchant,
        c.receiptNo,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [tab, mine, claims, search, codeText]);

  // 待审批 / 待付款 are grouped by person: approve or pay one person's claims together.
  const grouped = tab === "review" || tab === "topay";
  const groups = useMemo(() => {
    if (!grouped) return [{ id: "", name: "", list: tabClaims }];
    const m = new Map<string, { id: string; name: string; list: Claim[] }>();
    for (const c of tabClaims) {
      const g = m.get(c.submittedById) ?? { id: c.submittedById, name: c.submittedByName, list: [] };
      g.list.push(c);
      m.set(c.submittedById, g);
    }
    return [...m.values()];
  }, [grouped, tabClaims]);

  const selectable = (c: Claim) => (tab === "review" ? c.can.approve : tab === "topay" ? c.can.pay : false);
  const selectedClaims = tabClaims.filter((c) => selected.has(c.claimCode));

  function toggle(c: Claim) {
    setSelected((prev) => {
      const next = new Set(prev);
      // One person at a time.
      const other = tabClaims.find((x) => next.has(x.claimCode) && x.submittedById !== c.submittedById);
      if (other) {
        next.clear();
        toast.info(t("一次只能选同一个人的报销", "Pick one person's claims at a time"));
      }
      if (next.has(c.claimCode)) next.delete(c.claimCode);
      else next.add(c.claimCode);
      return next;
    });
  }

  function toggleGroup(list: Claim[]) {
    const pickable = list.filter(selectable);
    const all = pickable.length > 0 && pickable.every((c) => selected.has(c.claimCode));
    setSelected(all ? new Set() : new Set(pickable.map((c) => c.claimCode)));
  }

  // Claims that look like the same receipt as another one on screen — the approver should see
  // that before approving.
  const sameAs = useMemo(() => {
    const seen = new Map<string, Claim>();
    for (const c of [...claims, ...mine]) if (c.status !== "REJECTED" && (c.merchant || c.receiptNo)) seen.set(c.claimCode, c);
    const list = [...seen.values()];
    const key = (c: Claim) => ({ merchant: c.merchant, receiptNo: c.receiptNo, amount: c.amount, date: c.expenseDate.slice(0, 10) });
    const out = new Map<string, string[]>();
    for (const x of list)
      for (const y of list) if (x.claimCode !== y.claimCode && sameReceipt(key(x), key(y))) out.set(x.claimCode, [...(out.get(x.claimCode) ?? []), y.claimCode]);
    return out;
  }, [claims, mine]);

  const categoryLabel = (c: { category: string; customLabel: string | null }) => expenseCategoryLabelLocale(c.category, c.customLabel, locale);

  async function call(url: string, init: RequestInit) {
    setBusy(true);
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const data = await res.json().catch(() => ({ success: false, message: t("网络不稳，请再试一次", "Connection dropped — try again") }));
      if (data.success) {
        toast.success(data.message);
        setSelected(new Set());
        load();
        return data as { success: true; voucher?: string | null };
      }
      toast.danger(data.message);
      return null;
    } catch {
      toast.danger(t("网络不稳，请再试一次", "Connection dropped — try again"));
      return null;
    } finally {
      setBusy(false);
    }
  }

  const act = (claim: Claim, body: Record<string, string>) => call(`/api/claims/${claim.claimCode}`, { method: "PATCH", body: JSON.stringify(body) });

  /** One claim → its own route; several (one person's) → /api/claims/batch. */
  function approveOrPay(list: Claim[], body: Record<string, string>) {
    if (list.length === 1) return act(list[0], body);
    return call("/api/claims/batch", { method: "POST", body: JSON.stringify({ ...body, claimCodes: list.map((c) => c.claimCode) }) });
  }

  async function uploadSlip(file: File | undefined) {
    if (!file) return;
    if (isOversized(file)) return toast.warning(t("文件太大", "File is too big"));
    setSlipUploading(true);
    try {
      const url = await uploadClaimFile(file);
      setPayForm((f) => ({ ...f, paidSlip: url }));
    } catch (e) {
      toast.danger((e as Error).message);
    } finally {
      setSlipUploading(false);
    }
  }

  // The 付款单 number for the payment being recorded — shown first, it goes in the bank transfer reference.
  const payCode = usePayCode("claim", paying ? payForm.paidAt : "");
  const payee = paying ? payees[paying[0].submittedById] : undefined;
  const payeeGaps = payee ? payeeBankGaps(payee) : [];

  function startPay(list: Claim[]) {
    setPaying(list);
    setPayForm({ paidAt: todayStr(), paidMethod: "转账", paidFrom: companyAccount, paidRef: "", paidSlip: "" });
  }

  const reviewerTabs: { key: Tab; label: string; count?: number }[] = canSeeAll
    ? [
        { key: "review", label: t("待审批", "To review"), count: claims.filter((c) => c.status === "PENDING").length },
        { key: "topay", label: t("待付款", "To pay"), count: claims.filter((c) => c.status === "APPROVED").length },
        { key: "all", label: t("全部", "All") },
        { key: "wages", label: t("维修工钱", "Repair wages"), count: wages.filter((w) => !w.paidAt).length + (wageBoard?.toCheck.length ?? 0) || undefined },
      ]
    : [];
  const returnedMine = mine.filter((c) => c.status === "RETURNED").length;
  const tabs = [...reviewerTabs, ...(canSubmit ? [{ key: "mine" as Tab, label: t("我的报销", "My claims"), count: returnedMine || undefined }] : [])];

  if (loading) return <div className="rounded-xl bg-white p-5 text-sm text-gray-400 shadow-sm">{t("加载中…", "Loading…")}</div>;

  const card = (c: Claim) => {
    const pick = selectable(c);
    const dupesOf = c.status !== "REJECTED" ? sameAs.get(c.claimCode) : undefined;
    const isOpen = openClaims.has(c.claimCode);
    return (
      <div key={c.claimCode} className={`min-w-0 rounded-xl bg-white shadow-sm ${selected.has(c.claimCode) ? "ring-2 ring-brand" : ""}`}>
        <div className="flex items-start gap-2.5 px-4 pb-2.5 pt-3">
          {pick && (
            <input
              type="checkbox"
              className="mt-1 h-5 w-5 shrink-0 accent-brand"
              checked={selected.has(c.claimCode)}
              onChange={() => toggle(c)}
              aria-label={t(`选 ${c.claimCode}`, `Select ${c.claimCode}`)}
            />
          )}
          <button type="button" onClick={() => toggleClaim(c.claimCode)} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-start justify-between gap-2 text-left">
            <span className="min-w-0">
              <span className="block truncate text-xs text-gray-400">
                {c.claimCode} · {fmtDate(c.expenseDate)} · {categoryLabel(c)}
              </span>
              <span className="block text-lg font-bold leading-snug">{fmtMoney(c.amount)}</span>
              <span className="block truncate text-xs text-gray-600">
                {!c.isMine && <b className="font-semibold">{c.submittedByName} · </b>}
                {c.propertyCode ? (
                  c.roomCode ? <RoomRef roomCode={c.roomCode} fallback /> : <UnitRef propertyCode={c.propertyCode} fallback />
                ) : (
                  t("公司开销", "Company overhead")
                )}
                {c.merchant && ` · ${c.merchant}`}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <StatusBadge status={c.status} />
              <IconChevronRight size={18} className={`text-gray-400 transition-transform ${isOpen ? "-rotate-90" : "rotate-90"}`} />
            </span>
          </button>
        </div>
        {((c.receiptAmount != null && Math.abs(c.amount - c.receiptAmount) >= 0.01) || dupesOf) && (
          <div className="space-y-1 px-4 pb-2.5">
            {c.receiptAmount != null && Math.abs(c.amount - c.receiptAmount) >= 0.01 && (
              <div className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                {t(`⚠ 单据上是 ${fmtMoney(c.receiptAmount)}，报了 ${fmtMoney(c.amount)}`, `⚠ Receipt says ${fmtMoney(c.receiptAmount)}, claimed ${fmtMoney(c.amount)}`)}
              </div>
            )}
            {dupesOf && (
              <div className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                {t(`⚠ 可能跟 ${dupesOf.join("、")} 是同一张单据`, `⚠ May be the same receipt as ${dupesOf.join(", ")}`)}
              </div>
            )}
          </div>
        )}
        {isOpen && (
        <div className="border-t border-gray-100 px-4 pb-4 pt-3">
        <div className="mb-2 text-xs text-gray-400">
          {t("提交", "Sent")} {fmtDate(c.createdAt)}
          {c.receiptAmount != null && Math.abs(c.amount - c.receiptAmount) < 0.01 && <span className="text-teal-700"> · {t("✓ 跟单据上的金额一样", "✓ Matches the receipt")}</span>}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-sm">
          {(!c.isMine || c.createdByName) && (
            <>
              <dt className="text-gray-500">{t("报销人", "Claimant")}</dt>
              <dd>
                <b>{c.submittedByName}</b>
                {c.createdByName && <span className="text-xs text-gray-500"> · {t(`${c.createdByName} 代报`, `entered by ${c.createdByName}`)}</span>}
              </dd>
            </>
          )}
          <dt className="text-gray-500">{t("单位", "Unit")}</dt>
          <dd>
            {c.propertyCode ? (
              <>
                {c.roomCode ? <RoomRef roomCode={c.roomCode} fallback /> : <UnitRef propertyCode={c.propertyCode} fallback />}
                {c.propertyName && <span className="text-gray-500"> · {c.propertyName}</span>}
              </>
            ) : (
              <b>{t("公司开销", "Company overhead")}</b>
            )}
          </dd>
          <dt className="text-gray-500">{t("类别", "Category")}</dt>
          <dd>{categoryLabel(c)}</dd>
          {c.merchant && (
            <>
              <dt className="text-gray-500">{t("店名", "Shop")}</dt>
              <dd>
                {c.merchant}
                {c.receiptNo && <span className="text-gray-400"> · {t(`单号 ${c.receiptNo}`, `No. ${c.receiptNo}`)}</span>}
              </dd>
            </>
          )}
          <dt className="text-gray-500">{t("单据日期", "Receipt date")}</dt>
          <dd>
            {fmtDate(c.expenseDate)} <span className="text-xs text-gray-400">· P&L {c.periodMonth}</span>
          </dd>
          {c.notes && (
            <>
              <dt className="text-gray-500">{t("用途", "For")}</dt>
              <dd className="whitespace-pre-wrap text-gray-700">{c.notes}</dd>
            </>
          )}
        </dl>

        {c.receipts.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-2">
            {c.receipts.map((u) => (
              <FileThumb key={u} url={u} onView={setViewing} />
            ))}
          </div>
        )}

        {c.status === "RETURNED" && c.rejectReason && (
          <div className="mt-2.5 rounded-lg bg-red-50 p-2.5 text-xs text-red-700">
            ↩️ {t("退回修改", "Returned")} · {c.reviewedByName}：<b>{c.rejectReason}</b>
          </div>
        )}
        {(c.reviewedByName || c.paidAt) && c.status !== "RETURNED" && (
          <div className="mt-2.5 space-y-0.5 rounded-lg bg-gray-50 p-2.5 text-xs text-gray-600">
            {c.reviewedByName && (c.status === "APPROVED" || c.status === "PAID") && (
              <div>
                ✅ {t("批准", "Approved by")}: {c.reviewedByName} · {fmtDate(c.reviewedAt)}
                {c.expenseCode && ` · ${t("支出", "Expense")} ${c.expenseCode}`}
              </div>
            )}
            {c.status === "REJECTED" && (
              <div className="text-red-600">
                ❌ {t("拒绝", "Rejected by")}: {c.reviewedByName} · {fmtDate(c.reviewedAt)} — {c.rejectReason}
              </div>
            )}
            {c.paidAt && (
              <div className="flex flex-wrap items-center gap-1.5">
                💰 {t("已付款", "Paid")} {fmtDate(c.paidAt)} · {c.paidByName}
                {c.paidMethod && ` · ${c.paidMethod}`}
                {c.paidFrom && ` · ${c.paidFrom}`}
                {c.paidRef && ` · Ref ${c.paidRef}`}
                {c.payBatch && isClaimVoucher(c.payBatch) ? (
                  <Link href={`/claim-vouchers/${c.payBatch}`} className="font-semibold text-brand underline">
                    {t(`付款单 ${c.payBatch}`, `Voucher ${c.payBatch}`)}
                  </Link>
                ) : (
                  c.payBatch && ` · ${t(`一起付 ${c.payBatch}`, `paid together ${c.payBatch}`)}`
                )}
                {c.paidSlip && (
                  <button onClick={() => (isPdfUrl(c.paidSlip!) ? window.open(c.paidSlip!, "_blank") : setViewing(c.paidSlip!))} className="text-brand underline">
                    {t("转账单", "Slip")}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {c.history.length > 0 && (
          <div className="mt-2">
            <button type="button" onClick={() => setOpenHistory(openHistory === c.claimCode ? null : c.claimCode)} className="text-xs text-gray-500 underline">
              {openHistory === c.claimCode ? t("收起记录", "Hide history") : t(`记录（${c.history.length}）`, `History (${c.history.length})`)}
            </button>
            {openHistory === c.claimCode && (
              <ul className="mt-1.5 space-y-1 border-l-2 border-gray-200 pl-2.5 text-xs text-gray-600">
                {c.history.map((h, i) => (
                  <li key={i}>
                    <span className="text-gray-400">{fmtDateTime(h.at)}</span> · {h.by} · <b>{(locale === "en" ? HISTORY_EN : HISTORY_ZH)[h.action] ?? h.action}</b>
                    {h.reason && <span> — {h.reason}</span>}
                    {h.before && Object.keys(h.before).length > 0 && (
                      <span className="block text-gray-400">
                        {t("改之前：", "Before: ")}
                        {Object.entries(h.before)
                          .filter(([k]) => !["propertyId", "roomId", "receipts", "periodMonth"].includes(k))
                          .map(([k, v]) => `${k}=${String(v ?? "—")}`)
                          .join(" · ") || t("单位 / 照片", "unit / photos")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {c.can.approve && (
            <>
              <button disabled={busy} onClick={() => setConfirm({ claims: [c], kind: "approve" })} className="btn-primary flex-1 py-2.5">
                ✅ {t("批准", "Approve")}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setReasonFor({ claim: c, kind: "return" });
                  setReason("");
                }}
                className="flex-1 rounded-lg bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-700 hover:bg-amber-100"
              >
                ↩️ {t("退回修改", "Return")}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setReasonFor({ claim: c, kind: "reject" });
                  setReason("");
                }}
                className="rounded-lg bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-100"
              >
                ❌ {t("拒绝", "Reject")}
              </button>
            </>
          )}
          {c.can.pay && (
            <button disabled={busy} onClick={() => startPay([c])} className="btn-primary flex-1 py-2.5">
              💰 {t("记录已付款", "Record payment")}
            </button>
          )}
          {c.can.edit && (
            <button disabled={busy} onClick={() => setEditing(c)} className={c.status === "RETURNED" && c.isMine ? "btn-primary flex-1 py-2.5" : "btn-soft py-2.5"}>
              ✏️ {c.status === "RETURNED" && c.isMine ? t("修改后重新提交", "Fix and resend") : t("修改", "Edit")}
            </button>
          )}
          {c.can.unapprove && (
            <button disabled={busy} onClick={() => setConfirm({ claims: [c], kind: "unapprove" })} className="btn-soft py-2.5">
              ↩️ {t("撤销批准", "Undo approval")}
            </button>
          )}
          {c.can.withdraw && (
            <button disabled={busy} onClick={() => setConfirm({ claims: [c], kind: "delete" })} className="rounded-lg px-3 py-2.5 text-sm text-gray-500 hover:bg-gray-100">
              🗑️ {c.isMine ? t("撤回", "Withdraw") : t("删除", "Delete")}
            </button>
          )}
        </div>
        </div>
        )}
      </div>
    );
  };

  const selTotal = claimsTotal(selectedClaims);

  return (
    <div className={`space-y-4 ${selectedClaims.length ? "pb-24" : ""}`}>
      <div className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <h3 className="text-base font-semibold text-brand">{t("报销", "Expense Claims")}</h3>
          {tab !== "wages" && tabClaims.length > 1 && (
            <button
              type="button"
              onClick={() => setOpenClaims(tabClaims.every((c) => openClaims.has(c.claimCode)) ? new Set() : new Set(tabClaims.map((c) => c.claimCode)))}
              className="rounded-lg px-2.5 py-2 text-xs font-semibold text-brand hover:bg-brand-light sm:order-last"
            >
              {tabClaims.every((c) => openClaims.has(c.claimCode)) ? t("全部收起", "Fold all") : t("全部展开", "Open all")}
            </button>
          )}
          {canSubmit && (
            <button onClick={() => setShowForm(true)} className="btn-primary w-full py-2.5 sm:w-auto">
              {draftCount ? t(`继续填（草稿 ${draftCount} 笔）`, `Continue (${draftCount} in draft)`) : `➕ ${t("提交报销", "New claim")}`}
            </button>
          )}
        </div>

        {canSeeAll && (
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {(
              [
                ["PENDING", t("待审批", "Pending"), "text-amber-700"],
                ["RETURNED", t("退回修改", "Returned"), "text-red-600"],
                ["APPROVED", t("待付款", "To pay"), "text-blue-700"],
                ["PAID", t("已付款", "Paid"), "text-teal-700"],
                ["REJECTED", t("已拒绝", "Rejected"), "text-gray-500"],
              ] as const
            ).map(([k, label, cls]) => (
              <div key={k} className="rounded-lg bg-gray-50 p-2.5">
                <div className="text-xs text-gray-500">
                  {label} · {summary[k]?.count ?? 0}
                </div>
                <div className={`text-sm font-bold ${cls}`}>{fmtMoney(summary[k]?.amount ?? 0)}</div>
              </div>
            ))}
            {/* 维修工钱还没出钱的 — press to open the tab. */}
            <button type="button" onClick={() => setTab("wages")} className="rounded-lg bg-gray-50 p-2.5 text-left hover:bg-gray-100">
              <div className="text-xs text-gray-500">
                {t("维修待出钱", "Repairs to pay")} · {wages.filter((w) => !w.paidAt).length}
              </div>
              <div className="text-sm font-bold text-amber-700">{fmtMoney(wages.filter((w) => !w.paidAt).reduce((s, w) => s + (w.cost ?? 0), 0))}</div>
            </button>
          </div>
        )}

        {tabs.length > 1 && (
          <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {tabs.map((tb) => (
              <button
                key={tb.key}
                onClick={() => setTab(tb.key)}
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-semibold ${tab === tb.key ? "bg-brand text-white" : "bg-brand-light text-brand"}`}
              >
                {tb.label}
                {tb.count ? ` (${tb.count})` : ""}
              </button>
            ))}
          </div>
        )}

        <input className="input mb-1" placeholder={t("搜索：编号 / 名字 / 单位 / 房间", "Search: code / name / unit / room")} value={search} onChange={(e) => setSearch(e.target.value)} />
        {grouped && canApprove && tabClaims.length > 0 && (
          <p className="mt-1.5 text-xs text-gray-500">
            {tab === "review"
              ? t("打勾同一个人的几笔，可以一起批准；每笔也可以分开批 / 退回", "Tick one person's claims to approve them together, or handle each on its own")
              : t("打勾同一个人的几笔，一次记录付款（一笔转账）", "Tick one person's claims to record one transfer for them all")}
          </p>
        )}
        {error && <div className="mt-2 text-sm text-red-600">{error}</div>}
      </div>

      {tab === "wages" ? (
        <MaintenanceWages board={wageBoard} canPay={canPayWages} search={search} onChanged={load} openJob={openJob} payJob={payJob} />
      ) : tabClaims.length === 0 ? (
        <div className="rounded-xl bg-white p-8 text-center text-sm text-gray-400 shadow-sm">{t("没有报销记录", "No claims here")}</div>
      ) : (
        groups.map((g) => {
          const pickable = g.list.filter(selectable);
          return (
            <div key={g.id || "all"} className="space-y-3">
              {grouped && (
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="text-sm font-semibold text-gray-700">
                    {g.name} · {g.list.length} {t("笔", "")} · {fmtMoney(claimsTotal(g.list))}
                  </div>
                  {pickable.length > 1 && (
                    <button type="button" onClick={() => toggleGroup(g.list)} className="text-xs font-semibold text-brand underline">
                      {pickable.every((c) => selected.has(c.claimCode)) ? t("取消全选", "Clear") : t("全选这个人", "Select all")}
                    </button>
                  )}
                </div>
              )}
              <div className="grid gap-3 lg:grid-cols-2">{g.list.map(card)}</div>
            </div>
          );
        })
      )}

      {/* Room under the last card for the bar below. */}
      {selectedClaims.length > 0 && <div aria-hidden className="h-20" />}
      {selectedClaims.length > 0 && (
        // On the phone the bottom tab bar sits at the very bottom, so this bar goes just above it.
        <div className="fixed inset-x-0 bottom-[calc(3.3rem+env(safe-area-inset-bottom))] z-40 border-t border-gray-200 bg-white px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] md:bottom-0 md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-semibold">
                {selectedClaims[0].submittedByName} · {t(`${selectedClaims.length} 笔`, `${selectedClaims.length} claims`)}
              </div>
              <div className="text-gray-500">
                {t("合计", "Total")} <b className="text-gray-900">{fmtMoney(selTotal)}</b>
              </div>
            </div>
            <button type="button" onClick={() => setSelected(new Set())} className="text-sm text-gray-500">
              {t("取消", "Cancel")}
            </button>
            {tab === "review" ? (
              <button disabled={busy} onClick={() => setConfirm({ claims: selectedClaims, kind: "approve" })} className="btn-primary px-4 py-2.5">
                ✅ {t("一起批准", "Approve all")}
              </button>
            ) : (
              <button disabled={busy} onClick={() => startPay(selectedClaims)} className="btn-primary px-4 py-2.5">
                💰 {t("一起付款", "Pay together")}
              </button>
            )}
          </div>
        </div>
      )}

      {showForm && (
        <NewClaimSheet
          me={me}
          units={properties}
          canRead={canRead}
          people={people}
          showReason={role === "ADMIN" || role === "BOSS"}
          onClose={() => {
            setShowForm(false);
            setDraftCount(loadDraft(me)?.items.length ?? 0);
          }}
          onSubmitted={(allDone) => {
            if (allDone) {
              setShowForm(false);
              setTab("mine");
            }
            load();
          }}
        />
      )}

      {editing && (
        <EditClaimSheet
          claim={editing}
          units={properties}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      {reasonFor && (
        <Modal onClose={() => setReasonFor(null)}>
          <h3 className={`mb-2 text-base font-semibold ${reasonFor.kind === "reject" ? "text-red-600" : "text-amber-700"}`}>
            {reasonFor.kind === "reject" ? `❌ ${t("拒绝报销", "Reject claim")}` : `↩️ ${t("退回修改", "Return for changes")}`} {reasonFor.claim.claimCode}
          </h3>
          <p className="mb-2 text-sm text-gray-600">
            {reasonFor.claim.submittedByName} · {fmtMoney(reasonFor.claim.amount)}
          </p>
          <p className="mb-2 text-xs text-gray-500">
            {reasonFor.kind === "return"
              ? t("提交人改好后会用同一个编号重新提交。", "They fix it and resend it under the same code.")
              : t("拒绝了就不会付，提交人看得到原因。", "It won't be paid; they see the reason.")}
          </p>
          <label className="mb-1 block text-sm text-gray-600">{t("原因（提交人会看到）", "Reason (shown to submitter)")} *</label>
          <textarea className="input" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button
            className={`mt-3 w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${reasonFor.kind === "reject" ? "bg-red-600 hover:bg-red-700" : "bg-amber-600 hover:bg-amber-700"}`}
            disabled={!reason.trim() || busy}
            onClick={async () => {
              if (await act(reasonFor.claim, { action: reasonFor.kind, reason: reason.trim() })) setReasonFor(null);
            }}
          >
            {reasonFor.kind === "reject" ? t("确认拒绝", "Confirm reject") : t("确认退回", "Confirm return")}
          </button>
        </Modal>
      )}

      {paying && (
        <Modal onClose={() => !slipUploading && setPaying(null)}>
          <h3 className="mb-2 text-base font-semibold text-brand">💰 {t("记录已付款", "Record payment")}</h3>
          <p className="mb-1 text-sm text-gray-600">
            {t("付给", "To")} <b>{paying[0].submittedByName}</b> · <b>{fmtMoney(claimsTotal(paying))}</b>
            {paying.length > 1 && <span className="text-gray-500"> · {t(`${paying.length} 笔一起（一笔转账）`, `${paying.length} claims, one transfer`)}</span>}
          </p>
          <p className="mb-2 text-xs text-gray-400">{paying.map((c) => c.claimCode).join("、")}</p>
          {payee && (
            <div className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
              <div className="text-xs text-gray-500">{t("转去", "Transfer to")}</div>
              <div className="font-semibold">{payee.bankAccountName || "-"}</div>
              <div className="text-gray-600">
                {payee.bankName || "-"} · {payee.bankAccountNumber || "-"}
              </div>
              {payeeGaps.length > 0 && (
                <div className="mt-1 text-xs font-semibold text-red-600">
                  {t(
                    `还没有${payeeGaps.map((g) => PAYEE_GAP_LABELS[g].zh).join("、")}，付款单要有，先在「用户」补好才能记录付款`,
                    `Missing ${payeeGaps.map((g) => PAYEE_GAP_LABELS[g].en).join(", ")} — the voucher needs it. Add it under Users first.`
                  )}
                </div>
              )}
            </div>
          )}
          <div className="space-y-3">
            <PayCodeBox code={payCode.code} error={payCode.error} />
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-sm text-gray-600">{t("付款日期", "Date paid")} *</span>
                <input className="input" type="date" max={todayStr()} value={payForm.paidAt} onChange={(e) => setPayForm({ ...payForm, paidAt: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm text-gray-600">{t("方式", "Method")}</span>
                <select className="input" value={payForm.paidMethod} onChange={(e) => setPayForm({ ...payForm, paidMethod: e.target.value })}>
                  {PAY_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {locale === "en" ? m.en : m.value}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">{t("从哪个户口付", "Paid from (account)")}</span>
              <input className="input" maxLength={80} value={payForm.paidFrom} onChange={(e) => setPayForm({ ...payForm, paidFrom: e.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">{t("银行参考号码（可不填）", "Bank reference no. (optional)")}</span>
              <input className="input" maxLength={80} value={payForm.paidRef} onChange={(e) => setPayForm({ ...payForm, paidRef: e.target.value })} />
            </label>
            <div>
              <span className="mb-1 block text-sm text-gray-600">{t("转账截图（可不传）", "Transfer slip (optional)")}</span>
              {payForm.paidSlip ? (
                <div className="flex items-center gap-3">
                  <FileThumb url={payForm.paidSlip} onView={setViewing} />
                  <button className="text-sm text-gray-500 underline" onClick={() => setPayForm({ ...payForm, paidSlip: "" })}>
                    {t("移除", "Remove")}
                  </button>
                </div>
              ) : (
                <FilePicker onFiles={(f) => uploadSlip(f[0])} disabled={slipUploading} size="sm" />
              )}
              {slipUploading && <div className="mt-1 text-xs text-gray-400">{t("上传中…", "Uploading…")}</div>}
            </div>
            <button
              className="btn-primary w-full py-2.5"
              disabled={!payForm.paidAt || slipUploading || busy || !payCode.code || payeeGaps.length > 0}
              onClick={async () => {
                const r = await approveOrPay(paying, { action: "pay", ...payForm, voucher: payCode.code ?? "" });
                if (r) {
                  setPaying(null);
                  if (r.voucher) router.push(`/claim-vouchers/${r.voucher}`);
                }
              }}
            >
              {paying.length > 1 ? t(`确认已付 ${paying.length} 笔`, `Confirm ${paying.length} paid`) : t("确认已付款", "Confirm paid")}
            </button>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        open={!!confirm}
        danger={confirm?.kind !== "approve"}
        title={
          confirm?.kind === "approve"
            ? confirm.claims.length > 1
              ? t(`一起批准 ${confirm.claims.length} 笔？`, `Approve ${confirm.claims.length} claims?`)
              : t("批准报销？", "Approve claim?")
            : confirm?.kind === "unapprove"
              ? t("撤销批准？", "Undo approval?")
              : t("撤回 / 删除报销？", "Withdraw claim?")
        }
        message={
          confirm ? (
            <div className="text-sm">
              <div>
                {confirm.claims[0].submittedByName} · {confirm.claims.map((c) => c.claimCode).join("、")} · <b>{fmtMoney(claimsTotal(confirm.claims))}</b>
              </div>
              <div className="mt-1 text-gray-500">
                {confirm.kind === "approve"
                  ? t("批准后每笔会按单据日期记入那个单位（或公司）的支出和 P&L。", "Each is booked as an expense (and in the P&L) by its receipt date.")
                  : confirm.kind === "unapprove"
                    ? t("会回到待审批，并删除已记入的支出。", "It goes back to pending and the booked expense is removed.")
                    : t("删除后 10 秒内可以撤回。", "You can undo for 10 seconds.")}
              </div>
            </div>
          ) : (
            ""
          )
        }
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const c = confirm;
          setConfirm(null);
          if (!c) return;
          if (c.kind === "approve") await approveOrPay(c.claims, { action: "approve" });
          else if (c.kind === "unapprove") await act(c.claims[0], { action: "unapprove" });
          else await call(`/api/claims/${c.claims[0].claimCode}`, { method: "DELETE" });
        }}
      />

      {viewing && <Lightbox src={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
