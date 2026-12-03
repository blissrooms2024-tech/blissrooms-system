import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { PAYMENT_TYPE_LABELS, RENT_ARREARS } from "@/lib/config";
import { notifyTenantLateFee, sendWarningLetter, notifyAdminsRentEscalation, notifyTenantBillOverdue } from "@/lib/mail";
import { alreadyPaidBillIds } from "@/lib/contractMoney";
import { tidyContractBills } from "@/lib/allocatePayment";
import { todayMY } from "@/lib/tenure";
import { FINE_PER_DAY, LIVE_CONTRACT_STATUSES, UNPAID_BILL_STATUSES, billsToFine, daysOverdue, overdueActionFor, overdueJobApplies, remindToday } from "@/lib/lateFees";

const DAY = 24 * 3600 * 1000;

/** Vercel Cron hits this daily — the rules are docs/RULES.md 第 8 条, all in lib/lateFees:
 * - rent / carpark late: RM30 a day per contract (one LATE_FEE row a day, tied to its oldest
 *   overdue rent / carpark bill), idempotent per contract per Malaysian day;
 * - every other overdue bill (deposits, admin fee, usage, other): a reminder on day 1, then
 *   every 3 days — never a fine;
 * - rent specifically escalates: a warning letter on day 2, Admins told on day 5 to decide on
 *   termination (never done automatically);
 * - a contract that has ended, or a tenant whose login the system already switched off, gets
 *   nothing — what's left is taken off the deposit at refund.
 * Fines themselves are never fined. Days are Malaysian calendar days. */
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ success: false, message: "unauthorized" }, { status: 401 });
  }

  const today = todayMY();
  const startOfTodayMY = new Date(`${today}T00:00:00+08:00`);
  const endOfTodayMY = new Date(startOfTodayMY.getTime() + DAY);
  // Stored like every other bill's due date: midnight UTC of that day.
  const feeDay = new Date(`${today}T00:00:00Z`);

  const overdue = await prisma.payment.findMany({
    where: {
      // A bill whose slip was rejected is still unpaid — it's fined and chased like any other
      // (docs/RULES.md 第 8 条). The status lists are the same as the home page's overdue count.
      status: { in: [...UNPAID_BILL_STATUSES] },
      dueDate: { lt: startOfTodayMY },
      type: { notIn: ["LATE_FEE", "CREDIT"] },
      // Nothing on a contract Admin hasn't approved yet, or one that has ended.
      contract: { status: { in: [...LIVE_CONTRACT_STATUSES] } },
    },
    include: { contract: { select: { status: true, contractCode: true, tenantName: true } } },
  });

  // A bill whose money was already recorded another way (收款 that didn't pick this bill, the
  // booking receipt …) isn't really unpaid — no fine, reminder or warning letter for it.
  const alreadyPaid = await alreadyPaidBillIds(overdue);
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
    const lateFeeCode = await newId("PY");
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
        notes: `迟交罚款 ${today} - 账单 ${bill.paymentCode} (${PAYMENT_TYPE_LABELS[bill.type] ?? bill.type}${bill.periodMonth ? " " + bill.periodMonth : ""})`,
      },
    });
    await notifyTenantLateFee(
      tenant,
      { paymentCode: lateFeeCode, contractCode: bill.contract.contractCode, roomCode: bill.roomCode, type: "LATE_FEE", amountDue: FINE_PER_DAY, amountPaid: 0 },
      lateTypes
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

    // From day 2 on, not only on day 2: a day the job didn't run mustn't skip the letter. The
    // check below still sends it once per overdue bill.
    if (days >= RENT_ARREARS.WARNING_LETTER_DAYS) {
      const alreadyWarned = await prisma.warningLetter.findFirst({
        where: { contractId: bill.contractId, triggeredBy: "system-cron", createdAt: { gte: bill.dueDate! } },
        select: { id: true },
      });
      if (!alreadyWarned) {
        const message = `Your rent of RM${Number(bill.amountDue).toFixed(2)} (${bill.periodMonth ?? ""}) is now ${days} days overdue, and a late payment penalty of RM${FINE_PER_DAY.toFixed(2)}/day is accruing. Please upload transaction slips for the rent and penalty as soon as possible, or we will proceed further under the terms of the contract, including termination.`;
        await sendWarningLetter(tenant, bill.contract.contractCode, message, "system");
        await prisma.warningLetter.create({
          data: { letterCode: await newId("WL"), contractId: bill.contractId, message, sentBy: "System (Cron)", triggeredBy: "system-cron" },
        });
        warned++;
      }
    }

    if (days >= RENT_ARREARS.ESCALATION_DAYS) {
      const alreadyEscalated = await prisma.log.findFirst({ where: { type: "RentEscalation", relatedId: bill.paymentCode }, select: { id: true } });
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
