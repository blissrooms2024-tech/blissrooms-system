import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import {
  bossEditNeedsReason,
  canApproveClaim,
  canApproveClaims,
  canPayClaim,
  canWithdraw,
  changedFields,
  CLAIM_CATEGORIES,
  claimPeriodMonth,
  isOwnClaim,
  isOwnUploadUrl,
  MAX_RECEIPTS_PER_CLAIM,
  PAYEE_GAP_LABELS,
  payeeBankGaps,
  statusAfterEdit,
  submitterCanEdit,
  type ClaimStatus,
} from "@/lib/claims";
import {
  approveClaim,
  expenseFields,
  loadPayee,
  once,
  payClaim,
  resolveClaimInput,
  takeClaimVoucher,
  tellApprovers,
  tellOwner,
  withHistory,
} from "@/lib/claimServer";
import { findSameReceipt } from "@/lib/receiptReader";
import { withActivity } from "@/lib/activity";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  /** 退回修改: back to the submitter to fix and send again (same claim code). */
  z.object({ action: z.literal("return"), reason: z.string().trim().min(1).max(300) }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(1).max(300) }),
  z.object({
    action: z.literal("pay"),
    paidAt: day,
    paidMethod: z.string().trim().max(20).optional().default(""),
    paidFrom: z.string().trim().max(80).optional().default(""),
    paidRef: z.string().trim().max(80).optional().default(""),
    paidSlip: z.string().optional().default(""),
    /** The 付款单 number the pay page showed (it goes in the bank transfer reference). */
    voucher: z.string().trim().max(20).optional().default(""),
  }),
  /** A shareholder undoing a mistaken approval (before it's been paid back). */
  z.object({ action: z.literal("unapprove") }),
  z.object({
    action: z.literal("edit"),
    propertyCode: z.string().trim().default(""),
    roomCode: z.string().trim().default(""),
    category: z.enum(CLAIM_CATEGORIES),
    customLabel: z.string().trim().max(60).default(""),
    amount: z.coerce.number().positive().max(1_000_000),
    expenseDate: day,
    notes: z.string().trim().max(500).default(""),
    merchant: z.string().trim().max(80).default(""),
    receiptNo: z.string().trim().max(40).default(""),
    receipts: z.array(z.string().min(1)).min(1).max(MAX_RECEIPTS_PER_CLAIM),
    /** Why — required when a shareholder changes an approved or paid claim. */
    reason: z.string().trim().max(300).default(""),
    allowDuplicate: z.boolean().default(false),
  }),
]);

function fail(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, message, ...extra }, { status });
}

/**
 * One claim (docs/RULES.md 第 17 条):
 *  - approve: PENDING → APPROVED, books the expense (P&L month = receipt date). Shareholders (own ones too, marked 自批).
 *  - return:  PENDING → RETURNED (退回修改) with a reason; the submitter fixes it and it comes back PENDING.
 *  - reject:  PENDING / RETURNED → REJECTED with a reason.
 *  - pay:     APPROVED → PAID with date, method, account (slip optional). Any shareholder.
 *  - unapprove: APPROVED → PENDING, the booked expense goes.
 *  - edit: the submitter while PENDING / RETURNED; a shareholder any time (with a reason once approved).
 * Every change is a conditional update on the status it started from, so two people pressing at
 * once can't both succeed, and every change is in the claim's history and the activity log.
 */
async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ claimCode: string }> }) {
  const user = await getCurrentUser();
  if (!user) return fail("请重新登录", 401);

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const missing = parsed.error.issues[0]?.path[0];
    return fail(missing === "reason" ? "请写原因" : missing === "receipts" ? "请至少上传一张单据照片" : "资料格式不对");
  }
  const body = parsed.data;

  const { claimCode } = await params;
  const claim = await prisma.expenseClaim.findUnique({ where: { claimCode } });
  if (!claim) return fail("找不到这笔报销", 404);
  const status = claim.status as ClaimStatus;
  const by = { sub: user.sub, name: user.name };
  const now = new Date();

  if (body.action === "approve") {
    if (!canApproveClaim(user, claim)) {
      return fail("只有股东（Boss）可以批准报销", 403);
    }
    if (status !== "PENDING") return fail("这笔报销已经处理过了", 409);
    let expenseCode: string | null = null;
    const ok = await once(async (tx) => {
      expenseCode = await approveClaim(tx, claim, by, now);
    });
    if (!ok) return fail("这笔报销已经处理过了", 409);
    after(() => tellOwner(claim.submittedById, "approved", [claim], {}, user.name));
    return NextResponse.json({ success: true, message: `✅ 已批准 ${claimCode}，已记入支出 ${expenseCode}` });
  }

  if (body.action === "return" || body.action === "reject") {
    if (!canApproveClaim(user, claim)) return fail("只有股东（Boss）可以退回或拒绝报销", 403);
    const from: ClaimStatus[] = body.action === "return" ? ["PENDING"] : ["PENDING", "RETURNED"];
    const updated = await prisma.expenseClaim.updateMany({
      where: { id: claim.id, status: { in: from } },
      data: {
        status: body.action === "return" ? "RETURNED" : "REJECTED",
        rejectReason: body.reason,
        reviewedById: user.sub,
        reviewedByName: user.name,
        reviewedAt: now,
        history: withHistory(claim, { by: user.name, action: body.action, reason: body.reason }),
      },
    });
    if (updated.count !== 1) return fail("这笔报销已经处理过了", 409);
    after(() => tellOwner(claim.submittedById, body.action === "return" ? "returned" : "rejected", [claim], { reason: body.reason }, user.name));
    return NextResponse.json({ success: true, message: body.action === "return" ? `已退回 ${claimCode}，等提交人修改` : `已拒绝 ${claimCode}` });
  }

  if (body.action === "pay") {
    if (!canPayClaim(user)) return fail("只有股东（Boss）可以记录付款", 403);
    const paidAt = new Date(`${body.paidAt}T00:00:00.000Z`);
    if (isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 24 * 3600 * 1000) return fail("付款日期不能是未来");
    if (body.paidSlip && !isOwnUploadUrl(body.paidSlip)) return fail("转账单文件无效，请重新上传");
    if (status !== "APPROVED") return fail(status === "PAID" ? "这笔已经记录付款了" : "要先批准才能记录付款", 409);
    // 付款单 (docs/RULES.md 第 17 条): one claim paid alone still gets one; it prints the account
    // name and number, so both must be on file.
    const payee = await loadPayee(claim.submittedById, claim.submittedByName);
    const gaps = payeeBankGaps(payee);
    if (gaps.length) return fail(`${payee.name} 还没有${gaps.map((g) => PAYEE_GAP_LABELS[g].zh).join("、")}，先在「用户」补好才能记录付款`);
    const taken = await takeClaimVoucher(body.paidAt, body.voucher || null);
    if (!taken.ok) return fail(taken.message, taken.status);
    const payBatch = taken.code;
    const ok = await once((tx) => payClaim(tx, claim, by, { ...body, paidAt, payBatch, payee }));
    if (!ok) return fail("这笔刚刚已经记录付款了，请刷新", 409);
    after(() => tellOwner(claim.submittedById, "paid", [claim], { paidAt: body.paidAt, paidMethod: body.paidMethod, voucher: payBatch }, user.name));
    return NextResponse.json({ success: true, voucher: payBatch, message: `✅ 已记录付款给 ${claim.submittedByName}（${body.paidAt}）· 付款单 ${payBatch}` });
  }

  if (body.action === "unapprove") {
    if (!canApproveClaims(user)) return fail("只有股东（Boss）可以撤销批准", 403);
    if (status !== "APPROVED") return fail(status === "PAID" ? "已经付款的报销不能撤销" : "这笔报销不是已批准状态", 409);
    const ok = await once(async (tx) => {
      const updated = await tx.expenseClaim.updateMany({
        where: { id: claim.id, status: "APPROVED" },
        data: {
          status: "PENDING",
          expenseId: null,
          reviewedById: null,
          reviewedByName: null,
          reviewedAt: null,
          history: withHistory(claim, { by: user.name, action: "unapprove" }),
        },
      });
      if (updated.count !== 1) throw new Error("ALREADY_HANDLED");
      if (claim.expenseId) await tx.expense.delete({ where: { id: claim.expenseId } });
    });
    if (!ok) return fail("这笔报销状态已经变了，请刷新", 409);
    return NextResponse.json({ success: true, message: `已撤销批准，${claimCode} 回到待审批，相关支出已删除` });
  }

  // edit
  const asSubmitter = isOwnClaim(user, claim) && submitterCanEdit(status);
  const asBoss = canApproveClaims(user) && status !== "REJECTED";
  if (!asSubmitter && !asBoss) {
    return fail(submitterCanEdit(status) ? "只能改自己的报销" : "已批准的报销只有股东（Boss）可以改", 403);
  }
  if (!asSubmitter && bossEditNeedsReason(status) && !body.reason) return fail("改已批准 / 已付款的报销，请写修改原因");

  const checked = await resolveClaimInput(body);
  if ("error" in checked) return fail(checked.error, checked.status ?? 400);

  const next = {
    propertyId: checked.propertyId,
    roomId: checked.roomId,
    category: body.category,
    customLabel: body.category === "OTHER" ? body.customLabel || null : null,
    amount: body.amount,
    expenseDate: body.expenseDate,
    periodMonth: claimPeriodMonth(body.expenseDate),
    notes: body.notes || null,
    merchant: body.merchant || null,
    receiptNo: body.receiptNo || null,
    receipts: body.receipts,
  };
  const before = changedFields(
    { ...claim, amount: Number(claim.amount).toFixed(2), expenseDate: claim.expenseDate.toISOString().slice(0, 10) } as Record<string, unknown>,
    { ...next, amount: body.amount.toFixed(2) }
  );
  const resubmit = status === "RETURNED";
  if (!Object.keys(before).length && !resubmit) return fail("没有改动");

  if (!body.allowDuplicate && ("amount" in before || "expenseDate" in before || "merchant" in before || "receiptNo" in before)) {
    const sameAs = await findSameReceipt({
      merchant: next.merchant,
      receiptNo: next.receiptNo,
      amount: body.amount,
      date: body.expenseDate,
      submittedById: claim.submittedById,
      exceptCode: claim.claimCode,
    });
    if (sameAs.length) return fail(`这张单据好像已经报过：${sameAs.map((c) => c.claimCode).join("、")}`, 409, { sameAs });
  }

  const newStatus = statusAfterEdit(status, "amount" in before);
  const unbook = status === "APPROVED" && newStatus === "PENDING";
  const ok = await once(async (tx) => {
    const updated = await tx.expenseClaim.update({
      where: { id: claim.id, status },
      data: {
        ...next,
        expenseDate: checked.expenseDate,
        status: newStatus,
        ...(resubmit ? { rejectReason: null } : {}),
        ...(unbook ? { expenseId: null, reviewedById: null, reviewedByName: null, reviewedAt: null } : {}),
        history: withHistory(claim, {
          by: user.name,
          action: resubmit ? "resubmit" : "edit",
          ...(body.reason ? { reason: body.reason } : {}),
          before,
        }),
      },
    });
    if (unbook && claim.expenseId) await tx.expense.delete({ where: { id: claim.expenseId } });
    // Approved / paid and still booked: keep the expense (and so the P&L) in step.
    else if (updated.expenseId) await tx.expense.update({ where: { id: updated.expenseId }, data: expenseFields(updated) });
  }).catch((e: { code?: string }) => (e.code === "P2025" ? false : Promise.reject(e)));
  if (!ok) return fail("这笔报销状态已经变了，请刷新", 409);

  if (resubmit || unbook) after(() => tellApprovers([claimCode], true, user.name));
  const msg = resubmit
    ? `✅ ${claimCode} 已改好，重新提交等审批`
    : unbook
      ? `已修改 ${claimCode}；金额改了，回到待审批（原本的支出已删除）`
      : `✅ 已修改 ${claimCode}`;
  return NextResponse.json({ success: true, message: msg });
}

/** Withdraw a claim nobody has approved yet: the submitter (or whoever claimed for them), or a shareholder. */
async function handleDELETE(_req: NextRequest, { params }: { params: Promise<{ claimCode: string }> }) {
  const user = await getCurrentUser();
  if (!user) return fail("请重新登录", 401);

  const { claimCode } = await params;
  const claim = await prisma.expenseClaim.findUnique({ where: { claimCode } });
  if (!claim) return fail("找不到这笔报销", 404);
  if (!isOwnClaim(user, claim) && !canApproveClaims(user)) return fail("只能删除自己的报销", 403);
  if (!canWithdraw(claim.status as ClaimStatus)) return fail("已批准或已付款的报销不能删除", 409);

  const deleted = await prisma.expenseClaim.deleteMany({
    where: { id: claim.id, status: { in: ["PENDING", "RETURNED", "REJECTED"] } },
  });
  if (deleted.count !== 1) return fail("已批准或已付款的报销不能删除", 409);
  return NextResponse.json({ success: true, message: `已删除 ${claimCode}` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
