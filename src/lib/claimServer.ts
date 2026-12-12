/**
 * 报销 — the database side of docs/RULES.md 第 17 条: approving books the expense, paying records
 * the transfer, emails go to the right people. Used by /api/claims/[claimCode] (one claim) and
 * /api/claims/batch (一起审批 / 按人一起付款) so both do exactly the same thing.
 */
import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { BOSS_USERS_WHERE } from "@/lib/roles";
import { expenseCategoryLabel, expenseCategoryLabelEn } from "@/lib/config";
import { claimVoucherCode, claimVoucherPrefix, isOwnUploadUrl, type ClaimHistoryEntry, type ClaimPayee } from "@/lib/claims";
import { roomRef, unitRef } from "@/lib/roomRef";
import { takePayCode } from "@/lib/payCodeServer";
import { notifyApproversClaimsSubmitted, notifyClaimOwner, type ClaimMailLine, type ClaimOutcome } from "@/lib/mail";
import type { ExpenseClaim, Prisma } from "@/generated/prisma/client";

/** An open transaction on our (extended) client. */
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type Actor = { sub: string; name: string };

export const claimInclude = {
  property: { select: { propertyCode: true, name: true, building: { select: { code: true } }, info: { select: { unitNo: true } } } },
  room: { select: { roomCode: true, isCarpark: true } },
  expense: { select: { expenseCode: true } },
} as const;

export function historyOf(c: Pick<ExpenseClaim, "history">): ClaimHistoryEntry[] {
  return Array.isArray(c.history) ? (c.history as unknown as ClaimHistoryEntry[]) : [];
}

/** The history to show on the claim card — without the bank details kept for the 付款单. */
export function shownHistoryOf(c: Pick<ExpenseClaim, "history">): ClaimHistoryEntry[] {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  return historyOf(c).map(({ payee, ...h }) => h);
}

export function withHistory(c: Pick<ExpenseClaim, "history">, entry: Omit<ClaimHistoryEntry, "at">): Prisma.InputJsonValue {
  return [...historyOf(c), { at: new Date().toISOString(), ...entry }] as unknown as Prisma.InputJsonValue;
}

/** What the booked expense says, kept in step with the claim. */
export function expenseFields(c: ExpenseClaim) {
  return {
    propertyId: c.propertyId,
    roomId: c.roomId,
    category: c.category,
    customLabel: c.customLabel,
    amount: c.amount,
    periodMonth: c.periodMonth,
    expenseDate: c.expenseDate,
    notes: [`报销 ${c.claimCode} · ${c.submittedByName}`, c.merchant, c.notes].filter(Boolean).join(" — "),
  };
}

/** PENDING → APPROVED, booking the expense (P&L month = receipt date). False if someone got there first. */
export async function approveClaim(tx: Tx, claim: ExpenseClaim, by: Actor, now = new Date()): Promise<string | null> {
  const expenseCode = await newId("EX", tx);
  const expense = await tx.expense.create({ data: { expenseCode, ...expenseFields(claim), recordedBy: by.name } });
  const updated = await tx.expenseClaim.updateMany({
    where: { id: claim.id, status: "PENDING" },
    data: {
      status: "APPROVED",
      expenseId: expense.id,
      reviewedById: by.sub,
      reviewedByName: by.name,
      reviewedAt: now,
      rejectReason: null,
      history: withHistory(claim, { by: by.name, action: "approve", ...(by.sub === claim.submittedById ? { reason: "自批" } : {}) }),
    },
  });
  if (updated.count !== 1) throw new Error("ALREADY_HANDLED");
  return expenseCode;
}

export interface PayDetails {
  paidAt: Date;
  paidMethod: string;
  paidFrom: string;
  paidRef: string;
  paidSlip: string;
  /** The 付款单 number (ECF…) — docs/RULES.md 第 17 条. */
  payBatch: string;
  payee: ClaimPayee;
}

/** The person a claim pays back, with the bank details the 付款单 prints. */
export async function loadPayee(submittedById: string, fallbackName: string): Promise<ClaimPayee> {
  const u = await prisma.user.findUnique({
    where: { id: submittedById },
    select: { name: true, bankName: true, bankAccountName: true, bankAccountNumber: true },
  });
  return {
    name: u?.name ?? fallbackName,
    bankName: u?.bankName?.trim() || null,
    bankAccountName: u?.bankAccountName?.trim() || null,
    bankAccountNumber: u?.bankAccountNumber?.trim() || null,
  };
}

/** The 付款单 number for this payment: exactly the one the pay page showed (it went in the bank
 *  transfer reference), or the next free one when none was shown. */
export function takeClaimVoucher(paidDay: string, shown?: string | null) {
  return takePayCode(claimVoucherPrefix(paidDay), (seq) => claimVoucherCode(paidDay, seq), shown);
}

/** APPROVED → PAID with the transfer details. */
export async function payClaim(tx: Tx, claim: ExpenseClaim, by: Actor, p: PayDetails): Promise<void> {
  const updated = await tx.expenseClaim.updateMany({
    where: { id: claim.id, status: "APPROVED" },
    data: {
      status: "PAID",
      paidAt: p.paidAt,
      paidMethod: p.paidMethod || null,
      paidFrom: p.paidFrom || null,
      paidRef: p.paidRef || null,
      paidSlip: p.paidSlip || null,
      payBatch: p.payBatch,
      paidById: by.sub,
      paidByName: by.name,
      history: withHistory(claim, { by: by.name, action: "pay", voucher: p.payBatch, payee: p.payee }),
    },
  });
  if (updated.count !== 1) throw new Error("ALREADY_HANDLED");
}

type ClaimPlace = {
  property?: { propertyCode: string; name: string; building?: { code: string | null } | null; info?: { unitNo: string | null } | null } | null;
  room?: { roomCode: string; isCarpark?: boolean } | null;
};

/** Where a claim's money went, as the team names it: the Room code (PXC-2503-05) or unit code
 *  (PXC-2503) — the system code while it has none — or 公司开销. docs/RULES.md 第 10 条. */
export function claimPlace(c: ClaimPlace): string {
  const p = c.property;
  if (!p) return "公司开销";
  const unit = { buildingCode: p.building?.code, unitNo: p.info?.unitNo, unitName: p.name };
  if (c.room) return roomRef({ ...unit, roomCode: c.room.roomCode, propertyCode: p.propertyCode, isCarpark: !!c.room.isCarpark }) ?? c.room.roomCode;
  return unitRef(unit) ?? p.propertyCode;
}

export function mailLine(c: ExpenseClaim & ClaimPlace): ClaimMailLine {
  return {
    claimCode: c.claimCode,
    amount: Number(c.amount),
    what: [expenseCategoryLabel(c.category, c.customLabel), c.merchant, claimPlace(c)].filter(Boolean).join(" · "),
  };
}

/** Email the person the claims are for (one email for the lot). Never throws. */
export async function tellOwner(
  submittedById: string,
  outcome: ClaimOutcome,
  claims: ExpenseClaim[],
  detail: { reason?: string; paidAt?: string; paidMethod?: string; voucher?: string },
  triggeredBy: string
) {
  try {
    const person = await prisma.user.findUnique({ where: { id: submittedById }, select: { name: true, email: true } });
    if (!person || !claims.length) return;
    const full = await prisma.expenseClaim.findMany({ where: { id: { in: claims.map((c) => c.id) } }, include: claimInclude });
    await notifyClaimOwner(person, outcome, full.map(mailLine), detail, triggeredBy);
  } catch (e) {
    console.error("[claims] owner email failed", e);
  }
}

/** Email every approver (the shareholders, except whoever the claims are for). Never throws. */
export async function tellApprovers(claimCodes: string[], resubmitted: boolean, triggeredBy: string) {
  try {
    const claims = await prisma.expenseClaim.findMany({
      where: { claimCode: { in: claimCodes }, status: "PENDING" },
      include: claimInclude,
      orderBy: { claimCode: "asc" },
    });
    if (!claims.length) return;
    // A batch is always one person's claims; group just in case.
    const bySubmitter = new Map<string, typeof claims>();
    for (const c of claims) bySubmitter.set(c.submittedById, [...(bySubmitter.get(c.submittedById) ?? []), c]);
    for (const [submittedById, list] of bySubmitter) {
      const approvers = await prisma.user.findMany({
        where: { ...BOSS_USERS_WHERE, status: "ACTIVE", id: { not: submittedById } },
        select: { name: true, email: true },
      });
      if (approvers.length) await notifyApproversClaimsSubmitted(approvers, list[0].submittedByName, list.map(mailLine), resubmitted, triggeredBy);
    }
  } catch (e) {
    console.error("[claims] approver email failed", e);
  }
}

/** Runs fn in a transaction; false when the claim was already handled by someone else. */
export async function once(fn: (tx: Tx) => Promise<unknown>): Promise<boolean> {
  return prisma
    .$transaction(async (tx) => {
      await fn(tx);
      return true;
    })
    .catch((e: Error) => (e.message === "ALREADY_HANDLED" ? false : Promise.reject(e)));
}

/** Checks a claim's unit / room / dates / files. Shared with editing (/api/claims/[claimCode]). */
export async function resolveClaimInput(d: {
  propertyCode: string;
  roomCode: string;
  category: string;
  customLabel: string;
  expenseDate: string;
  receipts: string[];
}): Promise<{ error: string; status?: number } | { propertyId: string | null; roomId: string | null; expenseDate: Date }> {
  if (d.category === "OTHER" && !d.customLabel) return { error: "「其他」类型要填支出名称" };
  if (!d.receipts.every(isOwnUploadUrl)) return { error: "单据文件无效，请重新上传" };
  const expenseDate = new Date(`${d.expenseDate}T00:00:00.000Z`);
  if (isNaN(expenseDate.getTime()) || expenseDate.getTime() > Date.now() + 24 * 3600 * 1000) return { error: "单据日期不能是未来" };

  let propertyId: string | null = null;
  let roomId: string | null = null;
  if (d.propertyCode) {
    const property = await prisma.property.findUnique({ where: { propertyCode: d.propertyCode } });
    if (!property) return { error: "找不到这个单位", status: 404 };
    propertyId = property.id;
    if (d.roomCode) {
      const room = await prisma.room.findUnique({ where: { roomCode: d.roomCode } });
      if (!room || room.propertyId !== property.id) return { error: "这个房间不属于所选单位" };
      roomId = room.id;
    }
  } else if (d.roomCode) {
    return { error: "选房间前要先选单位" };
  }
  return { propertyId, roomId, expenseDate };
}


// ── 报销付款单 (docs/RULES.md 第 17 条) ──────────────────────────────────────────

export interface ClaimVoucherLine {
  claimCode: string;
  expenseDate: string | null;
  category: string;
  place: string;
  merchant: string | null;
  amount: number;
}

export interface ClaimVoucherData {
  voucherCode: string;
  paidAt: string | null;
  method: string | null;
  paidFrom: string | null;
  paidRef: string | null;
  paidByName: string | null;
  submittedById: string;
  payee: ClaimPayee;
  total: number;
  lines: ClaimVoucherLine[];
}

/** One 付款单: every claim paid on it, and who was paid (their bank details as they were then). */
export async function loadClaimVoucher(code: string): Promise<ClaimVoucherData | null> {
  const claims = await prisma.expenseClaim.findMany({
    where: { payBatch: code, status: "PAID" },
    orderBy: { claimCode: "asc" },
    include: claimInclude,
  });
  if (!claims.length) return null;
  const first = claims[0];
  const kept = historyOf(first)
    .filter((h) => h.action === "pay" && h.voucher === code && h.payee)
    .at(-1)?.payee;
  const payee = kept ?? (await loadPayee(first.submittedById, first.submittedByName));
  const lines = claims.map((c) => ({
    claimCode: c.claimCode,
    expenseDate: c.expenseDate ? c.expenseDate.toISOString().slice(0, 10) : null,
    category: expenseCategoryLabelEn(c.category, c.customLabel),
    place: c.property ? claimPlace(c) : "Company expense",
    merchant: c.merchant,
    amount: Number(c.amount),
  }));
  return {
    voucherCode: code,
    paidAt: first.paidAt ? first.paidAt.toISOString().slice(0, 10) : null,
    method: first.paidMethod,
    paidFrom: first.paidFrom,
    paidRef: first.paidRef,
    paidByName: first.paidByName,
    submittedById: first.submittedById,
    payee,
    total: Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100,
    lines,
  };
}
