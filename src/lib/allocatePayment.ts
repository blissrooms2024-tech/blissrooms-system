import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import type { Payment } from "@/generated/prisma/client";
import { computeBillBreakdown, planBillTidy, isBill, cents, rm } from "@/lib/billBreakdown";
import { paymentTypeLabel } from "@/lib/config";

export interface AllocationResult {
  created: { item: string; amount: number; full: boolean }[];
  remaining: number;
  /** Bills found already paid by earlier 收款 and tidied up before this one was recorded. */
  tidied: number;
  /** Items this money went to that also have a tenant's slip waiting for review. */
  reviewing: { item: string; amount: number }[];
}

interface AllocatableContract {
  id: string;
  tenantId: string | null;
  tenantName: string;
  securityDeposit: unknown;
  utilitiesDeposit: unknown;
  adminFee: unknown;
  accessCardDeposit: unknown;
  carparkRental: unknown;
  roomRental: unknown;
  /** Pro-rata on the agreement — owed on top of the advance (lib/billBreakdown). */
  prorataAmount: unknown;
  /** 取消 + 没收 Booking — nothing more is owed (lib/billBreakdown). */
  bookingForfeitedAt: Date | string | null;
  room: { roomCode: string; isCarpark: boolean };
}

const withNote = (notes: string | null, add: string) => (notes ? `${notes} · ${add}` : add);

/**
 * A bill still shown as unpaid although its money was already recorded another way (收款 that
 * couldn't settle it in full, the booking receipt …) — its payment rows become parts of the bill
 * and the bill shrinks to what's really left, or goes away. 总款 / 已收 / 还欠 don't change
 * (planBillTidy proves that first); the tenant just stops being asked for money twice, and the
 * bill stops collecting late fees. Returns how many bills were tidied.
 */
export async function tidyContractBills(c: AllocatableContract): Promise<number> {
  const payments = await prisma.payment.findMany({ where: { contractId: c.id } });
  const steps = planBillTidy(c, payments, c.room.isCarpark);
  if (!steps.length) return 0;
  const newCodes = await Promise.all(steps.filter((s) => s.kind === "split").map(() => newId("PY")));
  let codeAt = 0;
  let tidied = 0;
  await prisma.$transaction(async (tx) => {
    for (const s of steps) {
      if (s.kind === "attach") {
        await tx.payment.update({
          where: { id: s.row.id },
          data: {
            dueDate: s.bill.dueDate,
            periodMonth: s.bill.periodMonth ?? s.row.periodMonth,
            notes: withNote(s.row.notes, `付账单 ${s.bill.paymentCode}`),
          },
        });
      } else if (s.kind === "split") {
        const leftPaid = rm(cents(s.row.amountPaid) - cents(s.amount));
        await tx.payment.update({
          where: { id: s.row.id },
          data: { amountPaid: leftPaid, amountDue: rm(Math.max(cents(s.row.amountDue) - cents(s.amount), cents(leftPaid))) },
        });
        await tx.payment.create({
          data: {
            paymentCode: newCodes[codeAt++],
            contractId: s.row.contractId,
            roomCode: s.row.roomCode,
            tenantId: s.row.tenantId,
            tenantName: s.row.tenantName,
            type: s.row.type,
            periodMonth: s.bill.periodMonth ?? s.row.periodMonth,
            amountDue: s.amount,
            amountPaid: s.amount,
            dueDate: s.bill.dueDate,
            paidDate: s.row.paidDate,
            status: "Paid",
            method: s.row.method,
            receiptLink: s.row.receiptLink,
            recordedBy: s.row.recordedBy,
            reviewedBy: s.row.reviewedBy,
            reviewedAt: s.row.reviewedAt,
            notes: `付账单 ${s.bill.paymentCode}（从 ${s.row.paymentCode} 分出来）`,
          },
        });
      } else if (s.kind === "shrinkBill") {
        await tx.payment.update({ where: { id: s.bill.id }, data: { amountDue: s.amountDue } });
        tidied++;
      } else {
        await tx.payment.delete({ where: { id: s.bill.id } });
        tidied++;
      }
    }
  });
  return tidied;
}

/** Shared by every "hand over one lump sum, settle whatever's owed" flow — cash/bank transfer
 * (collect-lump-sum), the booking receipt when a contract is opened, and a company voucher.
 * One source of truth for this math so they can never drift apart from each other or from the
 * Payments breakdown they're all measured against (docs/RULES.md 第 5 条):
 *  - owed items in the breakdown's order (deposit, utilities, admin fee, access card, carpark,
 *    rental), each up to what it still owes;
 *  - within an item, open bills oldest first — one the money can't fully settle is settled in
 *    part (the paid part becomes its own Paid row on the same due date and month, the bill keeps
 *    what's left), so a bill never stays "unpaid" for money already received;
 *  - whatever an item still owes beyond its bills is a payment row of its own;
 *  - anything beyond what's owed becomes the contract's CREDIT balance. */
export async function allocateLumpSum(opts: {
  contract: AllocatableContract;
  amount: number;
  paidDateValue: Date;
  method: string | null;
  receiptUrl: string | null;
  recordedByName: string;
  reviewerName: string;
  adHocNotesSingle: string | null;
  adHocNotesMultiple: string;
  creditNotes: string;
}): Promise<AllocationResult> {
  const { contract: c, amount, paidDateValue, method, receiptUrl, recordedByName, reviewerName, creditNotes } = opts;

  const tidied = await tidyContractBills(c);
  const allPayments = await prisma.payment.findMany({ where: { contractId: c.id } });
  const { breakdown } = computeBillBreakdown(c, allPayments, c.room.isCarpark);
  const eligible = breakdown.filter((row) => row.outstanding > 0);

  let remainingC = cents(amount);
  const created: AllocationResult["created"] = [];
  const reviewing: AllocationResult["reviewing"] = [];
  const paidFields = () => ({
    paidDate: paidDateValue,
    reviewedBy: reviewerName,
    reviewedAt: new Date(),
    reviewNote: null,
  });

  for (const row of eligible) {
    if (remainingC <= 0) break;
    const allocC = Math.min(cents(row.outstanding), remainingC);
    remainingC -= allocC;
    let leftC = allocC;

    const openBills = allPayments
      .filter((p) => p.type === row.item && isBill(p) && (p.status === "PENDING" || p.status === "REJECTED"))
      .sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0));

    for (const bill of openBills) {
      if (leftC <= 0) break;
      const billC = cents(bill.amountDue);
      if (billC <= 0) continue;
      if (leftC >= billC) {
        await prisma.payment.update({
          where: { id: bill.id },
          data: {
            status: "Paid",
            amountPaid: bill.amountDue,
            method: method || bill.method,
            receiptLink: receiptUrl ?? bill.receiptLink,
            ...paidFields(),
          },
        });
        leftC -= billC;
      } else {
        await settlePartOfBill(bill, rm(leftC), { method, receiptUrl, recordedByName, ...paidFields() });
        leftC = 0;
      }
    }

    if (leftC > 0) {
      await prisma.payment.create({
        data: {
          paymentCode: await newId("PY"),
          contractId: c.id,
          roomCode: c.room.roomCode,
          tenantId: c.tenantId,
          tenantName: c.tenantName,
          type: row.item,
          amountDue: rm(leftC),
          amountPaid: rm(leftC),
          paidDate: paidDateValue,
          method: method || null,
          status: "Paid",
          receiptLink: receiptUrl,
          notes: eligible.length > 1 ? opts.adHocNotesMultiple : opts.adHocNotesSingle,
          recordedBy: recordedByName,
        },
      });
    }
    created.push({ item: row.item, amount: rm(allocC), full: allocC >= cents(row.outstanding) });
    if (row.reviewing > 0) reviewing.push({ item: row.item, amount: row.reviewing });
  }

  // Anything left over after every owing item is fully covered is money paid ahead — banked on
  // the contract as credit instead of being wasted, consumed in full the next time a new bill
  // is opened for an amount the credit can cover.
  if (remainingC > 0) {
    await prisma.payment.create({
      data: {
        paymentCode: await newId("PY"),
        contractId: c.id,
        roomCode: c.room.roomCode,
        tenantId: c.tenantId,
        tenantName: c.tenantName,
        type: "CREDIT",
        amountDue: rm(remainingC),
        amountPaid: rm(remainingC),
        paidDate: paidDateValue,
        method: method || null,
        status: "Paid",
        receiptLink: receiptUrl,
        notes: creditNotes,
        recordedBy: recordedByName,
      },
    });
  }

  return { created, remaining: rm(remainingC), tidied, reviewing };
}

/** Part of an open bill paid: that part becomes its own Paid row (same item, due date and
 * month — still the same bill's money), and the bill keeps only what's left to pay. */
async function settlePartOfBill(
  bill: Payment,
  amount: number,
  o: { method: string | null; receiptUrl: string | null; recordedByName: string; paidDate: Date; reviewedBy: string; reviewedAt: Date; reviewNote: null }
) {
  const paymentCode = await newId("PY");
  await prisma.$transaction([
    prisma.payment.create({
      data: {
        paymentCode,
        contractId: bill.contractId,
        roomCode: bill.roomCode,
        tenantId: bill.tenantId,
        tenantName: bill.tenantName,
        type: bill.type,
        customLabel: bill.customLabel,
        periodMonth: bill.periodMonth,
        amountDue: amount,
        amountPaid: amount,
        dueDate: bill.dueDate,
        paidDate: o.paidDate,
        status: "Paid",
        method: o.method || bill.method,
        receiptLink: o.receiptUrl,
        recordedBy: o.recordedByName,
        reviewedBy: o.reviewedBy,
        reviewedAt: o.reviewedAt,
        notes: `部分付款 · 账单 ${bill.paymentCode}`,
      },
    }),
    prisma.payment.update({
      where: { id: bill.id },
      data: { amountDue: rm(cents(bill.amountDue) - cents(amount)), notes: withNote(bill.notes, `已付 RM${amount.toFixed(2)}（${paymentCode}），剩下这些`) },
    }),
  ]);
}

export function allocationMessage(result: AllocationResult): string {
  const partial = result.created.find((x) => !x.full);
  const creditMsg = result.remaining > 0 ? ` | 多收 RM${result.remaining.toFixed(2)} 已记为预收余额` : "";
  const tidyMsg = result.tidied > 0 ? ` | 另外有 ${result.tidied} 张账单其实已经付过了，已经整理好` : "";
  const reviewMsg = result.reviewing.length
    ? ` | ⚠️ 租客也上传了 ${result.reviewing.map((r) => `${paymentTypeLabel(r.item)} RM${r.amount.toFixed(2)}`).join("、")} 的交易单在等审核，可能是同一笔钱`
    : "";
  if (result.created.length === 0) return `✅ 已记为预收余额: RM${result.remaining.toFixed(2)}${tidyMsg}`;
  if (partial) return `✅ 已记 ${result.created.length} 个项目的收款，其中${paymentTypeLabel(partial.item)}只收了部分${creditMsg}${tidyMsg}${reviewMsg}`;
  return `✅ 已记 ${result.created.length} 个项目的收款${creditMsg}${tidyMsg}${reviewMsg}`;
}
