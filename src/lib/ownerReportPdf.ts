import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb, type RGB } from "pdf-lib";
import {
  monthPeriod,
  monthTitle,
  OWNER_SECTIONS,
  reportTotals,
  unitTotals,
  type OwnerReportData,
  type OwnerReportUnit,
  pdfSafe,
} from "@/lib/ownerReport";
export { pdfSafe };

/**
 * The owner's PDF (屋主报表, docs/RULES.md 第 25 条): page 1 = summary (the one number the owner
 * wants, how it's worked out, each unit), then one page per unit with every room and line.
 * Built on the server with the standard Helvetica fonts, so it prints English only — anything
 * else in a label (e.g. Chinese) is dropped; the editor warns about that before it's sent.
 */

export interface OwnerPdfInput {
  reportCode: string;
  ownerName: string;
  ownerBank: string | null;
  month: string;
  issuedOn: string; // dd/mm/yyyy
  transferDate: string | null; // dd/mm/yyyy
  transferRef: string | null;
  data: OwnerReportData;
}

const A4 = { w: 595.28, h: 841.89 };
const M = 40; // page margin
const ACCENT = rgb(0.604, 0.247, 0.043);
const TINT = rgb(0.992, 0.957, 0.925);
const INK = rgb(0.11, 0.098, 0.09);
const MUTE = rgb(0.34, 0.325, 0.306);
const RULE = rgb(0.906, 0.898, 0.894);
const GREEN = rgb(0.086, 0.396, 0.204);
const AMBER = rgb(0.573, 0.251, 0.055);

const COMPANY = {
  name: "Bliss Rooms Enterprise",
  line1: "Reg. No. 202403031665 (003573307-U) · No. 5635, Lahar Tiang, 13200 Kepala Batas, Pulau Pinang",
  line2: "Tel 011-36547863 / 012-439 2491 / 010-3220292 · blissrooms2024@gmail.com",
};

const money = (n: number) => n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const neg = (n: number) => (n === 0 ? "0.00" : `(${money(n)})`);
const signed = (n: number) => (n < 0 ? `(${money(-n)})` : money(n));

class Writer {
  doc: PDFDocument;
  page!: PDFPage;
  y = 0;
  reg!: PDFFont;
  bold!: PDFFont;
  pages: PDFPage[] = [];
  constructor(doc: PDFDocument) {
    this.doc = doc;
  }
  async init() {
    this.reg = await this.doc.embedFont(StandardFonts.Helvetica);
    this.bold = await this.doc.embedFont(StandardFonts.HelveticaBold);
  }
  newPage() {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.pages.push(this.page);
    this.y = A4.h - M;
  }
  /** Start a new page when fewer than `h` points are left above the footer. */
  need(h: number, onBreak?: () => void) {
    if (this.y - h < M + 30) {
      this.newPage();
      onBreak?.();
    }
  }
  font(b?: boolean) {
    return b ? this.bold : this.reg;
  }
  width(t: string, size: number, b?: boolean) {
    return this.font(b).widthOfTextAtSize(pdfSafe(t), size);
  }
  text(t: string, x: number, y: number, size = 9, opts: { bold?: boolean; color?: RGB; right?: boolean; maxW?: number } = {}) {
    let s = pdfSafe(t);
    const f = this.font(opts.bold);
    if (opts.maxW) while (s.length > 1 && f.widthOfTextAtSize(s, size) > opts.maxW) s = s.slice(0, -2) + "…";
    const w = f.widthOfTextAtSize(s, size);
    this.page.drawText(s, { x: opts.right ? x - w : x, y, size, font: f, color: opts.color ?? INK });
  }
  /** Wrap to lines no wider than maxW. */
  wrap(t: string, size: number, maxW: number, bold?: boolean): string[] {
    const words = pdfSafe(t).split(" ");
    const out: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (this.width(next, size, bold) > maxW && cur) {
        out.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  }
  rect(x: number, y: number, w: number, h: number, o: { fill?: RGB; stroke?: RGB; sw?: number } = {}) {
    this.page.drawRectangle({ x, y, width: w, height: h, color: o.fill, borderColor: o.stroke, borderWidth: o.stroke ? o.sw ?? 1 : 0 });
  }
  line(x1: number, y: number, x2: number, color = RULE, t = 0.8) {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: t, color });
  }
}

const R = A4.w - M; // right edge
const CW = A4.w - 2 * M; // content width

function header(w: Writer, input: OwnerPdfInput) {
  w.text(COMPANY.name, M, w.y - 14, 15, { bold: true });
  w.text(COMPANY.line1, M, w.y - 27, 7.2, { color: MUTE, maxW: CW * 0.68 });
  w.text(COMPANY.line2, M, w.y - 37, 7.2, { color: MUTE, maxW: CW * 0.68 });
  w.text("OWNER PAYOUT STATEMENT", R, w.y - 12, 7.5, { bold: true, color: ACCENT, right: true });
  w.text(monthTitle(input.month), R, w.y - 30, 17, { bold: true, right: true });
  w.y -= 46;
  w.line(M, w.y, R, ACCENT, 1.6);
  w.y -= 18;
}

function unitHeader(w: Writer, input: OwnerPdfInput, u: OwnerReportUnit, payout: number, cont = false) {
  w.text(`Bliss Rooms Enterprise · Owner Payout Statement · ${monthPeriod(input.month)}`, M, w.y - 8, 7.5, { color: MUTE });
  w.text(`${u.title}${cont ? " (continued)" : ""}`, M, w.y - 26, 16, { bold: true, maxW: CW * 0.62 });
  w.text("PAYOUT FOR THIS UNIT", R, w.y - 8, 7.5, { bold: true, color: ACCENT, right: true });
  w.text(`RM ${money(payout)}`, R, w.y - 27, 17, { bold: true, right: true });
  w.y -= 36;
  w.line(M, w.y, R, ACCENT, 1.6);
  w.y -= 16;
}

function sectionTitle(w: Writer, t: string) {
  w.text(t.toUpperCase(), M, w.y - 8, 7.8, { bold: true, color: ACCENT });
  w.y -= 14;
}

type Row = { label: string; note?: string | null; amount: string };
const rowH = (r: Row) => (r.note ? 22 : 15);
/** Height amountRows will use (for deciding columns vs. stacked). */
const rowsHeight = (rows: Row[]) => 14 + rows.reduce((h, r) => h + rowH(r), 0) + 17 + 12;

/** A plain label + amount table with an optional grey note under the label, at x with width cw. */
function amountRows(w: Writer, title: string, rows: Row[], total: { label: string; amount: string }, onBreak?: () => void, x = M, cw = CW) {
  const r2 = x + cw;
  w.need(48, onBreak);
  w.text(title.toUpperCase(), x, w.y - 8, 7.8, { bold: true, color: ACCENT });
  w.y -= 14;
  for (const r of rows) {
    const h = rowH(r);
    w.need(h + 18, onBreak);
    w.text(r.label, x + 4, w.y - 10, 8.4, { maxW: cw - 70 });
    if (r.note) w.text(r.note, x + 4, w.y - 19, 7, { color: MUTE, maxW: cw - 70 });
    w.text(r.amount, r2 - 4, w.y - 10, 8.4, { right: true });
    w.y -= h;
    w.line(x, w.y, r2);
  }
  w.need(20, onBreak);
  w.rect(x, w.y - 17, cw, 17, { fill: rgb(0.98, 0.98, 0.976) });
  w.line(x, w.y, r2, INK, 1);
  w.text(total.label, x + 4, w.y - 12, 8.4, { bold: true });
  w.text(total.amount, r2 - 4, w.y - 12, 8.4, { bold: true, right: true });
  w.y -= 17 + 12;
}

function footer(w: Writer, pageNo: number, pageCount: number, page: PDFPage) {
  const y = M - 6;
  page.drawLine({ start: { x: M, y: y + 12 }, end: { x: R, y: y + 12 }, thickness: 0.8, color: RULE });
  const note = "This is a computer-generated document. No signature is required.";
  page.drawText(pdfSafe(note), { x: M, y, size: 7.2, font: w.reg, color: MUTE });
  const pn = `Page ${pageNo} of ${pageCount}`;
  page.drawText(pn, { x: R - w.reg.widthOfTextAtSize(pn, 7.2), y, size: 7.2, font: w.reg, color: MUTE });
}

function summaryPage(w: Writer, input: OwnerPdfInput) {
  const d = input.data;
  const t = reportTotals(d);
  const units = d.units.map((u) => ({ u, t: unitTotals(u) }));
  w.newPage();
  header(w, input);

  // Owner / period / issued / units
  const cols = [
    ["OWNER", input.ownerName],
    ["STATEMENT PERIOD", monthPeriod(input.month)],
    ["ISSUED ON", input.issuedOn],
    ["UNITS MANAGED", `${d.units.length} unit${d.units.length === 1 ? "" : "s"} · ${t.roomsTotal} rooms`],
  ];
  cols.forEach(([k, v], i) => {
    const x = M + (CW / 4) * i;
    w.text(k, x, w.y - 7, 6.8, { color: MUTE });
    w.text(v, x, w.y - 19, 9, { bold: true, maxW: CW / 4 - 8 });
  });
  w.y -= 34;

  // The big number
  const boxH = 96;
  w.rect(M, w.y - boxH, CW, boxH, { fill: TINT, stroke: ACCENT, sw: 1.2 });
  w.text("Total payout to you this month", M + 18, w.y - 22, 9.5, { bold: true, color: AMBER });
  w.text(`RM ${money(t.payout)}`, M + 18, w.y - 56, 32, { bold: true });
  w.text(units.map((x) => `${x.u.title.split(" · ")[0]} RM ${money(x.t.payout)}`).join("  +  "), M + 18, w.y - 76, 7.8, { color: MUTE, maxW: CW * 0.58 });
  const sx = M + CW * 0.63;
  w.page.drawLine({ start: { x: sx - 12, y: w.y - 14 }, end: { x: sx - 12, y: w.y - boxH + 14 }, thickness: 0.8, color: rgb(0.906, 0.788, 0.678) });
  const transferred = !!input.transferDate;
  const rows: [string, string, RGB?][] = [
    ["Status", transferred ? "Transferred" : "Pending transfer", transferred ? GREEN : AMBER],
    ["Date", input.transferDate ?? "-"],
    ["To account", input.ownerBank ?? "-"],
    ["Reference", input.transferRef ?? "-"],
  ];
  rows.forEach(([k, v, c], i) => {
    const yy = w.y - 24 - i * 17;
    w.text(k, sx, yy, 8.4, { color: MUTE });
    w.text(v, R - 14, yy, 8.4, { bold: true, right: true, color: c, maxW: CW * 0.24 });
  });
  w.y -= boxH + 20;

  // How it's worked out
  sectionTitle(w, "How your payout is calculated");
  const boxes = [
    ["Total income", t.totalIncome, `Rent ${money(t.rent)} + others ${money(t.otherIncome)}`],
    ["Fees & bills", t.deductions, "See unit pages"],
    ["Deposits (net)", t.depositNet, `In ${money(t.depositIn)} · Out ${money(t.depositOut)}`],
    ["Your payout", t.payout, transferred ? "Transferred to you" : "To be transferred"],
  ] as const;
  const gap = 18;
  const bw = (CW - gap * 3) / 4;
  boxes.forEach(([k, v, sub], i) => {
    const x = M + i * (bw + gap);
    const last = i === 3;
    w.rect(x, w.y - 50, bw, 50, last ? { fill: TINT, stroke: ACCENT, sw: 1.2 } : { stroke: rgb(0.84, 0.827, 0.82) });
    w.text(k, x + 8, w.y - 13, 7.4, { color: last ? AMBER : MUTE });
    w.text(`RM ${i === 2 ? signed(v) : money(v)}`, x + 8, w.y - 29, 11.5, { bold: true, maxW: bw - 12 });
    w.text(sub, x + 8, w.y - 42, 6.6, { color: MUTE, maxW: bw - 12 });
    if (i < 3) w.text(["-", "+", "="][i], x + bw + gap / 2, w.y - 30, 13, { bold: true, color: MUTE, right: false });
  });
  w.y -= 50 + 22;

  // By unit
  sectionTitle(w, "By unit (RM)");
  const cx = [M + 4, M + 168, R - 255, R - 190, R - 125, R - 60, R - 4];
  const head = ["Unit", "Rooms let", "Rent", "Other income", "Fees & bills", "Deposit (net)", "Payout"];
  head.forEach((h, i) => w.text(h.toUpperCase(), cx[i], w.y - 9, 6.6, { bold: true, color: MUTE, right: i >= 2 }));
  w.y -= 14;
  w.line(M, w.y, R, INK, 1);
  for (const { u, t: ut } of units) {
    w.y -= 18;
    const cells = [u.title, `${ut.roomsLet} of ${ut.roomsTotal}`, money(ut.rent), money(ut.otherIncome), neg(round(ut.services + ut.bills)), signed(ut.depositNet), money(ut.payout)];
    cells.forEach((c, i) => w.text(c, cx[i], w.y + 5, 8.4, { right: i >= 2, bold: i === 0 || i === 6, maxW: i === 0 ? 158 : undefined }));
    w.line(M, w.y - 2, R);
  }
  w.y -= 20;
  w.rect(M, w.y - 2, CW, 18, { fill: rgb(0.98, 0.98, 0.976) });
  w.line(M, w.y + 16, R, INK, 1);
  [`Total`, `${t.roomsLet} of ${t.roomsTotal}`, money(t.rent), money(t.otherIncome), neg(t.deductions), signed(t.depositNet), money(t.payout)].forEach((c, i) =>
    w.text(c, cx[i], w.y + 4, 8.4, { right: i >= 2, bold: true }),
  );
  w.y -= 26;

  // At a glance
  if (d.highlights.filter((h) => pdfSafe(h)).length) {
    sectionTitle(w, "This month at a glance");
    for (const h of d.highlights) {
      if (!pdfSafe(h)) continue;
      const lines = w.wrap(h, 8.6, CW - 16);
      w.need(lines.length * 12 + 4);
      w.page.drawCircle({ x: M + 4, y: w.y - 6, size: 1.6, color: ACCENT });
      lines.forEach((l, i) => w.text(l, M + 12, w.y - 9 - i * 12, 8.6));
      w.y -= lines.length * 12 + 4;
    }
    w.y -= 8;
  }

  w.need(40);
  const note = "Tenant deposits: all tenant deposits are transferred to you and held by you as owner. When a tenant moves out, the refund is deducted from that month's payout.";
  const nl = w.wrap(note, 8, CW - 24);
  const nh = nl.length * 11 + 14;
  w.rect(M, w.y - nh, CW, nh, { stroke: rgb(0.84, 0.827, 0.82) });
  nl.forEach((l, i) => w.text(l, M + 12, w.y - 14 - i * 11, 8));
  w.y -= nh + 10;
}

const round = (n: number) => Math.round(n * 100) / 100;

function unitPage(w: Writer, input: OwnerPdfInput, u: OwnerReportUnit) {
  const t = unitTotals(u);
  w.newPage();
  unitHeader(w, input, u, t.payout);
  const onBreak = () => unitHeader(w, input, u, t.payout, true);

  // A · Rooms & rent
  sectionTitle(w, "A · Rooms & rent");
  const cx = [M + 4, M + 78, M + 230, R - 120, R - 4];
  ["Room code", "Room", "Tenant", "Status", "Rent (RM)"].forEach((h, i) => w.text(h.toUpperCase(), cx[i], w.y - 9, 6.6, { bold: true, color: MUTE, right: i === 4 }));
  w.y -= 14;
  w.line(M, w.y, R, INK, 1);
  for (const r of u.rooms) {
    w.need(34, onBreak);
    w.y -= 17;
    w.text(r.roomRef, cx[0], w.y + 5, 8.4);
    w.text(r.label, cx[1], w.y + 5, 8.4, { maxW: 148 });
    const tenant = r.status === "VACANT" ? "-" : r.tenantName ?? "-";
    w.text(tenant, cx[2], w.y + 5, 8.4, { maxW: cx[3] - cx[2] - (r.isNew ? 34 : 8), color: r.status === "VACANT" ? MUTE : INK });
    if (r.isNew) w.text("NEW", Math.min(cx[2] + w.width(tenant, 8.4) + 5, cx[3] - 28), w.y + 5, 6.8, { bold: true, color: rgb(0.118, 0.251, 0.686) });
    const st = r.status === "RECEIVED" ? ["Received", GREEN] : r.status === "VACANT" ? ["Vacant", AMBER] : ["Not received", rgb(0.745, 0.071, 0.235)];
    w.text(st[0] as string, cx[3], w.y + 5, 8, { bold: true, color: st[1] as RGB });
    w.text(money(r.rent), cx[4], w.y + 5, 8.4, { right: true });
    w.line(M, w.y - 2, R);
  }
  w.y -= 19;
  w.rect(M, w.y - 2, CW, 18, { fill: rgb(0.98, 0.98, 0.976) });
  w.line(M, w.y + 16, R, INK, 1);
  const owed = u.rooms.filter((r) => r.status === "NOT_RECEIVED").length;
  w.text(`Rent received · ${t.roomsLet} of ${t.roomsTotal} rooms let${owed ? ` · ${owed} not received yet` : ""}`, M + 4, w.y + 4, 8.4, { bold: true });
  w.text(money(t.rent), R - 4, w.y + 4, 8.4, { bold: true, right: true });
  w.y -= 26;

  const of = (s: string) => u.lines.filter((l) => l.section === s);
  const label = (k: string) => OWNER_SECTIONS.find((s) => s.key === k)!.en;

  const B = { title: `B · ${label("OTHER_INCOME")}`, rows: of("OTHER_INCOME").map((l) => ({ label: l.label, note: l.note, amount: money(l.amount) })), total: { label: "Other income", amount: money(t.otherIncome) } };
  const C = {
    title: `C · ${label("SERVICES")}`,
    rows: [
      { label: "Management fee", note: `${round(u.feeRate * 100)}% x rent RM ${money(t.rent)}`, amount: money(t.managementFee) },
      ...of("SERVICES").map((l) => ({ label: l.label, note: l.note, amount: money(l.amount) })),
    ],
    total: { label: "Management & services", amount: money(t.services) },
  };
  const D = { title: `D · ${label("BILLS")}`, rows: of("BILLS").map((l) => ({ label: l.label, note: l.note, amount: money(l.amount) })), total: { label: "Bills", amount: money(t.bills) } };
  const E = { title: `E · ${label("DEPOSIT")}`, rows: of("DEPOSIT").map((l) => ({ label: l.label, note: l.note, amount: signed(l.amount) })), total: { label: "Deposit (net)", amount: signed(t.depositNet) } };

  const calc: [string, string, boolean?][] = [
    ["Total income (A + B)", money(t.totalIncome)],
    ["Less management & services (C)", neg(t.services)],
    ["Less bills (D)", neg(t.bills)],
    ["Rental net", money(t.rentalNet), true],
    ["Add deposit net (E)", signed(t.depositNet)],
  ];
  const ch = 26 + calc.length * 14 + 24;

  // Two columns (B, E, calculation | C, D) when they fit on this page; else one after another.
  const gap = 18;
  const colW = (CW - gap) / 2;
  const left = rowsHeight(B.rows) + rowsHeight(E.rows) + ch;
  const right = rowsHeight(C.rows) + rowsHeight(D.rows);
  if (Math.max(left, right) < w.y - (M + 30)) {
    const top = w.y;
    amountRows(w, C.title, C.rows, C.total, undefined, M + colW + gap, colW);
    amountRows(w, D.title, D.rows, D.total, undefined, M + colW + gap, colW);
    const rightEnd = w.y;
    w.y = top;
    amountRows(w, B.title, B.rows, B.total, undefined, M, colW);
    amountRows(w, E.title, E.rows, E.total, undefined, M, colW);
    calcBox(w, calc, t.payout, M, colW, ch);
    w.y = Math.min(w.y, rightEnd);
  } else {
    for (const s of [B, C, D, E]) amountRows(w, s.title, s.rows, s.total, onBreak);
    w.need(ch + 10, onBreak);
    calcBox(w, calc, t.payout, M, CW, ch);
  }
}

function calcBox(w: Writer, calc: [string, string, boolean?][], payout: number, x: number, cw: number, ch: number) {
  const r2 = x + cw;
  w.rect(x, w.y - ch, cw, ch, { fill: TINT, stroke: ACCENT, sw: 1.2 });
  w.text("CALCULATION", x + 12, w.y - 15, 7.8, { bold: true, color: ACCENT });
  calc.forEach(([k, v, b], i) => {
    const yy = w.y - 30 - i * 14;
    w.text(k, x + 12, yy, 8.6, { bold: b, maxW: cw - 90 });
    w.text(v, r2 - 12, yy, 8.6, { bold: b, right: true });
  });
  const ty = w.y - 30 - calc.length * 14 - 6;
  w.page.drawLine({ start: { x: x + 12, y: ty + 11 }, end: { x: r2 - 12, y: ty + 11 }, thickness: 1.2, color: ACCENT });
  w.text("Payout (RM)", x + 12, ty - 2, 10.5, { bold: true });
  w.text(money(payout), r2 - 12, ty - 2, 10.5, { bold: true, right: true });
  w.y -= ch + 10;
}

export async function buildOwnerReportPdf(input: OwnerPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(`Owner Payout Statement ${monthTitle(input.month)} - ${input.ownerName}`));
  doc.setAuthor("Bliss Rooms Enterprise");
  doc.setSubject(input.reportCode);
  const w = new Writer(doc);
  await w.init();
  summaryPage(w, input);
  for (const u of input.data.units) unitPage(w, input, u);
  w.pages.forEach((p, i) => footer(w, i + 1, w.pages.length, p));
  return doc.save();
}
