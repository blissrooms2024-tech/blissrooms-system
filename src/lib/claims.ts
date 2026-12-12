/**
 * 报销 — docs/RULES.md 第 17 条. Who can claim, who approves and pays, what each status lets
 * people change, the categories and the "same receipt?" check. Pure functions only (no database),
 * so tests/rules.test.ts can lock every rule; the API routes and pages all import from here.
 */
import { hasRole, isBossUser } from "./roles";

type Who = { sub: string; role: string; roles?: readonly string[] | null };

export type ClaimStatus = "PENDING" | "RETURNED" | "APPROVED" | "REJECTED" | "PAID";
export const CLAIM_STATUSES: readonly ClaimStatus[] = ["PENDING", "RETURNED", "APPROVED", "REJECTED", "PAID"];

/** Everyone who works for the company can claim with their own account (租客 can't). */
export const CLAIM_SUBMIT_ROLES = ["BOSS", "ADMIN", "ACCOUNTANT", "AGENT", "WORKER", "PURCHASER", "RENOVATION"] as const;

export function canSubmitClaims(user: { role: string } | null): boolean {
  return !!user && (CLAIM_SUBMIT_ROLES as readonly string[]).includes(user.role);
}

/** Boss, Admin and 会计 see everyone's claims (会计 only looks — docs/RULES.md 第 20 条). */
export function canSeeAllClaims(user: { role: string } | null): boolean {
  return !!user && (user.role === "BOSS" || user.role === "ADMIN" || user.role === "ACCOUNTANT");
}
/** Boss and Admin can claim for someone else (代报). */
export function canClaimForOthers(user: { role: string } | null): boolean {
  return !!user && (user.role === "BOSS" || user.role === "ADMIN");
}

/** Approve / 退回修改 / reject, and record the pay-back: the shareholders (accounts with the Boss
 * identity) working as Boss — or as Admin (Chloe 12/12/2026 定). An Admin account without the Boss
 * identity still can't. Pass the session user (it carries `roles`). */
export function canApproveClaims(user: { role: string; roles?: readonly string[] | null } | null): boolean {
  if (!user) return false;
  return isBossUser(user) || (user.role === "ADMIN" && hasRole(user, "BOSS"));
}
export const canPayClaims = canApproveClaims;

/** A shareholder may approve their own claim (Chloe 2/12/2026); it's marked 自批 in the claim's
 * history and the activity log shows who did it. */
export const SELF_APPROVE = true;

export function canApproveClaim(user: Who | null, claim: { submittedById: string }): boolean {
  return canApproveClaims(user) && (SELF_APPROVE || claim.submittedById !== user!.sub);
}

/** Paying back is just recording the transfer, so a shareholder may record their own; the
 * activity log shows who did it. */
export function canPayClaim(user: Who | null): boolean {
  return canPayClaims(user);
}

export function canUseClaims(user: { role: string } | null): boolean {
  return canSubmitClaims(user);
}

/** The person the claim is for, or whoever typed it in for them (代报). */
export function isOwnClaim(user: { sub: string }, claim: { submittedById: string; createdById?: string | null }): boolean {
  return claim.submittedById === user.sub || claim.createdById === user.sub;
}

/** The submitter changes their own claim only before it's approved: 待审批 or 退回修改. */
export function submitterCanEdit(status: ClaimStatus): boolean {
  return status === "PENDING" || status === "RETURNED";
}

/** A shareholder can change anyone's claim at any status (except rejected) — with a reason once
 * it's been approved, and the old values are kept in the claim's history. */
export function bossEditNeedsReason(status: ClaimStatus): boolean {
  return status === "APPROVED" || status === "PAID";
}

/** Withdraw (delete) a claim nobody has approved yet. */
export function canWithdraw(status: ClaimStatus): boolean {
  return status === "PENDING" || status === "RETURNED" || status === "REJECTED";
}

/**
 * What status a claim ends up in after an edit:
 *  - 退回修改 → fixed and sent again → 待审批 (same claim code)
 *  - 已批准 and the amount changed → back to 待审批 (approve it again; the booked expense goes)
 *  - otherwise it stays where it was (an approved / paid claim's expense is updated to match)
 */
export function statusAfterEdit(status: ClaimStatus, amountChanged: boolean): ClaimStatus {
  if (status === "RETURNED") return "PENDING";
  if (status === "APPROVED" && amountChanged) return "PENDING";
  return status;
}

/** 按人一起付款 / 一起审批: only one person's claims at a time, each still its own claim. */
export function oneSubmitter(claims: { submittedById: string }[]): boolean {
  return claims.length > 0 && claims.every((c) => c.submittedById === claims[0].submittedById);
}

/** Sum to the sen, for the totals shown before approving or paying several claims together. */
export function claimsTotal(claims: { amount: number | string }[]): number {
  return Math.round(claims.reduce((s, c) => s + Number(c.amount) * 100, 0)) / 100;
}

/**
 * Categories on the claim form (Chloe 2/12/2026): 维修、清洁、水电 (水费 / 电费)、WiFi、招待、
 * 员工餐、交通、办公用品、其他. Hardware-shop supplies (bulbs, tools) go under 维修.
 */
export const CLAIM_CATEGORIES = [
  "MAINTENANCE",
  "CLEANING",
  "WATER",
  "ELECTRIC",
  "WIFI",
  "ENTERTAINMENT",
  "STAFF_MEAL",
  "TRANSPORT",
  "OFFICE",
  "OTHER",
] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];

/** P&L month = the receipt's date (YYYY-MM), never the day it was claimed or paid. */
export function claimPeriodMonth(receiptDate: string): string {
  return receiptDate.slice(0, 7);
}

/** The same person claiming the same amount on the same day: ask "already claimed?" first,
 * even when the shop or receipt number wasn't filled in. */
export function sameDaySameAmount(
  a: { submittedById: string; amount: number; date: string },
  b: { submittedById: string; amount: number; date: string }
): boolean {
  return a.submittedById === b.submittedById && a.date === b.date && Math.abs(a.amount - b.amount) < 0.005;
}

/** One line in a claim's history. */
export interface ClaimHistoryEntry {
  at: string;
  by: string;
  action: "edit" | "return" | "resubmit" | "reject" | "approve" | "pay" | "unapprove";
  reason?: string;
  /** Values before an edit (only the fields that changed). */
  before?: Record<string, unknown>;
  /** pay: the 付款单 number and who was paid, as they were then. */
  voucher?: string;
  payee?: ClaimPayee;
}

// ── 报销付款单 (docs/RULES.md 第 17 条, Chloe 12/12/2026) ────────────────────────
// Every 记录已付款 — one claim or several of one person's together — is one transfer and one
// 付款单: ECF + 年 2 位 + 月 2 位 + 那个月第几张 2 位, by the payment date. Kept in `payBatch`
// (older pay-togethers there are PB-0001).

/** The person paid, as they were when paid — the 付款单 keeps showing these. */
export interface ClaimPayee {
  name: string;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
}

/** "2026-12-12" → "ECF2612" (also the counter's key). */
export function claimVoucherPrefix(paidDay: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(paidDay);
  if (!m) throw new Error(`Bad payment date: ${paidDay}`);
  return `ECF${m[1].slice(2)}${m[2]}`;
}

/** The nth 付款单 of the payment month: ("2026-12-12", 1) → "ECF261201". A number is never used
 *  again, even when the payment is undone. */
export function claimVoucherCode(paidDay: string, seq: number): string {
  return `${claimVoucherPrefix(paidDay)}${String(seq).padStart(2, "0")}`;
}

/** Is this `payBatch` a 付款单 number (not an older PB-0001)? */
export function isClaimVoucher(code: string | null | undefined): boolean {
  return !!code && /^ECF\d{6,}$/.test(code);
}

/** The bank details the person being paid still lacks — the 付款单 needs both, so no payment
 *  can be recorded until they're on that person's account (用户). */
export function payeeBankGaps(p: { bankAccountName?: string | null; bankAccountNumber?: string | null }): ("bankAccountName" | "bankAccountNumber")[] {
  const blank = (v?: string | null) => !v || !v.trim();
  const out: ("bankAccountName" | "bankAccountNumber")[] = [];
  if (blank(p.bankAccountName)) out.push("bankAccountName");
  if (blank(p.bankAccountNumber)) out.push("bankAccountNumber");
  return out;
}

export const PAYEE_GAP_LABELS: Record<ReturnType<typeof payeeBankGaps>[number], { zh: string; en: string }> = {
  bankAccountName: { zh: "银行户口名字", en: "Bank account name" },
  bankAccountNumber: { zh: "户口号码", en: "Account number" },
};

/** The fields that changed between two versions of a claim, with their old values. */
export function changedFields<T extends Record<string, unknown>>(before: T, after: Partial<T>): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(after) as (keyof T)[]) {
    const a = before[k];
    const b = after[k];
    const same = Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i]) : String(a ?? "") === String(b ?? "");
    if (!same) out[k] = a;
  }
  return out;
}

/** Only accept file links our own upload route produced (private Blob proxy, or local dev). */
export function isOwnUploadUrl(url: string): boolean {
  return url.startsWith("/api/blob?u=") || url.startsWith("/uploads/");
}

export const MAX_RECEIPTS_PER_CLAIM = 6;
/** Claims sent together from one form (一次提交多笔). */
export const MAX_CLAIMS_PER_BATCH = 20;
