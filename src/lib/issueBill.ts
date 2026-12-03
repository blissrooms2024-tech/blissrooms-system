import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { notifyTenantBillCreated } from "@/lib/mail";
import { tryApplyCreditToNewBill } from "@/lib/creditBalance";
import type { PaymentType } from "@/generated/prisma/enums";

/** Opens one bill (a PENDING Payment) on a contract for the tenant to pay, uses any 预收余额
 * (CREDIT) on it, and emails the tenant otherwise. Shared by 开账单 on the contract page and
 * 维修工单「开账单给 tenant」, so both bill the same way. Checks (who may, how much) stay with the
 * caller. */
export async function issueBill(
  c: { id: string; contractCode: string; tenantId: string | null; tenantName: string; room: { roomCode: string }; tenant: { email: string; name: string } | null },
  d: { type: PaymentType; amountDue: number; dueDate: string; periodMonth?: string; notes?: string; customLabel?: string | null },
  byName: string
): Promise<{ paymentCode: string; settledByCredit: boolean }> {
  const paymentCode = await newId("PY");
  const payment = await prisma.payment.create({
    data: {
      paymentCode,
      contractId: c.id,
      roomCode: c.room.roomCode,
      tenantId: c.tenantId,
      tenantName: c.tenantName,
      periodMonth: d.periodMonth ?? "",
      type: d.type,
      amountDue: d.amountDue,
      amountPaid: 0,
      dueDate: new Date(d.dueDate),
      status: "PENDING",
      recordedBy: byName,
      notes: d.notes ?? "",
      customLabel: d.type === "OTHER" ? (d.customLabel ?? null) : null,
    },
  });

  const settledByCredit = await tryApplyCreditToNewBill(c.id, payment.id, d.amountDue);
  if (!settledByCredit && c.tenant) {
    await notifyTenantBillCreated(
      c.tenant,
      {
        paymentCode,
        contractCode: c.contractCode,
        roomCode: c.room.roomCode,
        type: d.type,
        amountDue: d.amountDue,
        amountPaid: 0,
        dueDate: d.dueDate,
        periodMonth: d.periodMonth ?? "",
        ...(d.type === "OTHER" && d.customLabel ? { label: d.customLabel } : {}),
      },
      byName
    );
  }
  return { paymentCode, settledByCredit };
}
