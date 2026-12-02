import { myDay } from "./tenure";

// Uploaded proof-of-payment / attachment URLs are either an image (shown inline with a
// thumbnail + zoom) or a PDF (browsers render these natively, so it's just opened in a new
// tab instead) — `uploadDataUrl` always names the stored blob with the real extension, so
// checking the URL for ".pdf" reliably tells the two apart without a network round-trip.
export function isPdfUrl(v: string | null | undefined): boolean {
  if (!v) return false;
  const s = v.toLowerCase();
  // ".pdf" covers an already-uploaded storage URL; "data:application/pdf" covers a local
  // preview still held as a base64 data URL before it's been uploaded at all.
  return s.includes(".pdf") || s.startsWith("data:application/pdf");
}

export function fmtMoney(v: number | null | undefined): string {
  if (v === null || v === undefined) return "-";
  return `RM${Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// System-wide date display convention: 日/月/年 (DD/MM/YYYY), always the Malaysian calendar day
// (docs/RULES.md「日期」). A plain "YYYY-MM-DD" is shown as it is; a full timestamp from the DB
// goes through myDay(), so a row written at Malaysian midnight (16:00 UTC the day before) still
// shows its own day, and a row written at UTC midnight shows the same day as before.
export function fmtDate(v: string | null | undefined): string {
  if (!v) return "-";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : (myDay(v) ?? v);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!m) return v.slice(0, 10);
  const [, yyyy, mm, dd] = m;
  return `${dd}/${mm}/${yyyy}`;
}

// For a genuine moment-in-time field (when a slip was actually uploaded, when Admin actually
// reviewed it) rather than a plain calendar date (dueDate, periodMonth) — unlike fmtDate, this
// parses into a real Date and reads the clock fields back from it, so the time-of-day shown is
// converted into whatever timezone the viewer's own browser is in (correct for everyone, since
// a timestamp has one real instant but the local wall-clock reading of it differs by viewer).
export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d.getTime())) return fmtDate(v);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()} ${hh}:${min}`;
}

/** A moment in time on Malaysian clock, whatever timezone the code runs in (emails, printouts,
 * the server): "02/12/2026 18:55". */
export function fmtDateTimeMY(v: Date | string | null | undefined): string {
  if (!v) return "-";
  const t = new Date(v).getTime();
  if (Number.isNaN(t)) return "-";
  const d = new Date(t + 8 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
