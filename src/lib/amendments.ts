/**
 * 合同修改 — docs/RULES.md 第 14 条. A change to a signed tenancy agreement: Admin writes what
 * changes, the tenant agrees and signs (their saved signature, or one drawn for it), and every
 * step keeps its time. Nothing applies before the tenant signs. Once signed, the system does
 * by itself only what the amendment lists:
 *  - 新月租：房租 / 车位从某个月起换成新的数 —— 那个月起的月租单按新的开。合同上原本的月租不改
 *    （预付的那个月、押金、佣金都照原本的）。
 *  - 新到期日：合同的到期日换掉；租期（印在合约上、佣金用的月数）不变。
 *  - 每月固定费用：某个月起每个月多开一张单（名字 + 金额）；金额 0 = 从那个月起停。
 * Pure — the pages, the server and tests/rules.test.ts all use it.
 */
import { parseDay } from "@/lib/tenure";

export interface RentChange {
  /** New room rent from `from` (null / missing = unchanged). */
  room?: number | null;
  /** New carpark rent from `from` (0 = no more carpark bills). */
  carpark?: number | null;
  /** "YYYY-MM" — the first month billed at the new rent. */
  from: string;
}

export interface FeeChange {
  label: string;
  /** Per month; 0 = stop this fee from `from`. */
  amount: number;
  /** "YYYY-MM" — the first month it's billed (or stopped). */
  from: string;
}

export interface AmendmentChanges {
  rent?: RentChange;
  /** "YYYY-MM-DD" — the contract's new expiry date. */
  expiry?: string;
  fees?: FeeChange[];
  /** What it was when the amendment was written (rent for the change's month, expiry) — kept so
   * the tenant and the printout always show "原本" as it was then. */
  was?: { room: number; carpark: number; expiry: string | null };
}

export const AMENDMENT_STATUSES = ["SENT", "QUESTION", "SIGNED", "CANCELLED"] as const;
export type AmendmentStatus = (typeof AMENDMENT_STATUSES)[number];
/** Still waiting for the tenant (a question doesn't stop them signing). */
export const OPEN_AMENDMENT = ["SENT", "QUESTION"];
/** Contracts that can get a new amendment — signed and running. */
export const AMENDABLE_CONTRACT = ["ACTIVE", "EXPIRING"];

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_MONEY = 100_000;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const money = (v: number) => Math.round(v * 100) / 100;

/** Whatever was stored, as AmendmentChanges — bad pieces are dropped, never thrown on. */
export function parseChanges(v: unknown): AmendmentChanges {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const out: AmendmentChanges = {};
  const r = o.rent && typeof o.rent === "object" ? (o.rent as Record<string, unknown>) : null;
  if (r && typeof r.from === "string" && MONTH.test(r.from)) {
    const room = num(r.room);
    const carpark = num(r.carpark);
    if ((room !== null && Number.isFinite(room)) || (carpark !== null && Number.isFinite(carpark))) {
      out.rent = { from: r.from };
      if (room !== null && Number.isFinite(room)) out.rent.room = money(room);
      if (carpark !== null && Number.isFinite(carpark)) out.rent.carpark = money(carpark);
    }
  }
  if (typeof o.expiry === "string" && parseDay(o.expiry) !== null) out.expiry = o.expiry;
  const w = o.was && typeof o.was === "object" ? (o.was as Record<string, unknown>) : null;
  if (w) out.was = { room: Number(w.room) || 0, carpark: Number(w.carpark) || 0, expiry: typeof w.expiry === "string" && parseDay(w.expiry) !== null ? w.expiry : null };
  if (Array.isArray(o.fees)) {
    const fees = o.fees
      .map((f) => (f && typeof f === "object" ? (f as Record<string, unknown>) : null))
      .filter((f): f is Record<string, unknown> => !!f && typeof f.label === "string" && typeof f.from === "string" && MONTH.test(f.from))
      .map((f) => ({ label: String(f.label).trim(), amount: money(Number(f.amount) || 0), from: String(f.from) }))
      .filter((f) => f.label && Number.isFinite(f.amount) && f.amount >= 0);
    if (fees.length) out.fees = fees;
  }
  return out;
}

export const hasChanges = (c: AmendmentChanges) => !!c.rent || !!c.expiry || !!c.fees?.length;

/** What's wrong with a new amendment, in Chinese for the Admin form — or null when it's fine. */
export function amendmentError(
  a: { title: string; details: string; changes: AmendmentChanges },
  contract: { commencementDate: string | null; firstFullMonth: string | null }
): string | null {
  if (!a.title.trim()) return "请写标题（例如：调整月租）";
  if (a.title.trim().length > 80) return "标题太长（最多 80 个字）";
  if (!a.details.trim()) return "请写清楚改了什么（租客会看到这段说明）";
  if (a.details.trim().length > 2000) return "说明太长（最多 2000 个字）";
  const { rent, expiry, fees } = a.changes;
  if (rent) {
    if (!MONTH.test(rent.from)) return "新月租：请选从哪个月开始";
    const earliest = earliestRentMonth(contract.firstFullMonth);
    if (earliest && rent.from < earliest)
      return `新月租最早从 ${monthLabel(earliest, "zh")} 开始（${monthLabel(contract.firstFullMonth!, "zh")} 是预付的那个月，照原本的）`;
    for (const v of [rent.room, rent.carpark]) if (v !== undefined && v !== null && (!(v >= 0) || v > MAX_MONEY)) return "新月租的金额不对";
    if ((rent.room ?? null) === null && (rent.carpark ?? null) === null) return "新月租：请填新的房租或车位租金";
  }
  if (expiry) {
    if (parseDay(expiry) === null) return "新到期日不对";
    if (contract.commencementDate && expiry <= contract.commencementDate) return "新到期日要在租约开始日之后";
  }
  if (fees) {
    const seen = new Set<string>();
    for (const f of fees) {
      if (!f.label.trim()) return "每月固定费用：请写名字（例如：清洁费）";
      if (f.label.trim().length > 40) return "每月固定费用的名字太长（最多 40 个字）";
      if (!MONTH.test(f.from)) return `每月固定费用「${f.label}」：请选从哪个月开始`;
      if (!(f.amount >= 0) || f.amount > MAX_MONEY) return `每月固定费用「${f.label}」的金额不对`;
      const k = feeKey(f.label);
      if (seen.has(k)) return `每月固定费用「${f.label}」写了两次`;
      seen.add(k);
    }
  }
  return null;
}

export const feeKey = (label: string) => label.trim().toLowerCase();

/** "YYYY-MM" + 1 month. */
export function nextPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** The first month a rent change can start: the one after the prepaid first full month (that one
 * was paid at the contract's own rent). Null when the contract has no start date. */
export const earliestRentMonth = (firstFullMonth: string | null) => (firstFullMonth ? nextPeriod(firstFullMonth) : null);

interface SignedLike {
  status: string;
  signedAt: Date | string | null;
  changes: unknown;
}
const signedTime = (a: SignedLike) => (a.signedAt ? new Date(a.signedAt).getTime() : 0);
const signedOnly = (list: SignedLike[]) => list.filter((a) => a.status === "SIGNED");

/** The month's rent after every signed amendment: the latest change that has started by
 * `period` wins (by its start month, then by when it was signed) — room and carpark each on
 * their own. Without one, the contract's own amounts. */
export function rentForPeriod(
  base: { roomRental: unknown; carparkRental: unknown },
  amendments: SignedLike[],
  period: string
): { room: number; carpark: number } {
  let room = Number(base.roomRental) || 0;
  let carpark = Number(base.carparkRental) || 0;
  const steps = signedOnly(amendments)
    .map((a) => ({ r: parseChanges(a.changes).rent, at: signedTime(a) }))
    .filter((s): s is { r: RentChange; at: number } => !!s.r && s.r.from <= period)
    .sort((x, y) => x.r.from.localeCompare(y.r.from) || x.at - y.at);
  for (const { r } of steps) {
    if (r.room !== undefined && r.room !== null) room = r.room;
    if (r.carpark !== undefined && r.carpark !== null) carpark = r.carpark;
  }
  return { room, carpark };
}

/** The monthly fixed fees a month gets from signed amendments (only those above 0). */
export function feesForPeriod(amendments: SignedLike[], period: string): { label: string; amount: number }[] {
  const steps = signedOnly(amendments)
    .flatMap((a) => (parseChanges(a.changes).fees ?? []).map((f) => ({ f, at: signedTime(a) })))
    .filter(({ f }) => f.from <= period)
    .sort((x, y) => x.f.from.localeCompare(y.f.from) || x.at - y.at);
  const byLabel = new Map<string, { label: string; amount: number }>();
  for (const { f } of steps) byLabel.set(feeKey(f.label), { label: f.label, amount: f.amount });
  return [...byLabel.values()].filter((f) => f.amount > 0);
}

/** "2027-03" → "3/2027" (zh) or "Mar 2027" (en). */
export function monthLabel(period: string, lang: "zh" | "en"): string {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return period;
  return lang === "en" ? `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}` : `${m}/${y}`;
}

const rm = (v: number) => `RM${v.toFixed(2)}`;
const dmy = (day: string) => {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
};

/** One line per change, as the tenant and the staff read it. `before` = the contract as it is
 * now (rent for the change's month, current expiry), to show what it was. */
export function describeChanges(
  c: AmendmentChanges,
  before: { room: number; carpark: number; expiry: string | null },
  lang: "zh" | "en"
): string[] {
  const out: string[] = [];
  if (c.rent) {
    const parts: string[] = [];
    if (c.rent.room !== undefined && c.rent.room !== null)
      parts.push(lang === "en" ? `room rent ${rm(c.rent.room)} (was ${rm(before.room)})` : `房租 ${rm(c.rent.room)}（原本 ${rm(before.room)}）`);
    if (c.rent.carpark !== undefined && c.rent.carpark !== null)
      parts.push(
        c.rent.carpark === 0
          ? lang === "en"
            ? "no more carpark rent"
            : "不再收车位租金"
          : lang === "en"
            ? `carpark rent ${rm(c.rent.carpark)} (was ${rm(before.carpark)})`
            : `车位 ${rm(c.rent.carpark)}（原本 ${rm(before.carpark)}）`
      );
    out.push(lang === "en" ? `From ${monthLabel(c.rent.from, "en")}: ${parts.join(", ")} a month` : `从 ${monthLabel(c.rent.from, "zh")} 起每月：${parts.join("、")}`);
  }
  if (c.expiry) {
    out.push(
      lang === "en"
        ? `Expiry date changed to ${dmy(c.expiry)}${before.expiry ? ` (was ${dmy(before.expiry)})` : ""}`
        : `到期日改成 ${dmy(c.expiry)}${before.expiry ? `（原本 ${dmy(before.expiry)}）` : ""}`
    );
  }
  for (const f of c.fees ?? []) {
    out.push(
      f.amount > 0
        ? lang === "en"
          ? `From ${monthLabel(f.from, "en")}: a monthly "${f.label}" of ${rm(f.amount)}`
          : `从 ${monthLabel(f.from, "zh")} 起：每月「${f.label}」${rm(f.amount)}`
        : lang === "en"
          ? `From ${monthLabel(f.from, "en")}: the monthly "${f.label}" stops`
          : `从 ${monthLabel(f.from, "zh")} 起：停收每月「${f.label}」`
    );
  }
  return out;
}
