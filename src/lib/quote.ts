/**
 * Quick rental quotation (管理层首页「报价」) — pure calculation + WhatsApp text.
 *
 * 跟开新合同用同一套规则（lib/contractDefaults.ts + lib/tenure.ts），报价发出去、后来开的合同
 * 算出来一定一样。规则写在 docs/RULES.md：
 *  - 押金、水电押金、Admin Fee 照那间房的楼盘押金规则（DEPOSIT_PLANS），车位不算；门卡 RM100；预付 1 个月
 *  - 租约开始日要自己选（不从入住日猜）；到期日 = 开始日 + 租期，推到月尾
 *  - Pro-rata（打勾才收）：入住日到那个月尾 × (月租 ÷ 那个月的天数)
 *  - 预付租金付的是第一个完整的月：开始日是 1 号就是那个月，不是 1 号就是下个月
 *  - 交钥匙前要付清：预付租金 + 押金 + 门卡 + Admin Fee + Pro-rata
 */
import { CONTRACT_DEFAULT_RULES, depositPlanOf, prorataAllowed, prorataFor } from "./contractDefaults";
import { addDays, addMonthsDay, contractExpiry, firstFullMonth, parseDay } from "./tenure";

/** The quote's starting figures for a room in a building with this 押金规则 (none = 标准) —
 * the same figures a new contract for that room gets. */
export function quoteDefaultsFor(depositPlan: string | null | undefined) {
  const p = depositPlanOf(depositPlan);
  return {
    securityMonths: p.securityMonths,
    utilitiesMonths: p.utilitiesMonths,
    advanceMonths: p.advanceMonths,
    accessCardSets: p.accessCardSets,
    accessCardPerSet: p.accessCardPerSet,
    adminFee: p.adminFee,
    tenureMonths: CONTRACT_DEFAULT_RULES.tenureMonths,
    /** 押金只算房租，跟合同一样；特别情况才打勾连车位一起算. */
    depositIncludesCarpark: false,
  };
}

export const QUOTE_DEFAULTS = quoteDefaultsFor(null);

export interface QuoteInput {
  roomCode: string;
  propertyName: string;
  roomRent: number;
  carparkRent: number;
  carparkLabel: string | null;
  depositIncludesCarpark: boolean;
  securityMonths: number;
  utilitiesMonths: number;
  advanceMonths: number;
  accessCardSets: number;
  accessCardPerSet: number;
  adminFee: number;
  /** YYYY-MM-DD */
  moveInDate: string;
  /** YYYY-MM-DD — tenancy start, picked by hand (never guessed from move-in). */
  commencementDate: string;
  /** Charge pro-rata: the move-in day to the end of that month. */
  chargeProrata: boolean;
  tenureMonths: number;
  /** Optional YYYY-MM-DD "please pay by". */
  payBy: string | null;
  /** Optional fixed amounts that replace the calculated ones. */
  overrides?: { security?: number | null; utilities?: number | null; prorata?: number | null };
}

export type LineKey = "security" | "utilities" | "advance" | "prorata" | "accessCard" | "adminFee";

export interface QuoteLine {
  key: LineKey;
  amount: number;
  refundable: boolean;
  /** Numbers the text builder needs to describe the line. */
  meta: Record<string, string | number>;
}

export interface QuoteResult {
  ok: boolean;
  error?: string;
  monthlyRent: number;
  lines: QuoteLine[];
  total: number;
  refundable: number;
  prorataDays: number;
  /** Pro-rata was ticked, but the move-in is inside the first full month — that month is the
   * advance already, so there is none (docs/RULES.md 第 3 条). */
  prorataNotNeeded: boolean;
  prorataFrom: string | null;
  prorataTo: string | null;
  advanceFrom: string;
  advanceTo: string;
  tenancyEnd: string;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function computeQuote(q: QuoteInput): QuoteResult {
  const base: QuoteResult = {
    ok: false,
    monthlyRent: 0,
    lines: [],
    total: 0,
    refundable: 0,
    prorataDays: 0,
    prorataNotNeeded: false,
    prorataFrom: null,
    prorataTo: null,
    advanceFrom: q.commencementDate,
    advanceTo: q.commencementDate,
    tenancyEnd: q.commencementDate,
  };
  const nums = [q.roomRent, q.carparkRent, q.securityMonths, q.utilitiesMonths, q.advanceMonths, q.accessCardSets, q.accessCardPerSet, q.adminFee, q.tenureMonths];
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return { ...base, error: "INVALID_NUMBER" };
  if (!(q.roomRent > 0)) return { ...base, error: "NO_RENT" };
  if (parseDay(q.moveInDate) === null) return { ...base, error: "INVALID_DATE" };
  if (parseDay(q.commencementDate) === null) return { ...base, error: "NO_START" };

  const monthlyRent = round2(q.roomRent + q.carparkRent);
  const depositBase = q.depositIncludesCarpark ? monthlyRent : q.roomRent;

  const pick = (override: number | null | undefined, calc: number) =>
    override !== null && override !== undefined && Number.isFinite(override) && override >= 0 ? round2(override) : round2(calc);

  const prorataOk = prorataAllowed(q.commencementDate, q.moveInDate);
  const p = q.chargeProrata && prorataOk ? prorataFor(q.moveInDate, monthlyRent) : null;
  const days = p?.days ?? 0;

  const security = pick(q.overrides?.security, q.securityMonths * depositBase);
  const utilities = pick(q.overrides?.utilities, q.utilitiesMonths * q.roomRent);
  const advance = round2(q.advanceMonths * monthlyRent);
  const accessCard = round2(q.accessCardSets * q.accessCardPerSet);
  const prorataAmt = p && days > 0 ? pick(q.overrides?.prorata, p.amount) : 0;

  const advanceFrom = firstFullMonth(q.commencementDate);
  const advanceTo = q.advanceMonths > 0 ? addDays(addMonthsDay(advanceFrom, Math.ceil(q.advanceMonths)), -1) : advanceFrom;
  const tenancyEnd = q.tenureMonths > 0 ? contractExpiry(q.commencementDate, q.tenureMonths) : q.commencementDate;

  const lines: QuoteLine[] = [];
  if (security > 0) lines.push({ key: "security", amount: security, refundable: true, meta: { months: q.securityMonths, custom: q.overrides?.security != null ? 1 : 0 } });
  if (utilities > 0) lines.push({ key: "utilities", amount: utilities, refundable: true, meta: { months: q.utilitiesMonths, custom: q.overrides?.utilities != null ? 1 : 0 } });
  if (advance > 0) lines.push({ key: "advance", amount: advance, refundable: false, meta: { months: q.advanceMonths, from: advanceFrom, to: advanceTo } });
  if (p && prorataAmt > 0) lines.push({ key: "prorata", amount: prorataAmt, refundable: false, meta: { days, from: q.moveInDate, to: p.end } });
  if (accessCard > 0) lines.push({ key: "accessCard", amount: accessCard, refundable: true, meta: { sets: q.accessCardSets, perSet: q.accessCardPerSet } });
  if (q.adminFee > 0) lines.push({ key: "adminFee", amount: round2(q.adminFee), refundable: false, meta: {} });

  const total = round2(lines.reduce((s, l) => s + l.amount, 0));
  const refundable = round2(lines.filter((l) => l.refundable).reduce((s, l) => s + l.amount, 0));
  return {
    ok: true,
    monthlyRent,
    lines,
    total,
    refundable,
    prorataDays: days,
    prorataNotNeeded: q.chargeProrata && !prorataOk,
    prorataFrom: days > 0 ? q.moveInDate : null,
    prorataTo: p && days > 0 ? p.end : null,
    advanceFrom,
    advanceTo,
    tenancyEnd,
  };
}

// ---------------------------------------------------------------- WhatsApp text

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const money = (n: number) => `RM${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => String(Number(n.toFixed(2)));

function dateText(day: string, lang: "en" | "zh") {
  const [y, m, d] = day.split("-").map(Number);
  return lang === "en" ? `${d} ${MONTHS_EN[m - 1]} ${y}` : `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
}
function rangeText(from: string, to: string, lang: "en" | "zh") {
  return from === to ? dateText(from, lang) : `${dateText(from, lang)} – ${dateText(to, lang)}`;
}

/** The dates the quote text and the quote PDF print: "15 Dec 2026" (en) / "15/12/2026" (zh). */
export const quoteDateText = dateText;
export const quoteRangeText = rangeText;

export function lineLabel(l: QuoteLine, lang: "en" | "zh"): string {
  const m = l.meta;
  const en = lang === "en";
  switch (l.key) {
    case "security":
      return en
        ? `Security Deposit${m.custom ? "" : ` (${num(Number(m.months))} month${Number(m.months) === 1 ? "" : "s"})`}, refundable`
        : `押金${m.custom ? "" : `（${num(Number(m.months))} 个月）`}，可退还`;
    case "utilities":
      return en
        ? `Utilities Deposit${m.custom ? "" : ` (${num(Number(m.months))} month)`}, refundable`
        : `水电押金${m.custom ? "" : `（${num(Number(m.months))} 个月）`}，可退还`;
    case "advance":
      return en
        ? `Advance Rental (${num(Number(m.months))} month: ${rangeText(String(m.from), String(m.to), "en")})`
        : `预付租金（${num(Number(m.months))} 个月：${rangeText(String(m.from), String(m.to), "zh")}）`;
    case "prorata":
      return en
        ? `Pro-rata Rental (${rangeText(String(m.from), String(m.to), "en")}, ${m.days} day${m.days === 1 ? "" : "s"})`
        : `Pro-rata 租金（${rangeText(String(m.from), String(m.to), "zh")}，${m.days} 天）`;
    case "accessCard":
      return en
        ? `Access Card (${m.sets} set${m.sets === 1 ? "" : "s"} × ${money(Number(m.perSet))}), refundable`
        : `门卡（${m.sets} 套 × ${money(Number(m.perSet))}），可退还`;
    case "adminFee":
      return en ? "Admin Fee, non-refundable" : "Admin Fee，不可退还";
  }
}

export function buildQuoteText(
  q: QuoteInput,
  r: QuoteResult,
  opts: { lang: "en" | "zh"; companyName: string; today: string; bank?: { name: string; accNo: string; holder: string } | null }
): string {
  const en = opts.lang === "en";
  const c = en ? ": " : "："; // colon style per language
  const L: string[] = [];
  L.push(en ? `*${opts.companyName} — Rental Quotation*` : `*${opts.companyName} — 租房报价*`);
  L.push("");
  L.push(`${en ? "Room" : "房间"}${c}*${q.roomCode}*${q.propertyName ? ` (${q.propertyName})` : ""}`);
  L.push(`${en ? "Move-in" : "入住日期"}${c}${dateText(q.moveInDate, opts.lang)}`);
  if (q.tenureMonths > 0) {
    L.push(
      en
        ? `Tenancy: ${num(q.tenureMonths)} months, ${rangeText(q.commencementDate, r.tenancyEnd, "en")}`
        : `租期：${num(q.tenureMonths)} 个月（${rangeText(q.commencementDate, r.tenancyEnd, "zh")}）`
    );
  }
  if (q.carparkRent > 0) {
    L.push(
      en
        ? `Monthly rental: ${money(q.roomRent)} (room) + ${money(q.carparkRent)} (carpark${q.carparkLabel ? ` ${q.carparkLabel}` : ""}) = *${money(r.monthlyRent)}*`
        : `每月租金：${money(q.roomRent)}（房间）+ ${money(q.carparkRent)}（车位${q.carparkLabel ? ` ${q.carparkLabel}` : ""}）= *${money(r.monthlyRent)}*`
    );
  } else {
    L.push(`${en ? "Monthly rental" : "每月租金"}${c}*${money(r.monthlyRent)}*`);
  }
  L.push("");
  L.push(en ? "*To pay before key handover:*" : "*交钥匙前需付清：*");
  for (const l of r.lines) L.push(`• ${lineLabel(l, opts.lang)}${c}${money(l.amount)}`);
  L.push("━━━━━━━━━━");
  L.push(`*${en ? "TOTAL" : "总额"}${c}${money(r.total)}*`);
  if (r.refundable > 0) L.push(en ? `(Refundable deposits: ${money(r.refundable)})` : `（其中可退还押金：${money(r.refundable)}）`);
  if (q.payBy) L.push(en ? `Please pay by: *${dateText(q.payBy, "en")}*` : `请在 *${dateText(q.payBy, "zh")}* 前付清`);
  if (opts.bank) {
    L.push("");
    if (en) {
      L.push("*Payment details*");
      L.push(`Bank: ${opts.bank.name}`);
      L.push(`Account no: ${opts.bank.accNo}`);
      L.push(`Account name: ${opts.bank.holder}`);
      L.push("");
      L.push(`*IMPORTANT: put the room code ${q.roomCode} in your transfer reference*, so we can match your payment.`);
    } else {
      L.push("*付款户口*");
      L.push(`银行：${opts.bank.name}`);
      L.push(`户口号码：${opts.bank.accNo}`);
      L.push(`户口名字：${opts.bank.holder}`);
      L.push("");
      L.push(`*重要：转账备注一定要写房号 ${q.roomCode}*，我们才对得到你的付款。`);
    }
  }
  L.push("");
  L.push(en ? `_Quoted on ${dateText(opts.today, "en")}. Subject to room availability._` : `_报价日期 ${dateText(opts.today, "zh")}，以房间实际空置为准。_`);
  return L.join("\n");
}

/** The short WhatsApp message sent with the quote PDF (the PDF itself is English only). */
export function quoteShareText(q: QuoteInput, r: QuoteResult, opts: { lang: "en" | "zh"; tenantName?: string | null }): string {
  const name = (opts.tenantName ?? "").trim();
  const room = `${q.roomCode}${q.propertyName ? (opts.lang === "en" ? ` (${q.propertyName})` : `（${q.propertyName}）`) : ""}`;
  return opts.lang === "en"
    ? `Hi${name ? ` ${name}` : ""}, here is the rental quotation for ${room}. Total to pay before key handover: ${money(r.total)}. *Please put the room code ${q.roomCode} in your transfer reference.* Thank you! – Bliss Rooms`
    : `你好${name ? ` ${name}` : ""}，这是 ${room} 的租房报价单（PDF）。交钥匙前总额：${money(r.total)}。*转账备注一定要写房号 ${q.roomCode}。* 谢谢！– Bliss Rooms`;
}

/** Malaysian phone → wa.me number: "012-345 6789" → "60123456789". Returns null if unusable. */
export function waNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "6" + d;
  if (d.length < 10 || d.length > 15) return null;
  return d;
}
