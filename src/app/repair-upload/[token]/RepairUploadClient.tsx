"use client";

import { useCallback, useEffect, useState } from "react";
import FilePicker from "@/components/FilePicker";
import { readAsDataURLs } from "@/lib/imageUpload";
import type { UploadSlot } from "@/lib/repairWages";

interface Job {
  requestCode: string;
  roomRef: string;
  area: string | null;
  title: string;
  building: string | null;
  unit: string | null;
  assignedTo: string;
  slots: UploadSlot[];
  counts: Partial<Record<UploadSlot, number>>;
}

/** Chinese + Malay: the people opening this are contractors and their workers. */
const SLOT_TEXT: Record<UploadSlot, { zh: string; ms: string; hint?: string }> = {
  after: { zh: "修后照片（一定要）", ms: "Gambar selepas kerja (wajib)" },
  before: { zh: "修前照片", ms: "Gambar sebelum kerja" },
  quote: { zh: "报价单", ms: "Sebut harga (quotation)", hint: "照片或 PDF · Gambar atau PDF" },
  receipt: { zh: "收据", ms: "Resit / invois", hint: "照片或 PDF · Gambar atau PDF" },
};

/**
 * 师傅上传链接 (docs/RULES.md 第 31 条): 修后照片、修前照片（租客没有才要）、报价单、收据, each several
 * photos or PDFs, compressed on the phone first (第 29 条; a PDF keeps every page). Only the job, the
 * Room code, the building and unit and who it's assigned to are shown — no tenant details, no amounts.
 */
export default function RepairUploadClient({ token }: { token: string }) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<UploadSlot | null>(null);
  const [done, setDone] = useState<Partial<Record<UploadSlot, number>>>({});
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const d = await fetch(`/api/repair-upload/${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .catch(() => ({ success: false, message: "网络出错，请再试 / Ralat rangkaian, cuba lagi" }));
    if (d.success) setJob(d.job);
    else setError(d.message);
  }, [token]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function upload(slot: UploadSlot, files: File[]) {
    setBusy(slot);
    setMsg("");
    let sent = 0;
    try {
      for (const f of files) {
        for (const dataUrl of await readAsDataURLs(f)) {
          const d = await fetch(`/api/repair-upload/${encodeURIComponent(token)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ slot, dataUrl }),
          })
            .then((r) => r.json())
            .catch(() => ({ success: false, message: "网络出错，请再试 / Ralat rangkaian, cuba lagi" }));
          if (!d.success) throw new Error(d.message);
          sent++;
        }
      }
      setMsg(`✅ 上传了 ${sent} 个 / ${sent} fail dimuat naik`);
    } catch (e) {
      setMsg(`⚠️ ${e instanceof Error ? e.message : String(e)}${sent ? `（已上传 ${sent} 个 / ${sent} berjaya）` : ""}`);
    } finally {
      setDone((m) => ({ ...m, [slot]: (m[slot] ?? 0) + sent }));
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto w-full max-w-lg flex-1 p-4">
      <div className="mb-4 text-lg font-bold text-brand">🏠 Bliss Rooms</div>
      {error ? (
        <div className="card text-sm text-red-600">{error}</div>
      ) : !job ? (
        <div className="card text-sm text-gray-500">载入中… / Memuatkan…</div>
      ) : (
        <div className="space-y-3">
          <div className="card">
            <div className="text-xs text-gray-400">{job.requestCode}</div>
            <div className="text-xl font-bold">{job.roomRef}</div>
            <div className="mt-1 text-base">{job.title}</div>
            <dl className="mt-2 grid grid-cols-[6.5rem_1fr] gap-y-1 text-sm">
              <dt className="text-gray-500">楼盘 / Bangunan</dt>
              <dd>{job.building ?? "-"}</dd>
              <dt className="text-gray-500">单位 / Unit</dt>
              <dd>
                {job.unit ?? "-"}
                {job.area === "COMMON" ? "（公共区域 / kawasan bersama）" : job.area === "UNIT" ? "（整个单位 / seluruh unit）" : ""}
              </dd>
              <dt className="text-gray-500">指派给 / Untuk</dt>
              <dd>{job.assignedTo || "-"}</dd>
            </dl>
          </div>

          {job.slots.map((s) => {
            const n = (job.counts[s] ?? 0) + (done[s] ?? 0);
            return (
              <div key={s} className="card">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">{SLOT_TEXT[s].zh}</div>
                    <div className="text-sm text-gray-500">{SLOT_TEXT[s].ms}</div>
                    {SLOT_TEXT[s].hint && <div className="text-xs text-gray-400">{SLOT_TEXT[s].hint}</div>}
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${n ? "bg-teal-50 text-teal-800" : "bg-amber-50 text-amber-800"}`}>
                    {n ? `已传 ${n} · ${n} dimuat naik` : "还没传 · Belum"}
                  </span>
                </div>
                <div className="mt-2.5">
                  <FilePicker
                    multiple
                    accept={s === "quote" || s === "receipt" ? "image/*,application/pdf" : "image/*"}
                    disabled={busy !== null}
                    label={busy === s ? "上传中… / Memuat naik…" : "📷 选照片 / Pilih gambar"}
                    onFiles={(f) => upload(s, f)}
                  />
                </div>
              </div>
            );
          })}

          {msg && <div className="card text-sm">{msg}</div>}
          <p className="px-1 text-xs text-gray-500">
            上传前系统会先压缩。不用填金额。传好就可以关掉这一页。
            <br />
            Fail akan dimampatkan dahulu. Tidak perlu isi jumlah. Boleh tutup halaman ini selepas selesai.
          </p>
        </div>
      )}
    </main>
  );
}
