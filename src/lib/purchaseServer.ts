/**
 * 采购 — the database side of docs/RULES.md 第 24 条 (the rules themselves are in lib/purchases):
 * what a purchase looks like on the page, the expense it books, and who gets which email.
 */
import { prisma } from "@/lib/prisma";
import { BOSS_USERS_WHERE } from "@/lib/roles";
import { expenseCategoryLabel } from "@/lib/config";
import { purchasePeriodMonth } from "@/lib/purchases";
import { unitRef } from "@/lib/roomRef";
import {
  notifyApproversPurchaseOverBudget,
  notifyApproversPurchaseRequested,
  notifyPurchaseRequester,
  type PurchaseMailInfo,
  type PurchaseOutcome,
} from "@/lib/mail";
import type { Prisma, PurchaseRequest } from "@/generated/prisma/client";

export const purchaseInclude = {
  property: { select: { propertyCode: true, name: true, building: { select: { code: true } }, info: { select: { unitNo: true } } } },
  setup: { select: { setupCode: true } },
  expense: { select: { expenseCode: true } },
} as const;

type WithInclude = PurchaseRequest & {
  property: { propertyCode: string; name: string; building?: { code: string | null } | null; info?: { unitNo: string | null } | null } | null;
  setup: { setupCode: string } | null;
  expense: { expenseCode: string } | null;
};

export interface PurchaseHistoryEntry {
  at: string;
  by: string;
  action: string;
  reason?: string;
}

export function withHistory(
  p: Pick<PurchaseRequest, "history">,
  entry: Omit<PurchaseHistoryEntry, "at">,
): Prisma.InputJsonValue {
  const list = Array.isArray(p.history)
    ? (p.history as unknown as PurchaseHistoryEntry[])
    : [];
  return [
    ...list,
    { at: new Date().toISOString(), ...entry },
  ] as unknown as Prisma.InputJsonValue;
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** What the page gets for one purchase. */
export function purchaseView(p: WithInclude) {
  return {
    purchaseCode: p.purchaseCode,
    requestedById: p.requestedById,
    requestedByName: p.requestedByName,
    propertyCode: p.property?.propertyCode ?? null,
    propertyName: p.property?.name ?? null,
    setupCode: p.setup?.setupCode ?? null,
    title: p.title,
    details: p.details,
    category: p.category,
    estAmount: Number(p.estAmount),
    neededBy: day(p.neededBy),
    status: p.status,
    reviewedByName: p.reviewedByName,
    reviewedAt: p.reviewedAt?.toISOString() ?? null,
    rejectReason: p.rejectReason,
    amount: p.amount === null ? null : Number(p.amount),
    merchant: p.merchant,
    receiptNo: p.receiptNo,
    purchaseDate: day(p.purchaseDate),
    receipts: p.receipts,
    paidFrom: p.paidFrom,
    boughtByName: p.boughtByName,
    expenseCode: p.expense?.expenseCode ?? null,
    history: Array.isArray(p.history)
      ? (p.history as unknown as PurchaseHistoryEntry[])
      : [],
    createdAt: p.createdAt.toISOString(),
  };
}
export type PurchaseView = ReturnType<typeof purchaseView>;

/** The expense a bought purchase books (that unit's, or company overhead). */
export function purchaseExpenseFields(p: PurchaseRequest) {
  return {
    propertyId: p.propertyId,
    category: p.category,
    amount: p.amount ?? p.estAmount,
    periodMonth: purchasePeriodMonth((p.purchaseDate ?? new Date()).toISOString().slice(0, 10)),
    expenseDate: p.purchaseDate ?? new Date(),
    notes: [
      `采购 ${p.purchaseCode} · ${p.title}`,
      p.merchant,
      p.boughtByName ? `${p.boughtByName} 买` : null,
    ]
      .filter(Boolean)
      .join(" — "),
  };
}

export function mailInfo(p: WithInclude, amount?: number): PurchaseMailInfo {
  return {
    purchaseCode: p.purchaseCode,
    title: p.title,
    what: [
      `RM${(amount ?? Number(p.estAmount)).toFixed(2)}`,
      // The unit code the team uses (PXC-2503), the system code while it has none.
      p.property ? (unitRef({ buildingCode: p.property.building?.code, unitNo: p.property.info?.unitNo, unitName: p.property.name }) ?? p.property.propertyCode) : "公司",
      expenseCategoryLabel(p.category),
    ].join(" · "),
  };
}

async function approvers(exceptId?: string) {
  return prisma.user.findMany({
    where: {
      ...BOSS_USERS_WHERE,
      status: "ACTIVE",
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { name: true, email: true },
  });
}

/** Email every shareholder (not the one who asked) that a request waits for them. Never throws. */
export async function tellApprovers(
  p: WithInclude,
  resubmitted: boolean,
  triggeredBy: string,
) {
  try {
    const list = await approvers(p.requestedById);
    if (list.length)
      await notifyApproversPurchaseRequested(
        list,
        p.requestedByName,
        mailInfo(p),
        resubmitted,
        triggeredBy,
      );
  } catch (e) {
    console.error("[purchases] approver email failed", e);
  }
}

/** Email the person who asked (not when they did it themselves). Never throws. */
export async function tellRequester(
  p: WithInclude,
  outcome: PurchaseOutcome,
  reason: string | null,
  by: { sub: string; name: string },
) {
  if (p.requestedById === by.sub) return;
  try {
    const person = await prisma.user.findUnique({
      where: { id: p.requestedById },
      select: { name: true, email: true, status: true },
    });
    if (person?.email && person.status === "ACTIVE")
      await notifyPurchaseRequester(
        person,
        outcome,
        mailInfo(p),
        reason,
        by.name,
      );
  } catch (e) {
    console.error("[purchases] requester email failed", e);
  }
}

/** Bought for more than the budget: tell the shareholders (not the buyer). Never throws. */
export async function tellOverBudget(
  p: WithInclude,
  paid: number,
  by: { sub: string; name: string },
) {
  try {
    const list = await approvers(by.sub);
    if (list.length)
      await notifyApproversPurchaseOverBudget(
        list,
        by.name,
        mailInfo(p, paid),
        Number(p.estAmount),
        paid,
        by.name,
      );
  } catch (e) {
    console.error("[purchases] over-budget email failed", e);
  }
}
