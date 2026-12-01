import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { notifyTenantBillCreated } from "@/lib/mail";
import { tryApplyCreditToNewBill } from "@/lib/creditBalance";
import { firstFullPeriod, monthlyRentAction } from "@/lib/rentSchedule";

/** Payment method on a month the advance (预付租金) already paid. */
export const ADVANCE_METHOD = "Booking Fee 抵扣";

/** Opens next month's RENTAL bill (and CARPARK bill, if the contract has one) for every ACTIVE
 * contract, due on the 5th of that next month. Skips a contract whose expiredDate falls before
 * that due date. Every tenant's own data is on file now, so this no longer waits on
 * User.verified — it bills every ACTIVE contract regardless of whether the tenant has clicked
 * their verify-email link. Idempotent per contract+periodMonth, so re-running it (via cron
 * retry, or an Admin's manual catch-up trigger) never doubles up a tenant's rent bill. Shared
 * by the scheduled cron and the Admin-triggered manual "generate now" action, so both paths
 * behave identically.
 *
 * Which month gets what is monthlyRentAction (docs/RULES.md 第 1、8 条): nothing before the
 * contract's first full month (that part month is the Pro-rata); the first full month of a new
 * contract (waiveFirstMonthRent) is recorded as already paid by the advance — rent and carpark —
 * instead of billed, then the flag is cleared; every other month is a normal bill. */
export async function runMonthlyRentJob(recordedBy = "System (Cron)") {
  const now = new Date();
  const nextMonthYear = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  const nextMonthIndex = (now.getMonth() + 1) % 12; // 0-indexed
  const periodMonth = `${nextMonthYear}-${String(nextMonthIndex + 1).padStart(2, "0")}`;
  const dueDate = new Date(nextMonthYear, nextMonthIndex, 5);

  const contracts = await prisma.contract.findMany({
    where: { status: "ACTIVE" },
    include: { room: true, tenant: true },
  });

  let rentalCreated = 0;
  let carparkCreated = 0;
  let skippedExpiring = 0;
  let waivedByBookingFee = 0;
  let skippedBeforeFirstMonth = 0;
  let creditApplied = 0;

  for (const c of contracts) {
    if (c.expiredDate && c.expiredDate < dueDate) {
      skippedExpiring++;
      continue;
    }

    // The advance pays the first full month — not whichever month happens to be billed first
    // (a contract starting 2/12 is ACTIVE by 23/11: December is its Pro-rata, January is the
    // advance). One whose advance landed on an earlier month before this rule still gets its
    // first full month covered.
    const first = firstFullPeriod(c.commencementDate);
    const advanceOnEarlierMonth =
      !c.waiveFirstMonthRent && first === periodMonth
        ? await prisma.payment.findFirst({
            where: { contractId: c.id, type: "RENTAL", method: ADVANCE_METHOD, periodMonth: { lt: periodMonth } },
            select: { id: true },
          })
        : null;
    const action = monthlyRentAction({
      commencementDate: c.commencementDate,
      periodMonth,
      advanceUnused: c.waiveFirstMonthRent || !!advanceOnEarlierMonth,
    });
    if (action === "skip") {
      skippedBeforeFirstMonth++;
      continue;
    }
    if (action === "bill" && c.waiveFirstMonthRent) {
      // Its first full month went by without a run — the advance was for that month.
      await prisma.contract.update({ where: { id: c.id }, data: { waiveFirstMonthRent: false } });
    }

    const existingRental = await prisma.payment.findFirst({
      where: { contractId: c.id, type: "RENTAL", periodMonth },
    });
    if (!existingRental) {
      const paymentCode = await newId("PY");
      if (action === "advance") {
        await prisma.payment.create({
          data: {
            paymentCode,
            contractId: c.id,
            roomCode: c.room.roomCode,
            tenantId: c.tenantId,
            tenantName: c.tenantName,
            periodMonth,
            type: "RENTAL",
            amountDue: c.roomRental,
            amountPaid: c.roomRental,
            dueDate,
            paidDate: new Date(),
            status: "Paid",
            method: ADVANCE_METHOD,
            recordedBy,
            notes: "第一个完整的月：入住时付的预付租金已经付了，不用再交",
          },
        });
        if (c.waiveFirstMonthRent) await prisma.contract.update({ where: { id: c.id }, data: { waiveFirstMonthRent: false } });
        waivedByBookingFee++;
      } else {
        const payment = await prisma.payment.create({
          data: {
            paymentCode,
            contractId: c.id,
            roomCode: c.room.roomCode,
            tenantId: c.tenantId,
            tenantName: c.tenantName,
            periodMonth,
            type: "RENTAL",
            amountDue: c.roomRental,
            amountPaid: 0,
            dueDate,
            status: "PENDING",
            recordedBy,
          },
        });
        rentalCreated++;
        const settledByCredit = await tryApplyCreditToNewBill(c.id, payment.id, Number(c.roomRental));
        if (settledByCredit) {
          creditApplied++;
        } else if (c.tenant) {
          await notifyTenantBillCreated(
            c.tenant,
            {
              paymentCode,
              contractCode: c.contractCode,
              roomCode: c.room.roomCode,
              type: "RENTAL",
              amountDue: Number(c.roomRental),
              amountPaid: 0,
              dueDate: dueDate.toISOString(),
              periodMonth,
            },
            "system-cron"
          );
        }
      }
    }

    if (Number(c.carparkRental) > 0) {
      const existingCarpark = await prisma.payment.findFirst({
        where: { contractId: c.id, type: "CARPARK", periodMonth },
      });
      if (!existingCarpark && action === "advance") {
        // 预付租金 = 1 个月（房租 + 车位）: the first full month's carpark is prepaid too.
        await prisma.payment.create({
          data: {
            paymentCode: await newId("PY"),
            contractId: c.id,
            roomCode: c.room.roomCode,
            tenantId: c.tenantId,
            tenantName: c.tenantName,
            periodMonth,
            type: "CARPARK",
            amountDue: c.carparkRental,
            amountPaid: c.carparkRental,
            dueDate,
            paidDate: new Date(),
            status: "Paid",
            method: ADVANCE_METHOD,
            recordedBy,
            notes: "第一个完整的月：入住时付的预付租金（车位）已经付了，不用再交",
          },
        });
      } else if (!existingCarpark) {
        const paymentCode = await newId("PY");
        const payment = await prisma.payment.create({
          data: {
            paymentCode,
            contractId: c.id,
            roomCode: c.room.roomCode,
            tenantId: c.tenantId,
            tenantName: c.tenantName,
            periodMonth,
            type: "CARPARK",
            amountDue: c.carparkRental,
            amountPaid: 0,
            dueDate,
            status: "PENDING",
            recordedBy,
          },
        });
        carparkCreated++;
        const settledByCredit = await tryApplyCreditToNewBill(c.id, payment.id, Number(c.carparkRental));
        if (settledByCredit) {
          creditApplied++;
        } else if (c.tenant) {
          await notifyTenantBillCreated(
            c.tenant,
            {
              paymentCode,
              contractCode: c.contractCode,
              roomCode: c.room.roomCode,
              type: "CARPARK",
              amountDue: Number(c.carparkRental),
              amountPaid: 0,
              dueDate: dueDate.toISOString(),
              periodMonth,
            },
            "system-cron"
          );
        }
      }
    }
  }

  return { periodMonth, rentalCreated, carparkCreated, skippedExpiring, skippedBeforeFirstMonth, waivedByBookingFee, creditApplied };
}
