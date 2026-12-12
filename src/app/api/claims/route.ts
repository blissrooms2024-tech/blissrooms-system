import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { newId } from "@/lib/id";
import { serialize } from "@/lib/serialize";
import {
  bossEditNeedsReason,
  canApproveClaim,
  canApproveClaims,
  canClaimForOthers,
  canPayClaim,
  canSeeAllClaims,
  canSubmitClaims,
  canUseClaims,
  canWithdraw,
  CLAIM_CATEGORIES,
  CLAIM_STATUSES,
  CLAIM_SUBMIT_ROLES,
  isOwnClaim,
  MAX_RECEIPTS_PER_CLAIM,
  submitterCanEdit,
  type ClaimStatus,
} from "@/lib/claims";
import { claimInclude, resolveClaimInput, shownHistoryOf, tellApprovers } from "@/lib/claimServer";
import { COMPANY } from "@/lib/config";
import { withActivity } from "@/lib/activity";
import { amountFromToken, findSameReceipt, receiptReaderOn } from "@/lib/receiptReader";

/**
 * GET /api/claims?scope=mine|all&status=PENDING
 *  - scope=mine (default): the caller's own claims
 *  - scope=mine (default): the caller's own claims, and ones they claimed for someone (代报)
 *  - scope=all: everyone's claims — Boss / Admin only
 * Always returns the unit/room pick-list for the submit form and the reviewer queue counts.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canUseClaims(user)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }

  const scope = req.nextUrl.searchParams.get("scope") === "all" ? "all" : "mine";
  if (scope === "all" && !canSeeAllClaims(user)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  const statusParam = req.nextUrl.searchParams.get("status");
  const status = statusParam && (CLAIM_STATUSES as readonly string[]).includes(statusParam) ? (statusParam as ClaimStatus) : undefined;
  const forOthers = canClaimForOthers(user);

  const [claims, properties, counts, people] = await Promise.all([
    prisma.expenseClaim.findMany({
      where: {
        ...(scope === "mine" ? { OR: [{ submittedById: user.sub }, { createdById: user.sub }] } : {}),
        ...(status ? { status } : {}),
      },
      include: claimInclude,
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
    prisma.property.findMany({
      where: { OR: [{ status: null }, { status: { not: "Inactive" } }] },
      select: {
        propertyCode: true,
        name: true,
        building: { select: { name: true } },
        info: { select: { unitNo: true } },
        rooms: { select: { roomCode: true }, orderBy: { roomCode: "asc" } },
      },
      orderBy: { propertyCode: "asc" },
    }),
    canSeeAllClaims(user)
      ? prisma.expenseClaim.groupBy({ by: ["status"], _count: { _all: true }, _sum: { amount: true } })
      : Promise.resolve([]),
    // 代报: who Boss / Admin can claim for.
    forOthers
      ? prisma.user.findMany({
          where: { status: "ACTIVE", roles: { hasSome: [...CLAIM_SUBMIT_ROLES] } },
          select: { userCode: true, name: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
  ]);

  // 记录付款: who each approved claim pays back, with the bank details the 付款单 prints — the pay
  // page shows them and won't go on while the account name or number is missing (第 17 条).
  const payeeIds = canPayClaim(user) ? [...new Set(claims.filter((c) => c.status === "APPROVED").map((c) => c.submittedById))] : [];
  const payeeRows = payeeIds.length
    ? await prisma.user.findMany({
        where: { id: { in: payeeIds } },
        select: { id: true, name: true, bankName: true, bankAccountName: true, bankAccountNumber: true },
      })
    : [];
  const payees = Object.fromEntries(
    payeeRows.map((u) => [
      u.id,
      { name: u.name, bankName: u.bankName?.trim() || null, bankAccountName: u.bankAccountName?.trim() || null, bankAccountNumber: u.bankAccountNumber?.trim() || null },
    ])
  );

  const summary: Record<string, { count: number; amount: number }> = {};
  for (const c of counts) summary[c.status] = { count: c._count._all, amount: Number(c._sum.amount ?? 0) };

  return NextResponse.json({
    success: true,
    me: user.sub,
    canSubmit: canSubmitClaims(user),
    canSeeAll: canSeeAllClaims(user),
    canApprove: canApproveClaims(user),
    canPay: canPayClaim(user),
    payees,
    canClaimForOthers: forOthers,
    people: people.map((p) => ({ userCode: p.userCode, name: p.name, isMe: p.userCode === user.userCode })),
    companyAccount: `${COMPANY.BANK} ${COMPANY.ACC_NO}`,
    // The form reads receipt photos for you (ANTHROPIC_API_KEY set).
    canRead: canSubmitClaims(user) && receiptReaderOn(),
    claims: serialize(
      claims.map((c) => {
        const status = c.status as ClaimStatus;
        const own = isOwnClaim(user, c);
        const approver = canApproveClaims(user);
        return {
          claimCode: c.claimCode,
          /** The phone's key for this claim — lets the form drop it from a leftover draft. */
          clientKey: c.clientKey,
          status,
          isMine: c.submittedById === user.sub,
          submittedById: c.submittedById,
          submittedByName: c.submittedByName,
          createdByName: c.createdByName,
          propertyCode: c.property?.propertyCode ?? null,
          propertyName: c.property?.name ?? null,
          roomCode: c.room?.roomCode ?? null,
          category: c.category,
          customLabel: c.customLabel,
          amount: c.amount,
          expenseDate: c.expenseDate,
          periodMonth: c.periodMonth,
          notes: c.notes,
          receipts: c.receipts,
          merchant: c.merchant,
          receiptNo: c.receiptNo,
          receiptAmount: c.receiptAmount,
          reviewedByName: c.reviewedByName,
          reviewedAt: c.reviewedAt,
          rejectReason: c.rejectReason,
          expenseCode: c.expense?.expenseCode ?? null,
          paidAt: c.paidAt,
          paidRef: c.paidRef,
          paidSlip: c.paidSlip,
          paidByName: c.paidByName,
          paidMethod: c.paidMethod,
          paidFrom: c.paidFrom,
          payBatch: c.payBatch,
          history: shownHistoryOf(c),
          createdAt: c.createdAt,
          // What this person may do with it (the API checks again).
          can: {
            approve: status === "PENDING" && canApproveClaim(user, c),
            pay: status === "APPROVED" && canPayClaim(user),
            unapprove: status === "APPROVED" && approver,
            edit: (own && submitterCanEdit(status)) || (approver && status !== "REJECTED"),
            editNeedsReason: !(own && submitterCanEdit(status)) && bossEditNeedsReason(status),
            withdraw: canWithdraw(status) && (own || approver),
          },
        };
      })
    ),
    // The form picks a condo first, then the unit number in it.
    properties: properties.map(({ building, info, ...p }) => ({ ...p, building: building?.name ?? null, unitNo: info?.unitNo ?? null })),
    summary,
  });
}

const schema = z.object({
  /** Empty = company overhead (not tied to a unit). */
  propertyCode: z.string().trim().optional().default(""),
  roomCode: z.string().trim().optional().default(""),
  category: z.enum(CLAIM_CATEGORIES),
  customLabel: z.string().trim().max(60).optional().default(""),
  amount: z.coerce.number().positive().max(1_000_000),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().trim().max(500).optional().default(""),
  receipts: z.array(z.string().min(1)).min(1).max(MAX_RECEIPTS_PER_CLAIM),
  /** As read off the receipt (staff can correct them). */
  merchant: z.string().trim().max(80).optional().default(""),
  receiptNo: z.string().trim().max(40).optional().default(""),
  /** From /api/claims/read: carries the total the photos were read as. */
  readToken: z.string().max(2000).optional().default(""),
  /** The person saw the "already claimed?" warning and is sure. */
  allowDuplicate: z.boolean().optional().default(false),
  /** 代报: Boss / Admin claiming for this person (their user code). Empty = for myself. */
  forUserCode: z.string().trim().max(40).optional().default(""),
  /** Made by the phone for this one claim: sending it again (weak signal, double tap) returns
   * the same claim instead of making a second one. */
  clientKey: z.string().trim().min(8).max(64).optional(),
  /** Part of 一次提交多笔: the form emails the approvers once for the whole lot (/api/claims/notify). */
  notifyLater: z.boolean().optional().default(false),
});

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canSubmitClaims(user)) {
    return NextResponse.json({ success: false, message: "没有权限提交报销" }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const missing = parsed.error.issues[0]?.path[0];
    const message =
      missing === "receipts" ? "请至少上传一张单据照片" : missing === "category" ? "请选类别" : missing === "expenseDate" ? "请选单据日期" : "资料格式不对";
    return NextResponse.json({ success: false, message }, { status: 400 });
  }
  const d = parsed.data;

  // Sent before (double tap / retry on a weak signal): hand back the claim it already made.
  if (d.clientKey) {
    const existing = await prisma.expenseClaim.findUnique({ where: { clientKey: d.clientKey }, select: { claimCode: true } });
    if (existing) return NextResponse.json({ success: true, claimCode: existing.claimCode, repeat: true, message: `✅ 报销已提交: ${existing.claimCode}` });
  }

  // 代报: whose claim it is.
  let owner = { id: user.sub, name: user.name };
  if (d.forUserCode && d.forUserCode !== user.userCode) {
    if (!canClaimForOthers(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以代别人报销" }, { status: 403 });
    const target = await prisma.user.findUnique({ where: { userCode: d.forUserCode }, select: { id: true, name: true, role: true, status: true } });
    if (!target || target.status !== "ACTIVE" || !canSubmitClaims(target)) {
      return NextResponse.json({ success: false, message: "找不到这位同事（或他不能报销）" }, { status: 400 });
    }
    owner = { id: target.id, name: target.name };
  }

  const checked = await resolveClaimInput(d);
  if ("error" in checked) return NextResponse.json({ success: false, message: checked.error }, { status: checked.status ?? 400 });

  // The same receipt claimed twice, or the same person + day + amount: ask first.
  if (!d.allowDuplicate) {
    const sameAs = await findSameReceipt({
      merchant: d.merchant || null,
      receiptNo: d.receiptNo || null,
      amount: d.amount,
      date: d.expenseDate,
      submittedById: owner.id,
    });
    if (sameAs.length) {
      return NextResponse.json(
        { success: false, sameAs, message: `这张单据好像已经报过：${sameAs.map((c) => c.claimCode).join("、")}` },
        { status: 409 }
      );
    }
  }
  const receiptAmount = d.readToken ? await amountFromToken(d.readToken, user.sub, d.receipts) : null;

  const claimCode = await newId("CL");
  try {
    await prisma.expenseClaim.create({
      data: {
        claimCode,
        submittedById: owner.id,
        submittedByName: owner.name,
        createdById: owner.id === user.sub ? null : user.sub,
        createdByName: owner.id === user.sub ? null : user.name,
        clientKey: d.clientKey ?? null,
        propertyId: checked.propertyId,
        roomId: checked.roomId,
        category: d.category,
        customLabel: d.category === "OTHER" ? d.customLabel || null : null,
        amount: d.amount,
        expenseDate: checked.expenseDate,
        periodMonth: d.expenseDate.slice(0, 7),
        notes: d.notes || null,
        receipts: d.receipts,
        merchant: d.merchant || null,
        receiptNo: d.receiptNo || null,
        receiptAmount,
      },
    });
  } catch (e) {
    // Two sends of the same claim at the same moment: the other one won — return it.
    if (d.clientKey && (e as { code?: string }).code === "P2002") {
      const existing = await prisma.expenseClaim.findUnique({ where: { clientKey: d.clientKey }, select: { claimCode: true } });
      if (existing) return NextResponse.json({ success: true, claimCode: existing.claimCode, repeat: true, message: `✅ 报销已提交: ${existing.claimCode}` });
    }
    throw e;
  }

  if (!d.notifyLater) after(() => tellApprovers([claimCode], false, user.name));
  const forWhom = owner.id === user.sub ? "" : `（代 ${owner.name} 报）`;
  return NextResponse.json({ success: true, claimCode, message: `✅ 报销已提交: ${claimCode}${forWhom}，等待审批` });
}

export const POST = withActivity(handlePOST);
