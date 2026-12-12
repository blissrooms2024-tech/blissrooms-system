"use client";

import { useState } from "react";
import FilePicker from "@/components/FilePicker";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { isPdfUrl } from "@/lib/format";
import { MAX_FILES_PER_SLOT } from "@/lib/repairWages";
import { uploadClaimFile } from "../claims/claimFiles";

type Slot = "before" | "after";

/** 修前、修后照片 on a repair card (docs/RULES.md 第 31 条). Boss / Admin can add or take off photos
 *  here for any job still open — in-house jobs too, and older jobs that never had them (Chloe
 *  12/12/2026). The tenant's report photos already count as 修前. Photos are compressed before
 *  upload (第 29 条). */
export default function RepairPhotos({
  requestCode,
  before,
  after,
  tenantHasPhotos,
  canEdit,
  onZoom,
  onSaved,
}: {
  requestCode: string;
  before: string[];
  after: string[];
  tenantHasPhotos: boolean;
  canEdit: boolean;
  onZoom: (url: string) => void;
  onSaved: () => void;
}) {
  const { t } = useLanguage();
  const toast = useToast();
  const [busy, setBusy] = useState<Slot | null>(null);
  const [removing, setRemoving] = useState<{ slot: Slot; url: string } | null>(null);

  async function save(slot: Slot, list: string[]): Promise<boolean> {
    const data = await fetch(`/api/maintenance/${requestCode}/wage-files`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [slot]: list }),
    })
      .then((res) => res.json())
      .catch(() => ({ success: false, message: t("网络不稳，请再试一次", "Connection dropped — try again") }));
    if (!data.success) toast.danger(data.message);
    return !!data.success;
  }

  async function add(slot: Slot, files: File[]) {
    const current = slot === "before" ? before : after;
    const room = MAX_FILES_PER_SLOT - current.length;
    if (room <= 0) return toast.warning(t(`最多 ${MAX_FILES_PER_SLOT} 张`, `At most ${MAX_FILES_PER_SLOT}`));
    setBusy(slot);
    try {
      const urls: string[] = [];
      for (const f of files.slice(0, room)) urls.push(await uploadClaimFile(f));
      if (urls.length && (await save(slot, [...current, ...urls]))) {
        toast.success(t("✅ 照片已上传", "✅ Photos uploaded"));
        onSaved();
      }
    } catch (e) {
      toast.danger(e instanceof Error ? e.message : t("上传失败", "Upload failed"));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!removing) return;
    const { slot, url } = removing;
    setRemoving(null);
    setBusy(slot);
    try {
      if (await save(slot, (slot === "before" ? before : after).filter((u) => u !== url))) onSaved();
    } finally {
      setBusy(null);
    }
  }

  if (!canEdit && !before.length && !after.length) return null;

  const block = (slot: Slot, list: string[], label: string, hint?: string) => (
    <div className="min-w-0">
      <div className="mb-1 text-xs text-gray-500">
        {label}
        {hint && <span className="text-gray-400"> · {hint}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {list.map((p) => (
          <div key={p} className="relative">
            {isPdfUrl(p) ? (
              <a
                href={p}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-12 w-12 flex-col items-center justify-center rounded border border-gray-200 bg-gray-50 text-[10px] font-semibold text-brand hover:bg-gray-100"
              >
                📄 PDF
              </a>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p} alt="" onClick={() => onZoom(p)} className="h-12 w-12 cursor-pointer rounded object-cover" />
            )}
            {canEdit && (
              <button
                type="button"
                aria-label={t("拿掉这张", "Remove this one")}
                disabled={!!busy}
                onClick={() => setRemoving({ slot, url: p })}
                className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-gray-700 text-[11px] leading-none text-white"
              >
                ×
              </button>
            )}
          </div>
        ))}
        {canEdit && (
          <FilePicker
            size="sm"
            multiple
            accept="image/*"
            disabled={!!busy}
            onFiles={(f) => add(slot, f)}
            label={busy === slot ? t("上传中…", "Uploading…") : t("上传", "Upload")}
          />
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="mt-2 flex flex-wrap gap-4 border-t border-gray-100 pt-2">
        {block("before", before, t("修前照片", "Before photos"), tenantHasPhotos ? t("租客报修的照片已经算", "the tenant's report photos count") : undefined)}
        {block("after", after, t("修后照片", "After photos"), canEdit && !after.length ? t("完成前一定要有", "needed before it's done") : undefined)}
      </div>
      <ConfirmDialog
        open={!!removing}
        title={t("拿掉这张照片？", "Remove this photo?")}
        message={t("拿掉之后可以再上传。", "You can upload it again afterwards.")}
        confirmLabel={t("拿掉", "Remove")}
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}
