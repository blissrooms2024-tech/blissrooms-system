"use client";

import { useState } from "react";
import Modal from "@/components/Modal";
import FilePicker from "@/components/FilePicker";
import Lightbox from "@/components/Lightbox";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtMoney } from "@/lib/format";
import { completionGaps, gapsText, MAX_FILES_PER_SLOT, overQuote, wageFromFiles } from "@/lib/repairWages";
import { FileThumb, uploadWageFiles } from "./claimFiles";
import { Place, type WageJob } from "./MaintenanceWages";

type Slot = "before" | "after" | "quotes" | "receipts";

/**
 * 报销 › 维修工钱 · 核对 one 外包 job (docs/RULES.md 第 31 条). What the repair person uploaded is
 * already here; Admin adds / removes files, fills 报价金额 (from the 报价单) and 实际金额 (from the
 * 收据). 工钱 = 实际金额; only a 报价单 → 报价金额. 「存好 · 完成（交去审核）」 only when nothing is missing.
 */
export default function WageJobSheet({ job, canEdit, onClose, onSaved }: { job: WageJob; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { t, locale } = useLanguage();
  const [files, setFiles] = useState<Record<Slot, string[]>>({
    before: job.files.before,
    after: job.files.after,
    quotes: job.files.quotes,
    receipts: job.files.receipts,
  });
  const [quote, setQuote] = useState(job.quoteAmount != null ? String(job.quoteAmount) : "");
  const [actual, setActual] = useState(job.actualAmount != null ? String(job.actualAmount) : "");
  const [busy, setBusy] = useState<Slot | "save" | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);

  const amount = (s: string) => (s.trim() && Number(s) > 0 ? Math.round(Number(s) * 100) / 100 : null);
  const now = {
    workerType: "OUTSOURCED" as const,
    photos: job.files.tenantPhotos,
    workerBeforePhotos: files.before,
    workerAfterPhotos: files.after,
    quoteUrls: files.quotes,
    receiptUrls: files.receipts,
    quoteAmount: amount(quote),
    actualAmount: amount(actual),
  };
  const gaps = completionGaps(now);
  const wage = wageFromFiles(now);
  const over = overQuote(now);

  async function add(slot: Slot, picked: File[]) {
    setBusy(slot);
    try {
      const urls: string[] = [];
      for (const f of picked) urls.push(...(await uploadWageFiles(f)));
      setFiles((m) => ({ ...m, [slot]: [...m[slot], ...urls].slice(0, MAX_FILES_PER_SLOT) }));
    } catch (e) {
      toast.danger(e instanceof Error ? e.message : t("上传失败", "Upload failed"));
    } finally {
      setBusy(null);
    }
  }

  async function save(submit: boolean) {
    setBusy("save");
    try {
      const res = await fetch(`/api/maintenance/${job.requestCode}/wage-files`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...files, quoteAmount: amount(quote), actualAmount: amount(actual), submit }),
      });
      const data = await res.json().catch(() => ({ success: false, message: t("系统出错，请稍后再试", "System error — please try again later") }));
      if (data.success) {
        toast.success(data.message);
        onSaved();
        onClose();
      } else toast.warning(data.message);
    } finally {
      setBusy(null);
    }
  }

  const block = (slot: Slot, title: string, hint?: string) => (
    <div>
      <div className="mb-1 text-sm font-semibold text-gray-700">
        {title} <span className="font-normal text-gray-400">({files[slot].length})</span>
      </div>
      {hint && <div className="mb-1 text-xs text-gray-500">{hint}</div>}
      <div className="flex flex-wrap gap-2">
        {files[slot].map((u) => (
          <div key={u} className="relative">
            <FileThumb url={u} onView={setZoom} />
            {canEdit && (
              <button
                type="button"
                onClick={() => setFiles((m) => ({ ...m, [slot]: m[slot].filter((x) => x !== u) }))}
                className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full bg-gray-700 text-xs leading-5 text-white"
                aria-label={t("拿掉", "Remove")}
              >
                ×
              </button>
            )}
          </div>
        ))}
        {canEdit && files[slot].length < MAX_FILES_PER_SLOT && (
          <FilePicker
            multiple
            accept="image/*,application/pdf"
            disabled={busy !== null}
            size="sm"
            label={busy === slot ? t("上传中…", "Uploading…") : t("+ 加", "+ Add")}
            onFiles={(f) => add(slot, f)}
          />
        )}
      </div>
    </div>
  );

  return (
    <Modal onClose={onClose} wide>
      <h3 className="text-lg font-bold text-brand">
        {t("核对维修工钱", "Check repair wage")} · {job.requestCode}
      </h3>
      <div className="mb-3 text-sm text-gray-600">
        <Place j={job} /> · {job.title} · 🔧 {job.worker || "-"}
      </div>

      <div className="space-y-4">
        {job.files.tenantPhotos.length > 0 ? (
          <div>
            <div className="mb-1 text-sm font-semibold text-gray-700">{t("修前照片（租客报修的）", "Before photos (from the tenant)")}</div>
            <div className="flex flex-wrap gap-2">
              {job.files.tenantPhotos.map((u) => (
                <FileThumb key={u} url={u} onView={setZoom} />
              ))}
            </div>
          </div>
        ) : (
          block("before", t("修前照片", "Before photos"), t("租客没有照片，要维修的人上传", "The tenant sent none — the repair person uploads them"))
        )}
        {block("after", t("修后照片（一定要）", "After photos (required)"))}
        {block("quotes", t("报价单", "Quotation"), t("PDF 每一页都会留", "Every page of a PDF is kept"))}
        <label className="block">
          <span className="mb-1 block text-sm text-gray-600">{t("报价金额 RM（有报价单要填）", "Quoted amount RM (needed with a quotation)")}</span>
          <input className="input" type="number" inputMode="decimal" min="0" step="0.01" disabled={!canEdit} value={quote} onChange={(e) => setQuote(e.target.value)} />
        </label>
        {block("receipts", t("收据", "Receipt"), t("PDF 每一页都会留", "Every page of a PDF is kept"))}
        <label className="block">
          <span className="mb-1 block text-sm text-gray-600">{t("实际金额 RM（有收据要填）", "Actual amount RM (needed with a receipt)")}</span>
          <input className="input" type="number" inputMode="decimal" min="0" step="0.01" disabled={!canEdit} value={actual} onChange={(e) => setActual(e.target.value)} />
        </label>

        <div className="rounded-lg bg-gray-50 p-3 text-sm">
          <div>
            {t("工钱", "Wage")}：<b>{wage ? fmtMoney(wage.amount) : "-"}</b>
            {wage && <span className="text-gray-500"> ({wage.basis === "RECEIPT" ? t("照收据的实际金额", "the receipt's actual amount") : t("照报价金额", "the quoted amount")})</span>}
          </div>
          {over > 0 && (
            <div className="mt-1 font-semibold text-red-600">
              {t(`实际比报价多 ${fmtMoney(over)} — 照收据记，存的时候会 email 全部股东`, `${fmtMoney(over)} more than quoted — recorded as the receipt says; every shareholder is emailed when saved`)}
            </div>
          )}
          {gaps.length > 0 ? (
            <div className="mt-1 text-amber-700">{gapsText(gaps, locale)}</div>
          ) : (
            <div className="mt-1 text-teal-700">{t("齐了，可以完成", "Nothing missing — ready")}</div>
          )}
        </div>
      </div>

      {canEdit && (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-semibold text-gray-600">
            {t("关闭", "Close")}
          </button>
          <button type="button" disabled={busy !== null} onClick={() => save(false)} className="rounded-lg bg-brand-light px-4 py-2 text-sm font-semibold text-brand">
            {t("存好", "Save")}
          </button>
          {job.status !== "PENDING_REVIEW" && (
            <button type="button" disabled={busy !== null || gaps.length > 0} onClick={() => save(true)} className="btn-primary px-4 py-2 text-sm disabled:opacity-40">
              {t("存好 · 完成（交去审核）", "Save · Done (send for review)")}
            </button>
          )}
        </div>
      )}
      {zoom && <Lightbox src={zoom} onClose={() => setZoom(null)} />}
    </Modal>
  );
}
