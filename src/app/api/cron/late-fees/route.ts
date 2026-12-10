import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { syncAllMaintenanceExpenses } from "@/lib/maintenanceExpense";
import { newId } from "@/lib/id";
import { PAYMENT_TYPE_LABELS, RENT_ARREARS } from "@/lib/config";
import { notifyTenantLateFee, sendWarningLetter, notifyAdminsRentEscalation, notifyTenantBillOverdue } from "@/lib/mail";
import { stillOwedOnBills } from "@/lib/contractMoney";
import { AUTO_LETTER_TRIGGER, autoLetterStageFor, letterDeadline, overdueRentLetter } from "@/lib/warningLetters";
import { tidyContractBills } from "@/lib/allocatePayment";
import { myDay, todayMY } from "@/lib/tenure";
import { FINE_PER_DAY, LIVE_CONTRACT_STATUSES, billsToFine, fineBillPlan, daysOverdue, overdueActionFor, overdueJobApplies, remindToday } from "@/lib/lateFees";

const DAY = 24 * 3600 * 1000;

/** Vercel Cron hits this daily — the rules are docs/RULES.md 第 8 条, all in lib/lateFees:
 * - rent / carpark late: RM30 a day per contract, added to the contract's one open LATE_FEE bill
 *   (tied to its oldest overdue rent / carpark bill), idempotent per contract per Malaysian day;
 * - every other overdue bill (deposits, admin fee, usage, other): a reminder on day 1, then
 *   every 3 days — never a fine;
 * - rent specifically escalates: the formal warning letter on day 2, the termination notice on day 5
 *   (lib/warningLetters), and Admins told on day 5 to decide on termination (never automatic);
 * - a contract that has ended, or a tenant whose login the system already switched off, gets
 *   nothing — what's left is taken off the deposit at refund.
 * Fines themselves are never fined. Days are Malaysian calendar days. */
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ success: false, message: "unauthorized" }, { status: 401 });
  }

  const today = todayMY();
  // Finished repairs not booked as expenses yet (docs/RULES.md 第 21 条) — a daily catch-up.
  await syncAllMaintenanceExpenses().catch((e) => console.error("[late-fees] maintenance expense sync failed", e));
  const startOfTodayMY = new Date(`${today}T00:00:00+08:00`);
  const endOfTodayMY = new Date(startOfTodayMY.getTime() + DAY);
  // Stored like every other bill's due date: midnight UTC of that day.
  const feeDay = new Date(`${today}T00:00:00Z`);

  const overdue = await prisma.payment.findMany({
    where: {
      status: "PENDING",
      dueDate: { lt: startOfTodayMY },
      type: { notIn: ["LATE_FEE", "CREDIT"] },
      // Nothing on a contract Admin hasn't approved yet, or one that has ended.
      contract: { status: { in: [...LIVE_CONTRACT_STATUSES] } },
    },
    include: { contract: { select: { status: true, contractCode: true, tenantName: true } } },
  });

  // A bill whose money was already recorded another way (收款 that didn't pick this bill, the
  // booking receipt …) isn't really unpaid — no fine, reminder or warning letter for it.
  const owed = await stillOwedOnBills(overdue);
  const alreadyPaid = new Set([...owed].filter(([, rm]) => rm === 0).map(([id]) => id));
  // …and tidied away: the payment rows that paid them become part of them, so the tenant isn't
  // asked for that money again. 总款 / 已收 / 还欠 don't change (docs/RULES.md 第 5 条).
  let tidied = 0;
  for (const contractId of new Set(overdue.filter((b) => alreadyPaid.has(b.id)).map((b) => b.contractId))) {
    try {
      const c = await prisma.contract.findUnique({ where: { id: contractId }, include: { room: true } });
      if (c) tidied += await tidyContractBills(c);
    } catch (e) {
      console.error("[late-fees] tidy failed", contractId, e);
    }
  }

  const tenantIds = [...new Set(overdue.map((b) => b.tenantId).filter((id): id is string => !!id))];
  const tenants = new Map(
    (await prisma.user.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, email: true, status: true } })).map((u) => [u.id, u])
  );

  let skippedAlreadyPaid = 0;
  let skippedNoTenant = 0;
  let skippedEnded = 0;
  const live: typeof overdue = [];
  for (const bill of overdue) {
    if (alreadyPaid.has(bill.id)) {
      skippedAlreadyPaid++;
      continue;
    }
    const tenant = bill.tenantId ? tenants.get(bill.tenantId) : undefined;
    if (!tenant) {
      skippedNoTenant++;
      continue;
    }
    if (!overdueJobApplies(bill.contract, tenant)) {
      skippedEnded++;
      continue;
    }
    if ((daysOverdue(bill.dueDate, today) ?? 0) < 1) continue;
    live.push(bill);
  }

  // ── Fines: one a day per contract ──
  let charged = 0;
  for (const bill of billsToFine(live)) {
    const tenant = tenants.get(bill.tenantId!)!;
    // Any fine the job already put on this contract today — including the old one-per-bill
    // rows from before this rule, so the day this goes live isn't charged twice.
    const finedToday = await prisma.payment.findFirst({
      where: { contractId: bill.contractId, type: "LATE_FEE", relatedPaymentId: { not: null }, dueDate: { gte: startOfTodayMY, lt: endOfTodayMY } },
      select: { id: true },
    });
    if (finedToday) continue;

    const lateTypes = [...new Set(live.filter((b) => b.contractId === bill.contractId && overdueActionFor(b.type) === "FINE").map((b) => b.type))];
    // One fine bill per contract that grows RM30 a day (lib/lateFees fineBillPlan): the tenant
    // pays every day with one transfer and one slip.
    const openFines = await prisma.payment.findMany({
      where: { contractId: bill.contractId, type: "LATE_FEE", status: "PENDING", relatedPaymentId: { not: null }, receiptLink: null },
      select: { id: true, paymentCode: true, amountDue: true, notes: true },
    });
    const plan = fineBillPlan(openFines.map((f) => ({ id: f.id, paymentCode: f.paymentCode, amountDue: Number(f.amountDue) })), FINE_PER_DAY);
    const billLabel = `账单 ${bill.paymentCode} (${PAYMENT_TYPE_LABELS[bill.type] ?? bill.type}${bill.periodMonth ? " " + bill.periodMonth : ""})`;
    let lateFeeCode: string;
    if (plan.keepId) {
      const keep = openFines.find((f) => f.id === plan.keepId)!;
      lateFeeCode = keep.paymentCode;
      const merged = openFines.filter((f) => plan.mergeIds.includes(f.id)).map((f) => f.paymentCode);
      if (plan.mergeIds.length) await prisma.payment.deleteMany({ where: { id: { in: plan.mergeIds } } });
      const since = /罚款 (\d{4}-\d{2}-\d{2}) 起/.exec(keep.notes ?? "")?.[1] ?? /迟交罚款 (\d{4}-\d{2}-\d{2})/.exec(keep.notes ?? "")?.[1] ?? today;
      await prisma.payment.update({
        where: { id: keep.id },
        data: {
          amountDue: plan.amountDue,
          // Today, so the job knows this contract is already fined today.
          dueDate: feeDay,
          relatedPaymentId: bill.id,
          periodMonth: bill.periodMonth,
          notes: `迟交罚款 ${since} 起，每天 RM${FINE_PER_DAY}，到 ${today} - ${billLabel}${merged.length ? ` · 合并了 ${merged.join(", ")}` : ""}`,
        },
      });
    } else {
      lateFeeCode = await newId("PY");
      await prisma.payment.create({
        data: {
          paymentCode: lateFeeCode,
          contractId: bill.contractId,
          roomCode: bill.roomCode,
          tenantId: bill.tenantId,
          tenantName: bill.tenantName,
          periodMonth: bill.periodMonth,
          type: "LATE_FEE",
          amountDue: FINE_PER_DAY,
          amountPaid: 0,
          dueDate: feeDay,
          status: "PENDING",
          relatedPaymentId: bill.id,
          recordedBy: "System (Cron)",
          notes: `迟交罚款 ${today} 起，每天 RM${FINE_PER_DAY}，到 ${today} - ${billLabel}`,
        },
      });
    }
    await notifyTenantLateFee(
      tenant,
      { paymentCode: lateFeeCode, contractCode: bill.contract.contractCode, roomCode: bill.roomCode, type: "LATE_FEE", amountDue: FINE_PER_DAY, amountPaid: 0 },
      lateTypes,
      plan.amountDue
    );
    charged++;
  }

  // ── Reminders (every other overdue bill) and the rent escalation ──
  let reminded = 0;
  let warned = 0;
  let escalated = 0;
  for (const bill of live) {
    const tenant = tenants.get(bill.tenantId!)!;
    const days = daysOverdue(bill.dueDate, today)!;

    if (overdueActionFor(bill.type) === "REMIND") {
      if (!remindToday(days)) continue;
      const sentToday = await prisma.log.findFirst({
        where: { type: { in: ["UtilityOverdue", "BillOverdue"] }, relatedId: bill.paymentCode, timestamp: { gte: startOfTodayMY } },
        select: { id: true },
      });
      if (sentToday) continue;
      await notifyTenantBillOverdue(
        tenant,
        {
          paymentCode: bill.paymentCode,
          contractCode: bill.contract.contractCode,
          roomCode: bill.roomCode,
          type: bill.type,
          amountDue: Number(bill.amountDue),
          amountPaid: Number(bill.amountPaid),
          periodMonth: bill.periodMonth,
        },
        days
      );
      reminded++;
      continue;
    }

    if (bill.type !== "RENTAL") continue;

    // Each month's rent bill can bring the letter on (its own day 2 / day 5), once per contract per
    // stage for that month; the letter lists every overdue rent month with what's really owed.
    const stage = autoLetterStageFor(days);
    const rentBills = live
      .filter((b) => b.contractId === bill.contractId && b.type === "RENTAL")
      .sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime());
    if (stage) {
      // Checked on the email log too: Admin deleting the letter's record (突发情况) mustn't make the
      // job send it again. A bill moved to a later date (延期付款) gets its letters afresh.
      const letterKey = `${bill.contract.contractCode}:${stage}:${myDay(bill.dueDate)}`;
      const alreadyWarned =
        (await prisma.warningLetter.findFirst({
          where: { contractId: bill.contractId, triggeredBy: AUTO_LETTER_TRIGGER[stage], createdAt: { gte: bill.dueDate! } },
          select: { id: true },
        })) ?? (await prisma.log.findFirst({ where: { type: "WarningLetter", relatedId: letterKey, status: { startsWith: "sent" } }, select: { id: true } }));
      if (!alreadyWarned) {
        const message = overdueRentLetter({
          stage,
          periods: rentBills.map((b) => b.periodMonth).filter((p): p is string => !!p),
          rentOwed: rentBills.reduce((s, b) => s + (owed.get(b.id) ?? Number(b.amountDue)), 0),
          deadline: letterDeadline(stage, myDay(bill.dueDate)!, today),
        });
        await sendWarningLetter(tenant, bill.contract.contractCode, message, "system", stage === "FINAL" ? "Notice of Termination of Tenancy" : "Warning Letter", letterKey);
        await prisma.warningLetter.create({
          data: {
            letterCode: await newId("WL"),
            contractId: bill.contractId,
            message,
            sentBy: stage === "FINAL" ? "System (Termination notice)" : "System (Cron)",
            triggeredBy: AUTO_LETTER_TRIGGER[stage],
          },
        });
        warned++;
      }
    }

    if (days >= RENT_ARREARS.ESCALATION_DAYS) {
      const alreadyEscalated = await prisma.log.findFirst({ where: { type: "RentEscalation", relatedId: bill.paymentCode, timestamp: { gte: bill.dueDate! } }, select: { id: true } });
      if (!alreadyEscalated) {
        await notifyAdminsRentEscalation(
          { paymentCode: bill.paymentCode, contractCode: bill.contract.contractCode, roomCode: bill.roomCode, type: bill.type, amountDue: Number(bill.amountDue), amountPaid: Number(bill.amountPaid) },
          bill.contract.contractCode,
          bill.tenantName ?? bill.contract.tenantName,
          days
        );
        escalated++;
      }
    }
  }

  return NextResponse.json({ success: true, charged, reminded, warned, escalated, skippedNoTenant, skippedAlreadyPaid, skippedEnded, tidied });
}
