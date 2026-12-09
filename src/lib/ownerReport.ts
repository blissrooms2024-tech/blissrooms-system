/**
 * 屋主报表 Owner Payout Report (docs/RULES.md 第 25 条) — the monthly statement for an owner whose
 * units Bliss Rooms manages for a % fee (Property.landlord + managementFeeRate). One report per
 * owner per month; every unit with the same 屋主名字 goes on the same report.
 *
 * Pure rules only (no database) so the page, the PDF and the tests all count the same way.
 * Chloe 9/12/2026 定:
 *  - 按那个月「收到的钱」算（paidDate 在那个月，跟 P&L 一样的月份界线）
 *  - 管理费只按 房租 + 车位 算 %，水电、洗衣烘干这些代收的不抽
 *  - 租客的押金（押金、水电押金、门卡押金）全部转给屋主，屋主保管；退押金从那个月 payout 扣
 */

/** Where a line goes on the report. Income lines add; SERVICES / BILLS come off; DEPOSIT lines
 * carry their own sign (received +, refunded −). */
export type OwnerLineSection = "OTHER_INCOME" | "SERVICES" | "BILLS" | "DEPOSIT";

export const OWNER_SECTIONS: { key: OwnerLineSection; zh: string; en: string }[] = [
  { key: "OTHER_INCOME", zh: "其他收入", en: "Other income" },
  { key: "SERVICES", zh: "管理费和服务", en: "Management & services" },
  { key: "BILLS", zh: "代付账单", en: "Bills paid on your behalf" },
  { key: "DEPOSIT", zh: "押金进出", en: "Deposit movement" },
];

export interface OwnerReportLine {
  id: string;
  section: OwnerLineSection;
  label: string;
  /** Small grey line under it: bill period, which room, "1 month's rent"… */
  note?: string | null;
  amount: number;
  /** What made it (EX-0012, PY-0040…) — empty for a line Chloe added by hand. */
  ref?: string | null;
}

export type OwnerRoomStatus = "RECEIVED" | "NOT_RECEIVED" | "VACANT";

export interface OwnerReportRoom {
  roomCode: string;
  /** Room code as the team reads it (NCS220301) — falls back to roomCode. */
  roomRef: string;
  /** "Room 1 · Studio + carpark" */
  label: string;
  tenantName: string | null;
  status: OwnerRoomStatus;
  /** 房租 + 车位 received this month. */
  rent: number;
  /** A tenant whose contract started this month (shows NEW). */
  isNew?: boolean;
}

export interface OwnerReportUnit {
  propertyCode: string;
  /** "Nikka City · Unit 22-03" */
  title: string;
  unitRef: string | null;
  /** 0.15 = 15% */
  feeRate: number;
  rooms: OwnerReportRoom[];
  lines: OwnerReportLine[];
}

export interface OwnerReportData {
  units: OwnerReportUnit[];
  /** "This month at a glance" — one point per line. */
  highlights: string[];
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (xs: number[]) => round2(xs.reduce((s, n) => s + n, 0));

export interface OwnerUnitTotals {
  rent: number;
  roomsLet: number;
  roomsTotal: number;
  otherIncome: number;
  totalIncome: number;
  /** % × (房租 + 车位) only. */
  managementFee: number;
  /** Services lines + management fee. */
  services: number;
  bills: number;
  rentalNet: number;
  depositIn: number;
  depositOut: number;
  depositNet: number;
  payout: number;
}

/** Every total on a unit's page — each step rounded to the sen, so the printed numbers add up. */
export function unitTotals(u: OwnerReportUnit): OwnerUnitTotals {
  const rent = sum(u.rooms.map((r) => r.rent));
  const of = (s: OwnerLineSection) => u.lines.filter((l) => l.section === s);
  const otherIncome = sum(of("OTHER_INCOME").map((l) => l.amount));
  const totalIncome = round2(rent + otherIncome);
  const managementFee = managementFeeFor(rent, u.feeRate);
  const services = round2(managementFee + sum(of("SERVICES").map((l) => l.amount)));
  const bills = sum(of("BILLS").map((l) => l.amount));
  const rentalNet = round2(totalIncome - services - bills);
  const dep = of("DEPOSIT").map((l) => l.amount);
  const depositIn = sum(dep.filter((n) => n > 0));
  const depositOut = round2(-sum(dep.filter((n) => n < 0)));
  const depositNet = round2(depositIn - depositOut);
  const rooms = u.rooms.filter((r) => r.status !== "VACANT");
  return {
    rent,
    roomsLet: rooms.length,
    roomsTotal: u.rooms.length,
    otherIncome,
    totalIncome,
    managementFee,
    services,
    bills,
    rentalNet,
    depositIn,
    depositOut,
    depositNet,
    payout: round2(rentalNet + depositNet),
  };
}

/** 管理费 = 房租 + 车位 × %（水电、洗衣烘干不抽），到仙. */
export function managementFeeFor(rent: number, rate: number): number {
  return round2(rent * (rate || 0));
}

export interface OwnerReportTotals {
  rent: number;
  otherIncome: number;
  totalIncome: number;
  deductions: number;
  depositIn: number;
  depositOut: number;
  depositNet: number;
  payout: number;
  roomsLet: number;
  roomsTotal: number;
}

export function reportTotals(d: OwnerReportData): OwnerReportTotals {
  const t = d.units.map(unitTotals);
  return {
    rent: sum(t.map((x) => x.rent)),
    otherIncome: sum(t.map((x) => x.otherIncome)),
    totalIncome: sum(t.map((x) => x.totalIncome)),
    deductions: sum(t.map((x) => x.services + x.bills)),
    depositIn: sum(t.map((x) => x.depositIn)),
    depositOut: sum(t.map((x) => x.depositOut)),
    depositNet: sum(t.map((x) => x.depositNet)),
    payout: sum(t.map((x) => x.payout)),
    roomsLet: t.reduce((s, x) => s + x.roomsLet, 0),
    roomsTotal: t.reduce((s, x) => s + x.roomsTotal, 0),
  };
}

/** Which part of the report money received from a tenant belongs to. null = the company keeps it
 * (Admin Fee、续约行政费、迟交罚款) or it's not money in (预收余额 CREDIT). */
export function paymentBucket(type: string): "RENT" | "OTHER_INCOME" | "DEPOSIT" | null {
  if (type === "RENTAL" || type === "CARPARK") return "RENT";
  if (type === "DEPOSIT" || type === "UTILITIES" || type === "ACCESS_CARD") return "DEPOSIT";
  if (type === "ELECTRIC" || type === "AC" || type === "DRYER" || type === "OTHER") return "OTHER_INCOME";
  return null;
}

/** A unit's Expense rows: 水费、电费、WiFi = 代付账单; 代金券 = company promo (not the owner's);
 * everything else (清洁、维修、家具、佣金…) = 管理费和服务. */
export function expenseSection(category: string): "SERVICES" | "BILLS" | null {
  if (category === "WATER" || category === "ELECTRIC" || category === "WIFI") return "BILLS";
  if (category === "VOUCHER") return null;
  return "SERVICES";
}

export const PAYMENT_LABEL_EN: Record<string, string> = {
  ELECTRIC: "Electricity collected from tenants",
  AC: "Aircond electricity collected",
  DRYER: "Washer & dryer",
  OTHER: "Other charges collected",
  DEPOSIT: "Security deposit received",
  UTILITIES: "Utility deposit received",
  ACCESS_CARD: "Access card deposit received",
};

/** The key that puts units on the same report: the 屋主名字, ignoring case and extra spaces. */
export function ownerKey(name: string | null | undefined): string {
  return (name ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** What's missing before an owner's report can go out — shown on the 屋主报表 page. */
export function ownerUnitIssues(u: {
  landlord: string | null;
  managementFeeRate: number | null;
  ownerPhone: string | null;
  unitRef: string | null;
}): string[] {
  const out: string[] = [];
  if (!ownerKey(u.landlord)) out.push("没有屋主名字");
  if (!u.managementFeeRate) out.push("没有管理费 %");
  if (!(u.ownerPhone ?? "").replace(/\D/g, "")) out.push("没有屋主 WhatsApp 号码");
  if (!u.unitRef) out.push("没有楼盘代号或单位号码");
  return out;
}

/** Malaysian number for wa.me: 012-345 6789 → 60123456789. */
export function waNumber(phone: string | null | undefined): string | null {
  let d = (phone ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("0")) d = `6${d}`;
  else if (!d.startsWith("6")) d = `60${d}`;
  return d.length >= 10 ? d : null;
}

/** "2026-09" → "September 2026" */
export function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${names[(m || 1) - 1]} ${y}`;
}

/** "2026-09" → "1 – 30 Sep 2026" */
export function monthPeriod(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const short = monthTitle(month).slice(0, 3);
  return `1 – ${last} ${short} ${y}`;
}

/** The month before `today` (YYYY-MM-DD, Malaysia) — what the 1st-of-the-month job reports on. */
export function previousMonth(today: string): string {
  const [y, m] = today.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export type OwnerReportStatus = "DRAFT" | "CONFIRMED" | "SENT";
export const OWNER_REPORT_STATUS: Record<OwnerReportStatus, { zh: string; en: string; tone: "amber" | "teal" | "gray" }> = {
  DRAFT: { zh: "草稿 · 等检查", en: "Draft · to check", tone: "amber" },
  CONFIRMED: { zh: "已确认 · 待发", en: "Confirmed · to send", tone: "teal" },
  SENT: { zh: "已发给屋主", en: "Sent to owner", tone: "gray" },
};

/** Only a draft can be edited or rebuilt; a confirmed one goes back to draft first. */
export const canEditReport = (status: string) => status === "DRAFT";

const WIN_ANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
/** Keep only what the PDF's Helvetica (WinAnsi) can print — Chinese and emoji are dropped. */
export function pdfSafe(s: string | null | undefined): string {
  return Array.from((s ?? "").replace(/−/g, "-").replace(/\s+/g, " "))
    .filter((c) => c.charCodeAt(0) <= 0xff || WIN_ANSI_EXTRA.includes(c))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}
/** True when a label has letters the PDF can't print (the editor shows a warning). */
export const hasUnprintable = (s: string | null | undefined) =>
  Array.from(s ?? "").some((c) => c !== "−" && c.charCodeAt(0) > 0xff && !WIN_ANSI_EXTRA.includes(c));

