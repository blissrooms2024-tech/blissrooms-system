"use client";
import { useEffect, useRef, useState } from "react";
import Lightbox from "@/components/Lightbox";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { IconAlert, IconCamera, IconCheck, IconPlus, IconRefresh, IconUpload, IconX } from "@/components/icons";
import { fmtDate, fmtMoney } from "@/lib/format";
import { expenseCategoryLabelLocale } from "@/lib/config";
import { CLAIM_CATEGORIES } from "@/lib/claims";
import { isOversized } from "@/lib/imageUpload";
import { groupOf, type Reading, type UnitMatch } from "@/lib/receiptMatch";
import UnitRoomSelect, { COMPANY_GROUP, pickGroup, unitLabel, type UnitRoomValue } from "@/components/UnitRoomSelect";
import { CodePill, UnitRef, useCodeText } from "@/components/RoomRef";
import { FileThumb, MAX_RECEIPTS, todayStr, uploadClaimFile } from "./claimFiles";

export interface ClaimUnit {
  propertyCode: string;
  name: string;
  building: string | null;
  unitNo: string | null;
  rooms: { roomCode: string }[];
}

export interface SameAs {
  claimCode: string;
  submittedByName: string;
  amount: number;
  expenseDate: string;
  status: string;
}

/** One claim on the form — saved as a draft on the phone until it's sent. */
export interface ClaimDraft {
  /** Also the claim's clientKey: sending it twice can't make two claims. */
  key: string;
  photos: string[];
  amount: string;
  /** Empty until picked (or read off the receipt): the P&L month comes from it. */
  date: string;
  merchant: string;
  receiptNo: string;
  /** Empty = 「— 请选择 —」. */
  category: string;
  customLabel: string;
  notes: string;
  pick: UnitRoomValue;
  readToken: string;
  /** The photos the last read was for, so a restored draft isn't read (and charged) again. */
  readFor: string;
  /** The total the receipt was read as, to flag a changed amount. */
  readAmount: number | null;
  /** Typed by hand — a read never overwrites these. */
  touched: string[];
  pickedByHand: boolean;
}

export const newDraft = (): ClaimDraft => ({
  key: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  photos: [],
  amount: "",
  date: "",
  merchant: "",
  receiptNo: "",
  category: "",
  customLabel: "",
  notes: "",
  pick: { group: "", unit: "", room: "" },
  readToken: "",
  readFor: "",
  readAmount: null,
  touched: [],
  pickedByHand: false,
});

/** True once anything has been put in. */
export const draftHasContent = (d: ClaimDraft) => !!(d.photos.length || d.amount || d.merchant || d.notes || d.pick.group);

/** What's still missing before it can be sent (null = ready). */
export function draftProblem(d: ClaimDraft, t: (zh: string, en: string) => string): string | null {
  if (!d.photos.length) return t("先拍单据（或从相册选）", "Snap the receipt first (or pick one)");
  if (!d.pick.group) return t("选楼盘（或公司开销）", "Choose the building (or company)");
  if (d.pick.group !== COMPANY_GROUP && !d.pick.unit) return t("选单位号码", "Choose the unit number");
  if (!(Number(d.amount) > 0)) return t("请填金额", "Please enter the amount");
  if (!d.date) return t("请选单据日期", "Choose the receipt date");
  if (!d.category) return t("请选类别", "Choose the category");
  if (d.category === "OTHER" && !d.customLabel.trim()) return t("「其他」类型要填支出名称", 'Name the expense for "Other"');
  return null;
}

/** The body the API takes for one claim. */
export const draftBody = (d: ClaimDraft) => ({
  amount: d.amount,
  expenseDate: d.date,
  merchant: d.merchant,
  receiptNo: d.receiptNo,
  category: d.category,
  customLabel: d.customLabel,
  notes: d.notes,
  propertyCode: d.pick.group === COMPANY_GROUP ? "" : d.pick.unit,
  roomCode: d.pick.group === COMPANY_GROUP ? "" : d.pick.room,
  receipts: d.photos,
});

type ReadState = { s: "idle" } | { s: "reading" } | { s: "done"; reading: Reading; unit: UnitMatch; sameAs: SameAs[] } | { s: "failed"; reason: string };

interface Upload {
  id: number;
  file: File;
  state: "uploading" | "failed";
  error?: string;
}

const STATUS_ZH: Record<string, string> = { PENDING: "等审批", RETURNED: "退回修改", APPROVED: "已批准", PAID: "已付款" };
const STATUS_EN: Record<string, string> = { PENDING: "pending", RETURNED: "returned", APPROVED: "approved", PAID: "paid" };

export function useDupeLine() {
  const { locale } = useLanguage();
  return (c: SameAs) =>
    `${c.claimCode} · ${c.submittedByName} · ${fmtMoney(c.amount)} · ${fmtDate(c.expenseDate)} · ${
      locale === "en" ? (STATUS_EN[c.status] ?? c.status) : (STATUS_ZH[c.status] ?? c.status)
    }`;
}

/**
 * One claim's fields, photo first: snap the receipt, Claude reads the amount, date, shop and what
 * was bought (when reading is switched on), and meanwhile the person picks the condo, then the
 * unit. Anything read can still be changed; anything typed by hand is never overwritten by a read.
 * Each photo shows 上传中 / 已完成 / 失败 (with 重试) on its own.
 */
export default function ClaimItemFields({
  value,
  onChange,
  units,
  canRead,
  showReason = false,
  onBusy,
}: {
  value: ClaimDraft;
  /** Functional update, so a read finishing late never undoes typing done meanwhile. */
  onChange: (fn: (prev: ClaimDraft) => ClaimDraft) => void;
  units: ClaimUnit[];
  canRead: boolean;
  showReason?: boolean;
  /** Tells the parent while photos are uploading or being read (to hold the Submit button). */
  onBusy?: (busy: boolean) => void;
}) {
  const codeText = useCodeText();
  const { t, locale } = useLanguage();
  const toast = useToast();
  const dupeLine = useDupeLine();
  const d = value;

  const [uploads, setUploads] = useState<Upload[]>([]);
  const [read, setRead] = useState<ReadState>({ s: "idle" });
  const [viewing, setViewing] = useState<string | null>(null);
  const readSeq = useRef(0);
  const uploadSeq = useRef(0);
  const uploading = uploads.filter((u) => u.state === "uploading").length;

  const onBusyRef = useRef(onBusy);
  useEffect(() => {
    onBusyRef.current = onBusy;
  });
  const isBusy = uploading > 0 || read.s === "reading";
  useEffect(() => {
    onBusyRef.current?.(isBusy);
  }, [isBusy]);

  function set<K extends keyof ClaimDraft>(k: K, v: ClaimDraft[K]) {
    onChange((prev) => ({ ...prev, [k]: v, touched: prev.touched.includes(k as string) ? prev.touched : [...prev.touched, k as string] }));
  }

  function pickByHand(v: UnitRoomValue) {
    onChange((prev) => ({ ...prev, pick: v, pickedByHand: true }));
  }

  // Fill in what was read — but never over something typed by hand.
  function apply(r: Reading, m: UnitMatch, token: string, readFor: string) {
    onChange((prev) => {
      const next: ClaimDraft = { ...prev, readToken: token, readFor, readAmount: r.amount };
      const put = (k: "amount" | "date" | "merchant" | "receiptNo" | "notes" | "customLabel", v: string | null) => {
        if (v && !prev.touched.includes(k)) next[k] = v;
      };
      put("amount", r.amount != null ? r.amount.toFixed(2) : null);
      put("date", r.date);
      put("merchant", r.merchant);
      put("receiptNo", r.receiptNo);
      if (r.category && !prev.touched.includes("category")) {
        next.category = r.category;
        if (r.category === "OTHER") put("customLabel", r.otherLabel);
      }
      put("notes", r.items);
      if (!prev.pickedByHand) {
        const u = m.propertyCode ? units.find((x) => x.propertyCode === m.propertyCode) : undefined;
        if (u) next.pick = { group: groupOf(u), unit: u.propertyCode, room: "" };
        else if (m.building && units.some((x) => groupOf(x) === m.building)) next.pick = pickGroup(units, m.building);
      }
      return next;
    });
  }

  // Read the photos once they're all up (again whenever a page is added or removed) — not for a
  // restored draft whose photos were already read.
  const photoKey = d.photos.join("|");
  useEffect(() => {
    if (!canRead || !d.photos.length || uploading > 0 || d.readFor === photoKey) return;
    const seq = ++readSeq.current;
    const timer = setTimeout(async () => {
      setRead({ s: "reading" });
      try {
        const res = await fetch("/api/claims/read", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ receipts: d.photos, locale }),
        });
        const data = await res.json();
        if (seq !== readSeq.current) return;
        if (data.success && !data.available) return setRead({ s: "idle" });
        if (!data.success || !data.reading) return setRead({ s: "failed", reason: data.reason ?? data.message ?? "" });
        setRead({ s: "done", reading: data.reading, unit: data.unit, sameAs: data.sameAs ?? [] });
        apply(data.reading, data.unit, data.readToken, photoKey);
      } catch {
        if (seq === readSeq.current) setRead({ s: "failed", reason: "network" });
      }
    }, 250);
    return () => clearTimeout(timer);
    // apply() reads props that don't change while the form is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRead, photoKey, uploading, locale]);

  async function upload(u: Upload) {
    setUploads((list) => list.map((x) => (x.id === u.id ? { ...x, state: "uploading", error: undefined } : x)));
    try {
      const url = await uploadClaimFile(u.file);
      setUploads((list) => list.filter((x) => x.id !== u.id));
      onChange((prev) => ({ ...prev, photos: [...prev.photos, url] }));
    } catch (e) {
      setUploads((list) => list.map((x) => (x.id === u.id ? { ...x, state: "failed", error: (e as Error).message } : x)));
    }
  }

  function addFiles(files: File[]) {
    if (!files.length) return;
    const room = MAX_RECEIPTS - d.photos.length - uploads.length;
    const list = files.slice(0, Math.max(0, room));
    if (list.length < files.length) toast.warning(t(`最多 ${MAX_RECEIPTS} 个文件`, `Max ${MAX_RECEIPTS} files`));
    const fresh: Upload[] = [];
    for (const file of list) {
      if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
        toast.warning(t(`${file.name} 不是照片或 PDF，已跳过`, `${file.name} is not a photo or PDF — skipped`));
        continue;
      }
      if (isOversized(file)) {
        toast.warning(t(`${file.name} 太大，请压缩 PDF 或截图`, `${file.name} is too big — compress the PDF or use a screenshot`));
        continue;
      }
      fresh.push({ id: ++uploadSeq.current, file, state: "uploading" });
    }
    if (!fresh.length) return;
    setUploads((u) => [...u, ...fresh]);
    // One at a time: each photo is its own request, well under Vercel's size limit.
    (async () => {
      for (const u of fresh) await upload(u);
    })();
  }

  function removePhoto(url: string) {
    onChange((prev) => ({ ...prev, photos: prev.photos.filter((x) => x !== url) }));
    if (d.photos.length === 1) {
      readSeq.current++;
      setRead({ s: "idle" });
    }
  }

  const done = read.s === "done" ? read : null;
  const readAmount = d.readAmount;
  const amountDiffers = readAmount != null && d.amount !== "" && Math.abs(Number(d.amount) - readAmount) >= 0.01;
  const matchedUnit = done?.unit.propertyCode ? units.find((u) => u.propertyCode === done.unit.propertyCode) : undefined;
  const matched = done && !d.pickedByHand && done.unit.via && (done.unit.propertyCode ? d.pick.unit === done.unit.propertyCode : d.pick.group === done.unit.building);
  const pickedCode = d.pick.group === COMPANY_GROUP ? "" : d.pick.room ? codeText.room(d.pick.room) : codeText.unit(d.pick.unit);
  const suggestOther = done && d.pickedByHand && matchedUnit && d.pick.unit !== matchedUnit.propertyCode;
  const hasFiles = d.photos.length + uploads.length > 0;

  const fileInput = (props: { capture?: boolean; multiple?: boolean }) => (
    <input
      type="file"
      accept={props.capture ? "image/*" : "image/*,application/pdf"}
      capture={props.capture ? "environment" : undefined}
      multiple={props.multiple}
      className="sr-only"
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        addFiles(files);
      }}
    />
  );

  return (
    <div className="space-y-4">
      {/* 1 — the receipt */}
      {!hasFiles ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-brand/40 bg-brand-light/50 px-3 py-5 text-brand focus-within:ring-4 focus-within:ring-brand/20">
            <IconCamera size={28} />
            <span className="text-sm font-semibold">{t("拍单据", "Snap receipt")}</span>
            {fileInput({ capture: true })}
          </label>
          <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-gray-300 bg-gray-50 px-3 py-5 text-gray-600 focus-within:ring-4 focus-within:ring-brand/20">
            <IconUpload size={26} />
            <span className="text-sm font-semibold">{t("从相册 / PDF", "Gallery / PDF")}</span>
            {fileInput({ multiple: true })}
          </label>
          {canRead && (
            <p className="col-span-2 text-center text-xs text-brand/75">{t("金额、日期、店名会自动读出来", "Amount, date and shop fill themselves in")}</p>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {d.photos.map((u) => (
              <div key={u} className="relative">
                <FileThumb url={u} onView={setViewing} />
                <span className="absolute bottom-0.5 left-0.5 grid h-4 w-4 place-items-center rounded-full bg-teal-600 text-white" title={t("已完成", "Uploaded")}>
                  <IconCheck size={10} />
                </span>
                <button
                  type="button"
                  onClick={() => removePhoto(u)}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-gray-800 text-white"
                  aria-label={t("移除", "Remove")}
                >
                  <IconX size={12} />
                </button>
              </div>
            ))}
            {uploads.map((u) =>
              u.state === "uploading" ? (
                <div key={u.id} className="flex h-16 w-16 animate-pulse items-center justify-center rounded-lg bg-gray-100 text-center text-[11px] text-gray-500">
                  {t("上传中…", "Uploading…")}
                </div>
              ) : (
                <div key={u.id} className="relative flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-lg border border-red-200 bg-red-50 text-[11px] text-red-600">
                  <span>{t("失败", "Failed")}</span>
                  <button type="button" onClick={() => upload(u)} className="flex items-center gap-0.5 font-semibold underline">
                    <IconRefresh size={11} />
                    {t("重试", "Retry")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setUploads((l) => l.filter((x) => x.id !== u.id))}
                    className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-gray-800 text-white"
                    aria-label={t("移除", "Remove")}
                  >
                    <IconX size={12} />
                  </button>
                </div>
              )
            )}
            {d.photos.length + uploads.length < MAX_RECEIPTS && (
              <>
                <label className="flex h-16 w-16 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-gray-300 text-[11px] text-gray-500 hover:border-brand/50 hover:text-brand">
                  <IconCamera size={18} />
                  {t("拍一页", "Snap")}
                  {fileInput({ capture: true })}
                </label>
                <label className="flex h-16 w-16 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-gray-300 text-[11px] text-gray-500 hover:border-brand/50 hover:text-brand">
                  <IconPlus size={18} />
                  {t("加一页", "Add page")}
                  {fileInput({ multiple: true })}
                </label>
              </>
            )}
          </div>
          {uploads.some((u) => u.state === "failed") && (
            <p className="text-xs text-red-600">
              {t("有照片上传失败（讯号不好？），按「重试」再传一次", "A photo didn't upload (weak signal?) — tap Retry")}
            </p>
          )}

          {read.s === "reading" && (
            <p className="flex items-center gap-2 text-[13px] text-brand" role="status">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
              {t("正在读单据…你可以先选单位", "Reading the receipt… pick the unit meanwhile")}
            </p>
          )}
          {done && done.reading.readable && (
            <p className="flex items-center gap-1.5 text-[13px] text-teal-700" role="status">
              <IconCheck size={15} />
              {t("读好了，金额、日期、类别请再看一眼", "Read — please check the amount, date and category")}
            </p>
          )}
          {((done && !done.reading.readable) || read.s === "failed") && (
            <p className="flex items-center gap-1.5 text-[13px] text-amber-700" role="status">
              <IconAlert size={15} />
              {t("读不到金额，请自己填（或拍清楚一点再加一页）", "Couldn't read the total — type it in (or add a clearer photo)")}
              {showReason && read.s === "failed" && read.reason && <span className="text-gray-400">({read.reason})</span>}
            </p>
          )}
          {done?.reading.note && <p className="text-xs text-amber-700">{done.reading.note}</p>}
        </div>
      )}

      {done && done.sameAs.length > 0 && (
        <div className="rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900">
          <p className="flex items-center gap-1.5 font-semibold">
            <IconAlert size={15} />
            {t("这张单据好像已经报过", "This receipt may already be claimed")}
          </p>
          {done.sameAs.map((c) => (
            <p key={c.claimCode} className="mt-0.5 text-xs text-amber-800">
              {dupeLine(c)}
            </p>
          ))}
        </div>
      )}

      {/* 2 — which unit: 楼盘, then the unit number, then the room */}
      <div>
        <UnitRoomSelect units={units} value={d.pick} onChange={pickByHand} company />
        {pickedCode && (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-gray-500">
            {d.pick.room ? "Room code" : "Unit code"} <CodePill code={pickedCode} title={d.pick.room ? "Room code" : "Unit code"} />
          </p>
        )}
        {matched && (
          <p className="mt-1.5 flex items-center gap-1 text-xs text-teal-700">
            <IconCheck size={14} />
            {done!.unit.via === "account"
              ? t(`按户口号 ${done!.unit.detail} 选好了`, `Picked from account ${done!.unit.detail}`)
              : t("按单据上的地址选好了", "Picked from the address on the receipt")}
          </p>
        )}
        {suggestOther && (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-amber-800">
            {t(`单据上看起来是 ${groupOf(matchedUnit)} · ${unitLabel(matchedUnit)}`, `The receipt looks like ${groupOf(matchedUnit)} · ${unitLabel(matchedUnit)}`)}
            <UnitRef propertyCode={matchedUnit.propertyCode} />
            <button
              type="button"
              onClick={() => pickByHand({ group: groupOf(matchedUnit), unit: matchedUnit.propertyCode, room: "" })}
              className="font-semibold text-brand underline"
            >
              {t("改成这个", "Use it")}
            </button>
          </p>
        )}
      </div>

      {/* 3 — what the receipt says */}
      <div className="space-y-3">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)] gap-2">
          <label className="block min-w-0">
            <span className="mb-1 block text-sm text-gray-600">{t("金额", "Amount")}</span>
            <span className="relative block">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">RM</span>
              <input
                className="input pl-11 text-lg font-semibold"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={d.amount}
                onChange={(e) => set("amount", e.target.value)}
              />
            </span>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-sm text-gray-600">{t("单据日期", "Receipt date")}</span>
            <input
              className={`input ${d.date ? "" : "text-gray-400"}`}
              type="date"
              max={todayStr()}
              value={d.date}
              onChange={(e) => set("date", e.target.value)}
              aria-label={t("单据日期（请选择）", "Receipt date (choose)")}
            />
            {!d.date && <span className="mt-0.5 block text-[11px] text-gray-400">{t("— 请选择 —", "— Choose —")}</span>}
          </label>
        </div>
        {amountDiffers && (
          <p className="-mt-1.5 text-xs text-amber-700">
            {t(`单据上是 ${fmtMoney(readAmount!)}，审批的人会看到你改过`, `The receipt says ${fmtMoney(readAmount!)}; the approver will see it was changed`)}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0">
            <span className="mb-1 block text-sm text-gray-600">{t("店名 / 付给谁", "Shop / paid to")}</span>
            <input className="input" maxLength={80} placeholder={t("例如 MR DIY", "e.g. MR DIY")} value={d.merchant} onChange={(e) => set("merchant", e.target.value)} />
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-sm text-gray-600">{t("类别", "Category")}</span>
            <select className={`input ${d.category ? "" : "text-gray-400"}`} value={d.category} onChange={(e) => set("category", e.target.value)}>
              <option value="">{t("— 请选择 —", "— Choose —")}</option>
              {CLAIM_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {expenseCategoryLabelLocale(c, undefined, locale)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {d.category === "OTHER" && (
          <label className="block">
            <span className="mb-1 block text-sm text-gray-600">{t("支出名称", "Expense name")}</span>
            <input className="input" maxLength={60} placeholder={t("例如 灭虫费", "e.g. Pest control")} value={d.customLabel} onChange={(e) => set("customLabel", e.target.value)} />
          </label>
        )}
        <label className="block">
          <span className="mb-1 block text-sm text-gray-600">
            {t("买了什么 / 备注", "What for / notes")}
            {d.receiptNo && <span className="ml-1.5 text-xs text-gray-400">{t(`单号 ${d.receiptNo}`, `Receipt ${d.receiptNo}`)}</span>}
          </span>
          <textarea
            className="input"
            rows={2}
            maxLength={500}
            placeholder={t("例如 PXC-02 换灯泡", "e.g. New bulbs for PXC-02")}
            value={d.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </label>
      </div>
      {viewing && <Lightbox src={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
