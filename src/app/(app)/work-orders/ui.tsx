"use client";
/** Shared by the work-order list, the order page, 师傅 and 设定. */
import { useState } from "react";
import { upload } from "@vercel/blob/client";
import Pill from "@/components/Pill";
import { compressImage, readAsDataURL, isCompressibleImage } from "@/lib/imageUpload";
import { STATUS_LABEL, STATUS_TONE, URGENCY, type Urgency, type WorkOrderStatus } from "@/lib/workOrders";

export async function api<T = Record<string, unknown>>(url: string, method: string, body?: unknown): Promise<{ success: boolean; message?: string } & T> {
  try {
    const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    return await res.json();
  } catch {
    return { success: false, message: "网络连接失败，请再试一次" } as { success: boolean; message?: string } & T;
  }
}

const readRaw = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

export const isVideoUrl = (u: string) => u.startsWith("/api/blob/media?") || /\.(mp4|mov|m4v|webm|3gp)($|[?&])/i.test(decodeURIComponent(u));
export const isPdfUrl = (u: string) => /\.pdf($|[^a-z])/i.test(decodeURIComponent(u));

/** Sends one file straight to storage (videos are too big to go through the app) and returns the
 * link to keep on the order. Photos are shrunk first. Without Blob storage (local dev) a small
 * file goes through the app instead. */
export async function uploadWorkOrderFile(file: File, onProgress?: (pct: number) => void): Promise<string> {
  const video = file.type.startsWith("video/");
  const body = isCompressibleImage(file) ? await compressImage(file) : file;
  const ext = (file.name.split(".").pop() || (video ? "mp4" : "jpg")).toLowerCase().replace(/[^a-z0-9]/g, "");
  try {
    const blob = await upload(`work-orders/${Date.now()}.${ext}`, body, {
      access: "private",
      handleUploadUrl: "/api/work-orders/upload",
      multipart: body.size > 20 * 1024 * 1024,
      onUploadProgress: onProgress ? (p) => onProgress(Math.round(p.percentage)) : undefined,
    });
    return `${video ? "/api/blob/media" : "/api/blob"}?u=${encodeURIComponent(blob.url)}`;
  } catch (e) {
    if (body.size > 3 * 1024 * 1024) throw new Error((e as Error).message || "上传失败");
    const dataUrl = file.type === "application/pdf" || isCompressibleImage(file) ? await readAsDataURL(file) : await readRaw(file);
    const res = await api<{ url: string }>("/api/work-orders/upload", "POST", { dataUrl });
    if (!res.success) throw new Error(res.message || "上传失败");
    return res.url;
  }
}

export function StatusPill({ status, t }: { status: string; t: (zh: string, en: string) => string }) {
  const s = status as WorkOrderStatus;
  return <Pill tone={STATUS_TONE[s] ?? "gray"}>{STATUS_LABEL[s] ? t(STATUS_LABEL[s].zh, STATUS_LABEL[s].en) : status}</Pill>;
}

export function UrgencyPill({ urgency, t }: { urgency: number; t: (zh: string, en: string) => string }) {
  const u = URGENCY[urgency as Urgency];
  if (!u) return null;
  return <Pill tone={urgency === 1 ? "rose" : urgency === 2 ? "amber" : "gray"}>{`${urgency} ${t(u.zh, u.en)}`}</Pill>;
}

/** One uploaded file: a video plays in place, a photo opens big, a PDF opens in a new tab. */
export function MediaThumb({ url, onRemove }: { url: string; onRemove?: () => void }) {
  const [big, setBig] = useState(false);
  return (
    <div className="relative">
      {isVideoUrl(url) ? (
        <video src={url} controls playsInline preload="metadata" className="h-32 w-44 rounded-lg bg-black object-contain" />
      ) : isPdfUrl(url) ? (
        <a href={url} target="_blank" rel="noreferrer" className="flex h-20 w-20 flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-xs text-gray-600">
          <span className="text-2xl">📄</span>PDF
        </a>
      ) : (
        <button type="button" onClick={() => setBig(true)} className="h-20 w-20 overflow-hidden rounded-lg border border-gray-200">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="" className="h-full w-full object-cover" />
        </button>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label="删除" className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-xs text-gray-500 shadow ring-1 ring-gray-200 hover:text-rose-600">
          ×
        </button>
      )}
      {big && (
        <button type="button" onClick={() => setBig(false)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="" className="max-h-full max-w-full rounded-lg" />
        </button>
      )}
    </div>
  );
}

/** "YYYY-MM-DDTHH:mm" for a datetime-local input, in the phone's own time. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
