import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { notifyTenantBillReviewed, notifyTenantPaymentExtended } from "@/lib/mail";
import { fmtDate } from "@/lib/format";
import { myDay } from "@/lib/tenure";
import { withActivity } from "@/lib/activity";
import { stillOwedOnBills } from "@/lib/contractMoney";

const fixDateSchema = z.object({
  action: z.literal("fix-paid-date").optional(),
  paidDate: z.string().trim().min(1, "请填日期"),
  method: z.string().trim().optional(),
});
const editPeriodSchema = z.object({
  action: z.literal("edit-period"),
  periodMonth: z.string().trim().optional(),
  dueDate: z.string().trim().optional(),
});
const markPaidSchema = z.object({
  action: z.literal("mark-paid"),
  paidDate: z.string().trim().optional(),
  method: z.string().trim().optional(),
});
const editAmountSchema = z.object({
  action: z.literal("edit-amount"),
  amountDue: z.coerce.number().min(0, "请填金额"),
});
const remarkSchema = z.object({
  action: z.literal("remark"),
  remark: z.string().trim().max(500, "备注最多 500 个字"),
});
/** The two fees that get mixed up — the move-in Admin Fee and the 续约行政费 — can be swapped. */
const RETYPEABLE = ["ADMIN_FEE", "RENEWAL_FEE"] as const;
const retypeSchema = z.object({
  action: z.literal("retype"),
  type: z.enum(RETYPEABLE),
});
const extendSchema = z.object({
  action: z.literal("extend"),
  /** "YYYY-MM-DD" — the new date; empty = cancel the extension (back to the original date). */
  dueDate: z.string().trim(),
  reason: z.string().trim().max(500, "原因最多 500 个字").optional(),
  /** Fines already charged on this contract that Admin waives at the same time. */
  waiveFineIds: z.array(z.string()).max(100).optional(),
});
const patchSchema = z.union([remarkSchema, retypeSchema, extendSchema, editPeriodSchema, markPaidSchema, editAmountSchema, fixDateSchema]);

/** Admin-side corrections to a bill after it's been created:
 * - fix-paid-date (default, no `action` needed — the original/only use case before
 *   edit-period existed): corrects a payment's recorded date/method after the fact, mainly
 *   for the placeholder dates the legacy-import/bulk-settle tools stamp on backfilled
 *   "already paid before this system existed" records. Only touches Paid payments.
 * - edit-period: relabels which month a bill belongs to — e.g. the monthly-rent job always
 *   opens the NEXT calendar month, so a tenant who was unverified and missed an earlier
 *   month's cron run gets a bill dated for the wrong month once they're verified; Admin
 *   corrects the periodMonth/dueDate here instead of deleting and losing an already-uploaded
 *   slip. Works on any status, including already-Paid rows in Payment History — those often
 *   have no periodMonth at all (a lump-sum collection or legacy import never asked for one),
 *   which makes several months of the same recurring charge indistinguishable from each other
 *   in that list; dueDate is left untouched when not given, since it stops mattering once a
 *   bill is settled.
 * - mark-paid: Admin confirms a bill as paid directly (e.g. tenant paid cash/offline), with
 *   a chosen paid date/method, skipping the usual tenant-uploads-slip-then-Admin-approves
 *   flow entirely. Works on any not-yet-Paid bill (PENDING/PENDING_REVIEW/REJECTED).
 * - edit-amount: corrects a mis-entered amount directly on the bill/record itself. Needed
 *   because every "应收" total is `max(contract's own reference field, sum of this type's
 *   billed amountDue)` — once a wrong amount has actually been billed, raising/lowering the
 *   contract-level field alone can't bring the total back down, since the old Payment row's
 *   amountDue still counts. Works on any status; a Paid record's amountPaid is kept in sync
 *   with the corrected amountDue (a Paid row always represents a fully-settled amount, not a
 *   partial one).
 * - retype: moves a record between Admin Fee and 续约行政费 (docs/RULES.md 第 5 条) — e.g. a
 *   renewal fee that was recorded as Admin Fee. Same money, same status; only the item changes.
 * - extend: 延期付款 (docs/RULES.md 第 8 条) — the tenant had 突发情况 and Admin agreed a later date.
 *   dueDate becomes the new date, so fines, reminders and warning letters count from it; the
 *   original is kept in extendedFrom. Reason required; the tenant gets an email confirming it.
 *   Fines already charged can be waived in the same step (Admin ticks them). Empty date = cancel.
 * - remark: 内部备注 — Admin / Boss jot a follow-up note on the bill ("租客说 7 号才付") so it
 *   isn't forgotten. Company-internal only (never shown to the tenant or Agent); an empty remark
 *   clears it. Changes nothing about the money, reminders or late fees. */
async function handlePATCH(
  req: NextRequest,
  { params }: { params: Promise<{ paymentId: string }> }
) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ADMIN" && user.role !== "BOSS")) {
    return NextResponse.json({ success: false, message: "只有 Admin 可以修改账单" }, { status: 403 });
  }
  const { paymentId } = await params;
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) return NextResponse.json({ success: false, message: "找不到这笔记录" }, { status: 404 });

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料不对" }, { status: 400 });
  }

  if (parsed.data.action === "remark") {
    const remark = parsed.data.remark || null;
    await prisma.payment.update({
      where: { id: paymentId },
      data: { adminRemark: remark, adminRemarkBy: remark ? user.name : null, adminRemarkAt: remark ? new Date() : null },
    });
    return NextResponse.json({ success: true, message: remark ? "✅ 备注已保存" : "✅ 备注已清除" });
  }
  // Everything else on a bill stays Admin-only (Boss can write remarks and 延期 here).
  if (user.role !== "ADMIN" && parsed.data.action !== "extend") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以修改账单" }, { status: 403 });
  }

  if (parsed.data.action === "extend") {
    const d = parsed.data;
    if (!payment.dueDate || payment.type === "CREDIT") {
      return NextResponse.json({ success: false, message: "这笔不是账单，不能延期" }, { status: 400 });
    }
    if (payment.status === "Paid") {
      return NextResponse.json({ success: false, message: "这张账单已经付了" }, { status: 400 });
    }
    // Cancel: back to the original date.
    if (!d.dueDate) {
      if (!payment.extendedFrom) return NextResponse.json({ success: false, message: "这张账单没有延期" }, { status: 400 });
      await prisma.payment.update({
        where: { id: paymentId },
        data: { dueDate: payment.extendedFrom, extendedFrom: null, extendReason: null, extendedBy: null, extendedAt: null },
      });
      return NextResponse.json({ success: true, message: `✅ 已取消延期，到期日改回 ${fmtDate(myDay(payment.extendedFrom))}` });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.dueDate) || isNaN(Date.parse(d.dueDate))) {
      return NextResponse.json({ success: false, message: "日期格式不对" }, { status: 400 });
    }
    if (!d.reason) return NextResponse.json({ success: false, message: "请写延期的原因" }, { status: 400 });
    const original = payment.extendedFrom ?? payment.dueDate;
    const originalDay = myDay(original)!;
    if (d.dueDate <= originalDay) {
      return NextResponse.json({ success: false, message: `新日期要在原本的到期日（${fmtDate(originalDay)}）之后` }, { status: 400 });
    }

    // Fines Admin waives with it: only this contract's own, not yet paid.
    const fines = d.waiveFineIds?.length
      ? await prisma.payment.findMany({ where: { id: { in: d.waiveFineIds }, contractId: payment.contractId, type: "LATE_FEE", status: { not: "Paid" } } })
      : [];
    if (fines.length !== (d.waiveFineIds?.length ?? 0)) {
      return NextResponse.json({ success: false, message: "有罚款已经付了或不是这份合同的，请重新选" }, { status: 400 });
    }

    // Stored like every other bill's due date: midnight UTC of that day.
    await prisma.payment.update({
      where: { id: paymentId },
      data: { dueDate: new Date(`${d.dueDate}T00:00:00Z`), extendedFrom: original, extendReason: d.reason, extendedBy: user.name, extendedAt: new Date() },
    });
    for (const f of fines) await prisma.payment.delete({ where: { id: f.id } });

    let emailed = false;
    if (payment.tenantId) {
      const [tenant, contract] = await Promise.all([
        prisma.user.findUnique({ where: { id: payment.tenantId }, select: { name: true, email: true } }),
        prisma.contract.findUnique({ where: { id: payment.contractId }, select: { contractCode: true } }),
      ]);
      if (tenant?.email && contract) {
        const owed = (await stillOwedOnBills([payment])).get(payment.id) ?? Number(payment.amountDue);
        await notifyTenantPaymentExtended(
          tenant,
          { paymentCode: payment.paymentCode, contractCode: contract.contractCode, roomCode: payment.roomCode, type: payment.type, amountDue: owed, amountPaid: Number(payment.amountPaid), periodMonth: payment.periodMonth, label: payment.customLabel },
          fmtDate(originalDay),
          fmtDate(d.dueDate),
          user.name
        );
        emailed = true;
      }
    }
    return NextResponse.json({
      success: true,
      message: `✅ 已延到 ${fmtDate(d.dueDate)}${fines.length ? `，撤销了 ${fines.length} 张罚款` : ""}${emailed ? "，已 email 租客" : ""}`,
    });
  }

  if (parsed.data.action === "retype") {
    if (!(RETYPEABLE as readonly string[]).includes(payment.type)) {
      return NextResponse.json({ success: false, message: "只有 Admin Fee 和续约行政费可以互换" }, { status: 400 });
    }
    if (payment.type === parsed.data.type) {
      return NextResponse.json({ success: true, message: "没有改变" });
    }
    await prisma.payment.update({ where: { id: paymentId }, data: { type: parsed.data.type } });
    return NextResponse.json({
      success: true,
      message: parsed.data.type === "RENEWAL_FEE" ? "✅ 已改成续约行政费" : "✅ 已改成 Admin Fee",
    });
  }

  if (parsed.data.action === "edit-period") {
    let dueDate: Date | undefined;
    if (parsed.data.dueDate) {
      dueDate = new Date(parsed.data.dueDate);
      if (isNaN(dueDate.getTime())) {
        return NextResponse.json({ success: false, message: "日期格式不对" }, { status: 400 });
      }
    }
    await prisma.payment.update({
      where: { id: paymentId },
      data: { periodMonth: parsed.data.periodMonth || null, ...(dueDate ? { dueDate } : {}) },
    });
    return NextResponse.json({ success: true, message: "✅ 月份已更新" });
  }

  if (parsed.data.action === "mark-paid") {
    if (payment.status === "Paid") {
      return NextResponse.json({ success: false, message: "这笔账单已经是已付状态" }, { status: 400 });
    }
    const paidDate = parsed.data.paidDate ? new Date(parsed.data.paidDate) : new Date();
    if (isNaN(paidDate.getTime())) {
      return NextResponse.json({ success: false, message: "日期格式不对" }, { status: 400 });
    }
    const contract = await prisma.contract.findUnique({ where: { id: payment.contractId } });
    // Paid = what was really still owed on it: a part already covered by the 预收余额 isn't recorded as paid a second time (docs/RULES.md 第 5 条).
    const owed = (await stillOwedOnBills([payment])).get(payment.id) ?? Number(payment.amountDue);
    await prisma.payment.update({
      where: { id: paymentId },
      data: {
        status: "Paid",
        amountPaid: owed,
        paidDate,
        method: parsed.data.method || payment.method,
        reviewedBy: user.name,
        reviewedAt: new Date(),
        reviewNote: null,
      },
    });

    if (payment.tenantId && contract) {
      const tenant = await prisma.user.findUnique({ where: { id: payment.tenantId } });
      if (tenant) {
        await notifyTenantBillReviewed(
          tenant,
          {
            paymentCode: payment.paymentCode,
            contractCode: contract.contractCode,
            roomCode: payment.roomCode,
            type: payment.type,
            amountDue: Number(payment.amountDue),
            amountPaid: owed,
          },
          true,
          null,
          user.name
        );
      }
    }

    return NextResponse.json({ success: true, message: `✅ ${payment.paymentCode} 已标记为已付` });
  }

  if (parsed.data.action === "edit-amount") {
    await prisma.payment.update({
      where: { id: paymentId },
      data: {
        amountDue: parsed.data.amountDue,
        ...(payment.status === "Paid" ? { amountPaid: parsed.data.amountDue } : {}),
      },
    });
    return NextResponse.json({ success: true, message: "✅ 金额已更新" });
  }

  if (payment.status !== "Paid") {
    return NextResponse.json({ success: false, message: "只能改已付款的记录" }, { status: 400 });
  }
  const paidDate = new Date(parsed.data.paidDate);
  if (isNaN(paidDate.getTime())) {
    return NextResponse.json({ success: false, message: "日期格式不对" }, { status: 400 });
  }

  await prisma.payment.update({
    where: { id: paymentId },
    data: { paidDate, method: parsed.data.method || payment.method },
  });

  return NextResponse.json({ success: true, message: "✅ 已更新收款日期" });
}

/** Admin removes a payment record by mistake — a late-fee penalty waived, a wrong-month
 * duplicate, a mis-entered amount in the Payment History, or any bill/record Admin decides
 * shouldn't exist, including PENDING_REVIEW ones that already have a tenant-uploaded slip, and
 * already-Paid records in the Payment History (deleting one reduces "已收" and correspondingly
 * increases "还欠" for that contract). Admin confirmed they want this for cleaning up mistakes —
 * there's no undo either way. */
async function handleDELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ paymentId: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以删除账单" }, { status: 403 });
  }
  const { paymentId } = await params;
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) return NextResponse.json({ success: false, message: "找不到这笔账单" }, { status: 404 });

  await prisma.payment.delete({ where: { id: paymentId } });

  return NextResponse.json({
    success: true,
    message:
      payment.type === "LATE_FEE"
        ? "✅ 罚款已撤销"
        : payment.status === "Paid"
          ? "✅ 收款记录已删除"
          : "✅ 账单已删除",
  });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
