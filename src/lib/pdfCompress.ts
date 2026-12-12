"use client";

/**
 * Shrinks a PDF (a bank-transfer receipt, a payment slip) before upload by turning its pages
 * into one JPEG image — a phone "Save as PDF" receipt is often 1–5MB, the JPEG ~150–400KB.
 * Only the first few pages are kept: receipts are one page; anything longer is almost surely
 * the wrong file and still shows its first pages.
 *
 * Loaded on demand (pdf.js is large) and only in the browser. Returns null when the PDF can't
 * be read (password-protected, damaged…) so the caller can fall back to the original file.
 */

const MAX_PAGES = 3;
const MAX_WIDTH = 1400;
const MAX_TOTAL_HEIGHT = 5000;

export async function pdfToJpeg(file: File): Promise<File | null> {
  try {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await task.promise;
    try {
      const pages: HTMLCanvasElement[] = [];
      const n = Math.min(doc.numPages, MAX_PAGES);
      for (let i = 1; i <= n; i++) {
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, MAX_WIDTH / base.width) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        pages.push(canvas);
      }
      if (!pages.length) return null;

      // Stack the pages into one tall image, scaled down if it gets too tall.
      const width = Math.max(...pages.map((c) => c.width));
      const rawHeight = pages.reduce((h, c) => h + c.height, 0);
      const scale = Math.min(1, MAX_TOTAL_HEIGHT / rawHeight);
      const out = document.createElement("canvas");
      out.width = Math.round(width * scale);
      out.height = Math.round(rawHeight * scale);
      const octx = out.getContext("2d");
      if (!octx) return null;
      octx.fillStyle = "#fff";
      octx.fillRect(0, 0, out.width, out.height);
      let y = 0;
      for (const c of pages) {
        octx.drawImage(c, 0, y, c.width * scale, c.height * scale);
        y += c.height * scale;
      }

      let blob: Blob | null = null;
      for (const q of [0.75, 0.6, 0.5]) {
        blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/jpeg", q));
        if (!blob || blob.size <= 500 * 1024) break;
      }
      if (!blob || blob.size >= file.size) return null;
      return new File([blob], file.name.replace(/\.pdf$/i, "") + ".jpg", { type: "image/jpeg", lastModified: Date.now() });
    } finally {
      void task.destroy(); // also stops the worker
    }
  } catch {
    return null;
  }
}

/** Most pages kept from one 报价单 / 收据 PDF (docs/RULES.md 第 29、31 条). */
export const MAX_ALL_PAGES = 30;

/**
 * 维修工钱的报价单、收据 (docs/RULES.md 第 29、31 条): **every** page kept, each page its own
 * compressed JPEG (instead of the first 3 stacked into one). Null when the PDF can't be read.
 */
export async function pdfPagesToJpegs(file: File, maxPages = MAX_ALL_PAGES): Promise<File[] | null> {
  try {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await task.promise;
    try {
      const out: File[] = [];
      const n = Math.min(doc.numPages, maxPages);
      const base = file.name.replace(/\.pdf$/i, "");
      for (let i = 1; i <= n; i++) {
        const page = await doc.getPage(i);
        const one = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, MAX_WIDTH / one.width) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        let blob: Blob | null = null;
        for (const q of [0.75, 0.6, 0.5]) {
          blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
          if (!blob || blob.size <= 500 * 1024) break;
        }
        if (!blob) return null;
        out.push(new File([blob], `${base}-p${i}.jpg`, { type: "image/jpeg", lastModified: Date.now() }));
      }
      return out.length ? out : null;
    } finally {
      void task.destroy();
    }
  } catch {
    return null;
  }
}
