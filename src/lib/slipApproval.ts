/**
 * Approving a tenant's slip (docs/RULES.md 第 5 条) — one bill, or every bill of one 一起付 slip.
 * The tenant says how much they transferred (slipAmount); Admin approves with what was really
 * received (checked against the bank). That money pays the bills oldest first, each up to what's
 * really still owed on it:
 *  - enough for a bill → it's paid;
 *  - only part → the part becomes its own Paid row and the bill stays open for the rest (the
 *    tenant uploads a slip for the balance);
 *  - nothing left for a bill → it goes back to waiting for a slip;
 *  - more than the slip's bills → the extra pays the contract's other open bills (罚款 …), oldest
 *    first — a tenant often sends one transfer for everything (Chloe 7/12/2026);
 *  - more than everything the contract owes → the rest is the 预收余额 (taken off the next bills).
 * More than everything owed, or a bill that's already settled, is asked about first (可能重复).
 */
import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { BILLED_ONLY_ITEMS, billsStillOwed, computeBillBreakdown, isBill, cents, rm } from "@/lib/billBreakdown";
import { paymentTypeLabel } from "@/lib/config";
import { fmtMoney } from "@/lib/format";
import { notifyTenantBillReviewed, notifyTenantSlipShort } from "@/lib/mail";

export type SlipApproval =
  | { success: true; message: string }
  | { success: false; message: string; needsConfirm?: boolean; status: number };

const withNote = (notes: string | null, add: string) => (notes ? `${notes} · ${add}` : add);

/** How a slip's money is shared out (sen): bills oldest first, each up to what it owes; the rest
 * is 预收余额. `gotC` per bill, in the order given. */
export function splitSlipMoney(owedC: number[], receivedC: number): { gotC: number[]; creditC: number } {
  let leftC = receivedC;
  const gotC = owedC.map((need) => {
    const got = Math.min(need, Math.max(leftC, 0));
    leftC -= got;
    return got;
  });
  return { gotC, creditC: Math.max(leftC, 0) };
}

export async function approveSlip(ids: string[], received: number | null, force: boolean, reviewer: string): Promise<SlipApproval> {
  const bills = await prisma.payment.findMany({ where: { id: { in: [...new Set(ids)] } } });
  if (bills.length !== new Set(ids).size) return { success: false, message: "找不到这笔账单", status: 404 };
  if (bills.some((b) => b.status !== "PENDING_REVIEW")) return { success: false, message: "这笔账单不是等审核的状态", status: 409 };
  if (new Set(bills.map((b) => b.contractId)).size > 1) return { success: false, message: "只能一起批准同一份合同的交易单", status: 400 };
  if (received !== null && !(received > 0)) return { success: false, message: "请填收到的金额", status: 400 };

  const c = await prisma.contract.findUnique({ where: { id: bills[0].contractId }, include: { room: { select: { isCarpark: true } } } });
  if (!c) return { success: false, message: "找不到合同", status: 404 };
  const payments = await prisma.payment.findMany({ where: { contractId: c.id } });
  const owedOnBills = billsStillOwed(c, payments, c.room.isCarpark);
  const breakdown = computeBillBreakdown(c, payments, c.room.isCarpark).breakdown;

  // What each one is really still owed (sen). A bill: worked out with the 预收余额 and money
  // recorded another way. A row with no bill (一次付清): the part of that item still owed — except
  // a charge made only by what's paid (冷气充值 …): all of it.
  const ordered = [...bills].sort((a, b) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity) || a.paymentCode.localeCompare(b.paymentCode));
  const owedC = new Map(
    ordered.map((b) => [
      b.id,
      isBill(b)
        ? (owedOnBills.get(b.paymentCode) ?? cents(b.amountPaid))
        : (BILLED_ONLY_ITEMS as readonly string[]).includes(b.type)
          ? cents(b.amountPaid)
          : Math.min(cents(b.amountPaid), cents(breakdown.find((r) => r.item === b.type)?.outstanding ?? 0)),
    ])
  );
  const totalOwedC = [...owedC.values()].reduce((s, v) => s + v, 0);
  // The contract's other bills still waiting for money (罚款 …): money beyond the bills on the
  // slip pays these first, oldest first — a tenant often sends one transfer for everything.
  const others = payments
    .filter((p) => !ids.includes(p.id) && isBill(p) && (p.status === "PENDING" || p.status === "REJECTED") && (owedOnBills.get(p.paymentCode) ?? 0) > 0)
    .sort((a, b) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity) || a.paymentCode.localeCompare(b.paymentCode));
  const othersOwedC = others.reduce((s, p) => s + owedOnBills.get(p.paymentCode)!, 0);
  // What was received: Admin's number; else what the tenant said; else (older slips) the bills' amounts.
  // (The tenant's number is for the whole slip — only when every bill on it is approved here.)
  const sameSlipLeft = payments.some(
    (p) => p.status === "PENDING_REVIEW" && !ids.includes(p.id) && ordered.some((b) => b.receiptLink && b.receiptLink === p.receiptLink)
  );
  const slip = sameSlipLeft ? null : ordered.find((b) => b.slipAmount != null)?.slipAmount;
  const receivedC = received !== null ? cents(received) : slip != null ? cents(slip) : ordered.reduce((s, b) => s + cents(b.amountPaid), 0);

  if (!force) {
    const settled = ordered.find((b) => owedC.get(b.id) === 0);
    if (settled) {
      return {
        success: false,
        needsConfirm: true,
        status: 409,
        message: `${paymentTypeLabel(settled.type, settled.customLabel)}已经付清了，这张交易单可能跟已经记过的收款重复（Agent 的收款或别的交易单）。批准的话，钱会记为预收余额。`,
      };
    }
    if (receivedC > totalOwedC + othersOwedC) {
      const allC = totalOwedC + othersOwedC;
      return {
        success: false,
        needsConfirm: true,
        status: 409,
        message: `收到 ${fmtMoney(rm(receivedC))}，比这份合同全部还欠的 ${fmtMoney(rm(allC))} 多 ${fmtMoney(rm(receivedC - allC))} — 可能已经记过了（Agent 的收款或别的交易单）。批准的话，${othersOwedC > 0 ? "先付清其他没付的账单，" : ""}多出的记为预收余额（下次账单自动抵扣）。`,
      };
    }
  }

  const now = new Date();
  const reviewed = { reviewedBy: reviewer, reviewedAt: now };
  const split = splitSlipMoney(ordered.map((b) => owedC.get(b.id)!), receivedC);
  const paid: typeof ordered = [];
  const short: { bill: (typeof ordered)[number]; gotC: number; stillC: number }[] = [];
  for (const [i, b] of ordered.entries()) {
    const needC = owedC.get(b.id)!;
    const gotC = split.gotC[i];
    if (gotC >= needC) {
      await prisma.payment.update({ where: { id: b.id }, data: { status: "Paid", amountPaid: rm(needC), reviewNote: null, ...reviewed } });
      paid.push(b);
      continue;
    }
    if (!isBill(b)) {
      // A 一次付清 row: it was only ever this payment — keep what came, or nothing.
      if (gotC > 0) await prisma.payment.update({ where: { id: b.id }, data: { status: "Paid", amountDue: rm(gotC), amountPaid: rm(gotC), reviewNote: null, ...reviewed } });
      else await prisma.payment.update({ where: { id: b.id }, data: { status: "REJECTED", reviewNote: "交易单的钱不够付这一项", ...reviewed } });
      short.push({ bill: b, gotC, stillC: needC - gotC });
      continue;
    }
    if (gotC > 0) await payPart(b, gotC, now, reviewed);
    // Back to waiting for a slip, for what's left.
    await prisma.payment.update({
      where: { id: b.id },
      data: {
        status: "PENDING",
        amountPaid: 0,
        paidDate: null,
        receiptLink: null,
        slipAmount: null,
        reviewNote: gotC > 0 ? `收到 RM${rm(gotC).toFixed(2)}，这张还欠 RM${rm(needC - gotC).toFixed(2)}` : "交易单的钱不够付这张",
        ...reviewed,
      },
    });
    short.push({ bill: b, gotC, stillC: needC - gotC });
  }
  // What's left after the slip's own bills: the contract's other open bills, oldest first.
  const extra = splitSlipMoney(others.map((p) => owedOnBills.get(p.paymentCode)!), split.creditC);
  const leftC = extra.creditC;
  const alsoPaid: { bill: (typeof others)[number]; gotC: number; stillC: number }[] = [];
  const slipRef = ordered[0];
  for (const [i, o] of others.entries()) {
    const gotC = extra.gotC[i];
    if (gotC <= 0) continue;
    const needC = owedOnBills.get(o.paymentCode)!;
    const how = `用交易单 ${ordered.map((b) => b.paymentCode).join(", ")} 多出的钱付`;
    if (gotC >= needC) {
      await prisma.payment.update({
        where: { id: o.id },
        data: {
          status: "Paid",
          amountPaid: rm(needC),
          paidDate: slipRef.paidDate ?? now,
          receiptLink: slipRef.receiptLink,
          method: slipRef.method,
          reviewNote: null,
          notes: withNote(o.notes, how),
          ...reviewed,
        },
      });
    } else {
      await payPart({ ...o, receiptLink: slipRef.receiptLink, method: slipRef.method, paidDate: slipRef.paidDate ?? now }, gotC, now, reviewed, how);
    }
    alsoPaid.push({ bill: o, gotC, stillC: needC - gotC });
  }
  if (leftC > 0) {
    await prisma.payment.create({
      data: {
        paymentCode: await newId("PY"),
        contractId: c.id,
        roomCode: ordered[0].roomCode,
        tenantId: c.tenantId,
        tenantName: c.tenantName,
        type: "CREDIT",
        amountDue: rm(leftC),
        amountPaid: rm(leftC),
        paidDate: ordered[0].paidDate ?? now,
        status: "Paid",
        receiptLink: ordered[0].receiptLink,
        notes: `交易单多付 · ${ordered.map((b) => b.paymentCode).join(", ")}`,
        recordedBy: ordered[0].recordedBy,
        ...reviewed,
      },
    });
  }

  if (c.tenantId) {
    const tenant = await prisma.user.findUnique({ where: { id: c.tenantId }, select: { name: true, email: true } });
    if (tenant?.email) {
      for (const b of paid) {
        await notifyTenantBillReviewed(
          tenant,
          { paymentCode: b.paymentCode, contractCode: c.contractCode, roomCode: b.roomCode, type: b.type, amountDue: Number(b.amountDue), amountPaid: rm(owedC.get(b.id)!), periodMonth: b.periodMonth },
          true,
          null,
          reviewer
        );
      }
      for (const a of alsoPaid.filter((a) => a.stillC === 0)) {
        await notifyTenantBillReviewed(
          tenant,
          { paymentCode: a.bill.paymentCode, contractCode: c.contractCode, roomCode: a.bill.roomCode, type: a.bill.type, amountDue: Number(a.bill.amountDue), amountPaid: rm(a.gotC), periodMonth: a.bill.periodMonth },
          true,
          null,
          reviewer
        );
      }
      for (const s of short) {
        await notifyTenantSlipShort(
          tenant,
          { paymentCode: s.bill.paymentCode, contractCode: c.contractCode, roomCode: s.bill.roomCode, type: s.bill.type, amountDue: rm(s.stillC), amountPaid: rm(s.gotC), periodMonth: s.bill.periodMonth, label: s.bill.customLabel },
          reviewer
        );
      }
    }
  }

  const parts = [`收到 ${fmtMoney(rm(receivedC))}`];
  if (paid.length) parts.push(`${paid.length} 张已付清`);
  if (short.length) parts.push(`${short.map((s) => `${paymentTypeLabel(s.bill.type, s.bill.customLabel)}还欠 ${fmtMoney(rm(s.stillC))}`).join("、")}（已通知租客）`);
  if (alsoPaid.length)
    parts.push(
      `多出的付了 ${alsoPaid.map((a) => `${paymentTypeLabel(a.bill.type, a.bill.customLabel)} ${fmtMoney(rm(a.gotC))}${a.stillC > 0 ? `（还欠 ${fmtMoney(rm(a.stillC))}）` : ""}`).join("、")}`
    );
  if (leftC > 0) parts.push(`多出 ${fmtMoney(rm(leftC))} 记为预收余额`);
  return { success: true, message: `✅ ${parts.join(" · ")}` };
}

type Bill = Awaited<ReturnType<typeof prisma.payment.findMany>>[number];

/** Part of a bill paid: that part becomes its own Paid row of the same bill, and the bill keeps
 * the rest (still open). */
async function payPart(b: Bill, gotC: number, now: Date, reviewed: { reviewedBy: string; reviewedAt: Date }, how?: string) {
  const code = await newId("PY");
  await prisma.payment.create({
    data: {
      paymentCode: code,
      contractId: b.contractId,
      roomCode: b.roomCode,
      tenantId: b.tenantId,
      tenantName: b.tenantName,
      type: b.type,
      customLabel: b.customLabel,
      periodMonth: b.periodMonth,
      amountDue: rm(gotC),
      amountPaid: rm(gotC),
      dueDate: b.dueDate,
      paidDate: b.paidDate ?? now,
      status: "Paid",
      method: b.method,
      receiptLink: b.receiptLink,
      recordedBy: b.recordedBy,
      notes: `部分付款 · 账单 ${b.paymentCode}${how ? ` · ${how}` : ""}`,
      ...reviewed,
    },
  });
  await prisma.payment.update({
    where: { id: b.id },
    data: {
      amountDue: rm(cents(b.amountDue) - gotC),
      notes: withNote(b.notes, `已付 RM${rm(gotC).toFixed(2)}（${code}），剩下这些`),
    },
  });
}
