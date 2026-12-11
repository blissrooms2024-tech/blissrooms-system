import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { COMPANY } from "@/lib/config";
import { pdfSafe } from "@/lib/ownerReport";
import { lineLabel, quoteDateText, quoteRangeText, type QuoteInput, type QuoteResult } from "@/lib/quote";

/**
 * The quick quote as a one-page PDF for the tenant (管理层首页「快速报价」→ PDF 发给租客).
 * Same figures as the WhatsApp text — both come from computeQuote (docs/RULES.md 第 2、3 条).
 * Built in the browser with the standard Helvetica fonts, so it prints English only: anything
 * else (e.g. a Chinese name) is dropped by pdfSafe, and the form warns about that.
 */

const A4 = { w: 595.28, h: 841.89 };
const M = 48;
const R = A4.w - M;
const CW = A4.w - 2 * M;
const ACCENT = rgb(0.604, 0.247, 0.043);
const INK = rgb(0.11, 0.098, 0.09);
const MUTE = rgb(0.34, 0.325, 0.306);
const RULE = rgb(0.906, 0.898, 0.894);
const TINT = rgb(0.98, 0.976, 0.969);
const WARM = rgb(0.996, 0.957, 0.925);

const money = (n: number) => `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => String(Number(n.toFixed(2)));

class Page {
  y = A4.h - M;
  constructor(
    readonly page: PDFPage,
    readonly reg: PDFFont,
    readonly bold: PDFFont,
  ) {}
  width(t: string, size: number, b?: boolean) {
    return (b ? this.bold : this.reg).widthOfTextAtSize(pdfSafe(t), size);
  }
  text(t: string, x: number, y: number, size: number, o: { bold?: boolean; color?: RGB; right?: boolean } = {}) {
    const s = pdfSafe(t);
    const f = o.bold ? this.bold : this.reg;
    const w = f.widthOfTextAtSize(s, size);
    this.page.drawText(s, { x: o.right ? x - w : x, y, size, font: f, color: o.color ?? INK });
  }
  /** Splits into lines no wider than maxW (long words are cut so nothing runs off the page). */
  wrap(t: string, size: number, maxW: number, bold?: boolean): string[] {
    const out: string[] = [];
    let cur = "";
    for (const word of pdfSafe(t).split(" ")) {
      let w = word;
      while (this.width(w, size, bold) > maxW && w.length > 1) {
        let cut = w.length - 1;
        while (cut > 1 && this.width(w.slice(0, cut), size, bold) > maxW) cut--;
        if (cur) out.push(cur);
        out.push(w.slice(0, cut));
        cur = "";
        w = w.slice(cut);
      }
      const next = cur ? `${cur} ${w}` : w;
      if (cur && this.width(next, size, bold) > maxW) {
        out.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out.length ? out : [""];
  }
  line(x1: number, y: number, x2: number, color = RULE, t = 0.8) {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: t, color });
  }
  rect(x: number, y: number, w: number, h: number, fill: RGB) {
    this.page.drawRectangle({ x, y, width: w, height: h, color: fill });
  }
}

export interface QuotePdfOptions {
  /** YYYY-MM-DD, the day the quote is made. */
  today: string;
  /** Optional — printed as "Prepared for". */
  tenantName?: string | null;
}

/** File name the tenant sees, e.g. Quotation-PC-C1423-03-20261211.pdf */
export function quotePdfName(q: QuoteInput, today: string): string {
  const room = pdfSafe(q.roomCode).replace(/[^A-Za-z0-9-]/g, "") || "Room";
  return `Quotation-${room}-${today.replace(/-/g, "")}.pdf`;
}

export async function buildQuotePdf(q: QuoteInput, r: QuoteResult, opts: QuotePdfOptions): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Rental Quotation ${pdfSafe(q.roomCode)}`);
  doc.setAuthor(COMPANY.NAME);
  doc.setCreator("Bliss Rooms System");
  const p = new Page(doc.addPage([A4.w, A4.h]), await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));

  // Letterhead — same company lines as the receipts and the owner statement.
  p.text(COMPANY.NAME, M, p.y - 15, 15, { bold: true });
  p.text(`Reg. No. ${COMPANY.REG_NO}`, M, p.y - 28, 7.4, { color: MUTE });
  p.text(COMPANY.ADDRESS, M, p.y - 38, 7.4, { color: MUTE });
  p.text(`Tel ${COMPANY.TEL} · ${COMPANY.EMAIL}`, M, p.y - 48, 7.4, { color: MUTE });
  p.text("RENTAL QUOTATION", R, p.y - 13, 7.8, { bold: true, color: ACCENT, right: true });
  p.text(q.roomCode, R, p.y - 33, 18, { bold: true, right: true });
  p.text(quoteDateText(opts.today, "en"), R, p.y - 47, 8.4, { color: MUTE, right: true });
  p.y -= 58;
  p.line(M, p.y, R, ACCENT, 1.6);
  p.y -= 22;

  // Who / which room / when / how much a month.
  const labelW = 104;
  const info: Array<{ k: string; v: string; bold?: boolean; note?: string }> = [];
  const name = pdfSafe(opts.tenantName);
  if (name) info.push({ k: "Prepared for", v: name, bold: true });
  info.push({ k: "Room", v: `${q.roomCode}${q.propertyName ? ` · ${q.propertyName}` : ""}`, bold: true });
  info.push({ k: "Move-in date", v: quoteDateText(q.moveInDate, "en") });
  if (q.tenureMonths > 0) info.push({ k: "Tenancy", v: `${num(q.tenureMonths)} months · ${quoteRangeText(q.commencementDate, r.tenancyEnd, "en")}` });
  info.push({
    k: "Monthly rental",
    v: money(r.monthlyRent),
    bold: true,
    note: q.carparkRent > 0 ? `Room ${money(q.roomRent)} + carpark${q.carparkLabel ? ` ${q.carparkLabel}` : ""} ${money(q.carparkRent)}` : undefined,
  });
  for (const row of info) {
    const lines = p.wrap(row.v, 10, CW - labelW, row.bold);
    p.text(row.k, M, p.y - 10, 8.6, { color: MUTE });
    lines.forEach((l, i) => p.text(l, M + labelW, p.y - 10 - i * 13, 10, { bold: row.bold }));
    p.y -= 8 + lines.length * 13;
    if (row.note) {
      const notes = p.wrap(row.note, 8.6, CW - labelW);
      notes.forEach((l, i) => p.text(l, M + labelW, p.y - 8 - i * 11, 8.6, { color: MUTE }));
      p.y -= 2 + notes.length * 11;
    }
  }
  p.y -= 14;

  // What to pay before the keys are handed over.
  p.text("TO PAY BEFORE KEY HANDOVER", M, p.y - 8, 7.8, { bold: true, color: ACCENT });
  p.y -= 16;
  p.line(M, p.y, R, INK, 1);
  for (const l of r.lines) {
    const lines = p.wrap(lineLabel(l, "en"), 9.6, CW - 120);
    const h = 10 + lines.length * 12;
    lines.forEach((t, i) => p.text(t, M + 4, p.y - 14 - i * 12, 9.6));
    p.text(money(l.amount), R - 4, p.y - 14, 9.6, { right: true });
    p.y -= h;
    p.line(M, p.y, R);
  }
  p.rect(M, p.y - 26, CW, 26, TINT);
  p.line(M, p.y, R, INK, 1);
  p.text("TOTAL", M + 4, p.y - 17, 10.5, { bold: true });
  p.text(money(r.total), R - 4, p.y - 18, 13, { bold: true, right: true });
  p.y -= 26;
  p.line(M, p.y, R, INK, 1);
  p.y -= 14;
  if (r.refundable > 0) {
    p.text(`Refundable deposits included above: ${money(r.refundable)}`, R - 4, p.y, 8.4, { color: MUTE, right: true });
    p.y -= 14;
  }
  if (q.payBy) {
    p.text(`Please pay by ${quoteDateText(q.payBy, "en")}`, M + 4, p.y, 10, { bold: true });
    p.y -= 14;
  }
  p.y -= 12;

  // Where to pay.
  const pay: Array<[string, string]> = [
    ["Bank", COMPANY.BANK],
    ["Account no.", COMPANY.ACC_NO],
    ["Account name", COMPANY.NAME],
  ];
  const boxH = 30 + pay.length * 16;
  p.rect(M, p.y - boxH, CW, boxH, TINT);
  p.text("PAYMENT DETAILS", M + 10, p.y - 16, 7.8, { bold: true, color: ACCENT });
  let y = p.y - 32;
  for (const [k, v] of pay) {
    p.text(k, M + 10, y, 8.6, { color: MUTE });
    p.text(v, M + 10 + labelW, y, 10, { bold: true });
    y -= 16;
  }
  p.y -= boxH + 10;

  // The transfer reference — the one thing tenants forget, so it gets its own box.
  const refH = 84;
  p.rect(M, p.y - refH, CW, refH, ACCENT);
  p.rect(M + 1.5, p.y - refH + 1.5, CW - 3, refH - 3, WARM);
  p.text("IMPORTANT: PUT THE ROOM CODE IN YOUR TRANSFER REFERENCE", M + 14, p.y - 18, 8.6, { bold: true, color: ACCENT });
  p.text("Transfer reference:", M + 14, p.y - 44, 10.5, { bold: true });
  p.text(q.roomCode, M + 14 + p.width("Transfer reference:", 10.5, true) + 8, p.y - 46, 20, { bold: true, color: ACCENT });
  p.text("We use the room code to match your payment to your room.", M + 14, p.y - 66, 8.6, { color: MUTE });
  p.y -= refH + 18;

  p.text(`Quoted on ${quoteDateText(opts.today, "en")}. Subject to room availability.`, M, p.y, 8.6, { color: MUTE });

  // Footer
  p.line(M, M + 6, R, RULE, 0.8);
  p.text("This is a computer-generated document. No signature is required.", M, M - 6, 7.2, { color: MUTE });
  p.text("Bliss Rooms Enterprise", R, M - 6, 7.2, { color: MUTE, right: true });

  const bytes = await doc.save();
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  return out;
}
