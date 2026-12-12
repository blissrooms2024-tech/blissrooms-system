/**
 * 维修工钱 — docs/RULES.md 第 31 条 (Chloe 11/12/2026).
 *
 *  - 完成之前要齐：修前照片（租客报修的也算）、修后照片；外包还要报价单或收据（最少 1 样）和金额
 *  - 工钱 = 实际金额（有收据）；只有报价单 = 报价金额
 *  - 按人出工钱：付给报修指派的那个人，一次转账 = 1 张付款单 MNTyymmnn
 *
 * Rules that need no database live here, so the 报修页, 报销 › 维修工钱, the 师傅上传链接, the
 * APIs and tests/rules.test.ts all use the same ones.
 */
import { isBossUser } from "@/lib/roles";
import { missingInfo, type PersonInfo } from "@/lib/technicians";

export type WorkerType = "IN_HOUSE" | "OUTSOURCED" | null;

/** What a repair has for its 工钱 (photos, files, amounts). */
export interface WageJob {
  workerType: WorkerType;
  /** The tenant's (or whoever opened it) photos — they count as 修前照片. */
  photos: string[];
  workerBeforePhotos: string[];
  workerAfterPhotos: string[];
  quoteUrls: string[];
  receiptUrls: string[];
  /** Older jobs' single 单据 — counts as a receipt. */
  invoiceUrl?: string | null;
  quoteAmount: number | null;
  actualAmount: number | null;
}

/** JSON column → list of URLs (anything else ignored). */
export function urlList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
}

/** Every receipt, the old `invoiceUrl` included (once). */
export function receiptsOf(j: Pick<WageJob, "receiptUrls" | "invoiceUrl">): string[] {
  return j.invoiceUrl && !j.receiptUrls.includes(j.invoiceUrl) ? [j.invoiceUrl, ...j.receiptUrls] : j.receiptUrls;
}

/** The tenant already sent photos → the repair person doesn't need to take 修前照片. */
export const hasTenantPhotos = (j: Pick<WageJob, "photos">) => j.photos.length > 0;

export type Gap = "before" | "after" | "quoteOrReceipt" | "quoteAmount" | "actualAmount";

export const GAP_LABELS: Record<Gap, { zh: string; en: string }> = {
  before: { zh: "修前照片", en: "before photo" },
  after: { zh: "修后照片", en: "after photo" },
  quoteOrReceipt: { zh: "报价单或收据（最少 1 样）", en: "a quotation or receipt" },
  quoteAmount: { zh: "报价金额", en: "quoted amount" },
  actualAmount: { zh: "实际金额（收据上的）", en: "actual amount (from the receipt)" },
};

const positive = (n: number | null | undefined) => n != null && Number.isFinite(n) && n > 0;

/** 外包的修前、修后照片一定要吗？暂时不强制（Chloe 12/12/2026：师傅的上传链接还打不开）。改回 true
 *  就一定要。内部员工的照片一直都要。 */
export const OUTSOURCED_PHOTOS_REQUIRED = false;

/**
 * What's still missing before 「完成」/「完成（交去审核）」 can be pressed. Empty = ready.
 *  - 修前照片: the tenant's photos count; otherwise the repair person uploads one
 *  - 修后照片: uploaded by the repair person
 *  - 外包: a quotation or a receipt (or both); a quotation needs its amount, a receipt its actual
 *    amount. Photos only while OUTSOURCED_PHOTOS_REQUIRED is on (off for now).
 *  - 内部员工: photos only (no quotation / receipt)
 */
export function completionGaps(j: WageJob): Gap[] {
  const out: Gap[] = [];
  const photos = j.workerType !== "OUTSOURCED" || OUTSOURCED_PHOTOS_REQUIRED;
  if (photos && !hasTenantPhotos(j) && j.workerBeforePhotos.length === 0) out.push("before");
  if (photos && j.workerAfterPhotos.length === 0) out.push("after");
  if (j.workerType === "OUTSOURCED") {
    const quotes = j.quoteUrls.length > 0;
    const receipts = receiptsOf(j).length > 0;
    if (!quotes && !receipts) out.push("quoteOrReceipt");
    if (quotes && !positive(j.quoteAmount)) out.push("quoteAmount");
    if (receipts && !positive(j.actualAmount)) out.push("actualAmount");
  }
  return out;
}

/** 「还差：修后照片、报价金额」 */
export function gapsText(gaps: Gap[], locale: "zh" | "en" = "zh"): string {
  if (!gaps.length) return "";
  const parts = gaps.map((g) => GAP_LABELS[g][locale]);
  return locale === "zh" ? `还差：${parts.join("、")}` : `Still missing: ${parts.join(", ")}`;
}

export type WageBasis = "RECEIPT" | "QUOTE";

/** An 外包 job's 工钱: the receipt's actual amount; with only a quotation, the quoted amount.
 *  Null when there's nothing to go by yet. */
export function wageFromFiles(j: WageJob): { amount: number; basis: WageBasis } | null {
  if (receiptsOf(j).length > 0 && positive(j.actualAmount)) return { amount: round2(j.actualAmount!), basis: "RECEIPT" };
  if (j.quoteUrls.length > 0 && positive(j.quoteAmount)) return { amount: round2(j.quoteAmount!), basis: "QUOTE" };
  return null;
}

/** Quotation and receipt both there and the receipt is more: by how much (else 0). It's still
 *  recorded as the receipt says — shown in red and emailed to every shareholder. */
export function overQuote(j: WageJob): number {
  if (j.quoteUrls.length === 0 || receiptsOf(j).length === 0) return 0;
  if (!positive(j.quoteAmount) || !positive(j.actualAmount)) return 0;
  const d = round2(j.actualAmount! - j.quoteAmount!);
  return d > 0 ? d : 0;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Sen-exact total of the wages on one voucher. */
export function wagesTotal(amounts: number[]): number {
  return Math.round(amounts.reduce((s, a) => s + Math.round(a * 100), 0)) / 100;
}

// ── 付给谁 ──────────────────────────────────────────────────────────────

export type PayeeKind = "STAFF" | "CONTRACTOR" | "MEMBER";

/** Who a repair's wage goes to = who it's assigned to: an in-house staff member; the Contractor
 *  when it does the job itself; the subcontractor / worker under it. Null for a name typed by
 *  hand (not on 维修工名单) — put them on the list and assign again before paying. */
export function payeeOf(j: {
  workerType: WorkerType;
  assignedWorkerId: string | null;
  contractorId: string | null;
  contractorMemberId: string | null;
}): { kind: PayeeKind; id: string } | null {
  if (j.workerType === "IN_HOUSE") return j.assignedWorkerId ? { kind: "STAFF", id: j.assignedWorkerId } : null;
  if (j.workerType === "OUTSOURCED") {
    if (j.contractorMemberId) return { kind: "MEMBER", id: j.contractorMemberId };
    if (j.contractorId) return { kind: "CONTRACTOR", id: j.contractorId };
  }
  return null;
}

export const payeeKey = (p: { kind: PayeeKind; id: string }) => `${p.kind}:${p.id}`;

/** What's missing before this person can be paid (维修工名单 to fill in): 电话、IC / Passport、银行、
 *  户口名字、户口号码. */
export function payeeMissing(p: PersonInfo): ReturnType<typeof missingInfo> {
  return missingInfo(p);
}

// ── 付款单 ──────────────────────────────────────────────────────────────

/** Boss, Admin pay wages out (and so make 付款单); 会计 only looks. */
export function canPayWages(u: { role: string }): boolean {
  return u.role === "ADMIN" || isBossUser(u);
}

/** Who sees 维修工钱 and every 付款单: Boss, Admin, 会计. */
export function canSeeWages(u: { role: string }): boolean {
  return canPayWages(u) || u.role === "ACCOUNTANT";
}

/** The counter a month's voucher numbers come from: "2026-12-11" → "MNT2612". */
export function voucherPrefix(paidDay: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(paidDay);
  if (!m) throw new Error(`Bad payment date: ${paidDay}`);
  return `MNT${m[1].slice(2)}${m[2]}`;
}

/** The nth voucher of the payment month: ("2026-12-11", 1) → "MNT261201". Never reused (an undone
 *  voucher's number isn't handed out again). */
export function voucherCode(paidDay: string, seq: number): string {
  return `${voucherPrefix(paidDay)}${String(seq).padStart(2, "0")}`;
}

/** Payment date: a real date, not later than today (Malaysian dates). */
export function paidDayError(paidDay: string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidDay) || Number.isNaN(Date.parse(paidDay))) return "付款日期不对";
  if (paidDay > today) return "付款日期不能是还没到的日子";
  return null;
}

/** Why a repair can't go on a voucher yet (null = it can). */
export function payBlock(j: { status: string; cost: number | null; costPaidAt: unknown; wagePayoutCode: string | null }): string | null {
  if (j.costPaidAt || j.wagePayoutCode) return "已经出过钱了";
  if (j.status !== "COMPLETED") return "还没「审核通过 · 已完成」";
  if (!positive(j.cost)) return "没有工钱";
  return null;
}

// ── 师傅上传链接 ─────────────────────────────────────────────────────────

/** The link works until the job is 审核通过 · 已完成 (or cancelled). */
export function uploadLinkOpen(status: string): boolean {
  return status !== "COMPLETED" && status !== "CANCELLED";
}

export type UploadSlot = "after" | "before" | "quote" | "receipt";

/** What the repair person is asked for on the link: 修后照片; 修前照片 only when the tenant sent
 *  none; 报价单 and 收据 (外包). */
export function uploadSlotsFor(j: Pick<WageJob, "photos" | "workerType">): UploadSlot[] {
  const out: UploadSlot[] = ["after"];
  if (!hasTenantPhotos(j)) out.push("before");
  if (j.workerType !== "IN_HOUSE") out.push("quote", "receipt");
  return out;
}

/** Files kept per kind on one repair (a long PDF counts one per page). */
export const MAX_FILES_PER_SLOT = 30;

/** The column each kind of file is kept in. */
export const SLOT_FIELD = {
  after: "workerAfterPhotos",
  before: "workerBeforePhotos",
  quote: "quoteUrls",
  receipt: "receiptUrls",
} as const satisfies Record<UploadSlot, string>;
