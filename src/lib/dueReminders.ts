/**
 * 到期提醒 — docs/RULES.md 第 8 条. Emails a tenant their unpaid bills: automatically 3 days before
 * the due date and twice on it (api/cron/due-reminders), or when Admin presses 「一键提醒」 in
 * 未清账单 (api/payments/remind). One email per tenant, listing every picked bill of theirs.
 * Bills whose money was already recorded another way, ended contracts and switched-off tenants
 * are skipped — the same as the overdue job.
 */
import { prisma } from "@/lib/prisma";
import { stillOwedOnBills } from "@/lib/contractMoney";
import { notifyTenantPaymentReminder } from "@/lib/mail";
import { myDay } from "@/lib/tenure";
import { overdueJobApplies } from "@/lib/lateFees";

type ReminderKind = "SOON" | "TODAY" | "FINAL" | "MANUAL";
const LOG_TYPE: Record<ReminderKind, string> = { SOON: "DueSoon", TODAY: "DueToday", FINAL: "DueFinal", MANUAL: "PaymentReminder" };

export async function sendPaymentReminders(paymentIds: string[], kind: ReminderKind, triggeredBy: string) {
  const bills = await prisma.payment.findMany({
    where: { id: { in: paymentIds }, status: { in: ["PENDING", "REJECTED"] }, type: { notIn: ["CREDIT"] } },
    include: { contract: { select: { status: true, contractCode: true } } },
    orderBy: [{ dueDate: "asc" }, { paymentCode: "asc" }],
  });
  // What's really still owed on each (part may be covered by money paid too much elsewhere):
  // nothing → no reminder; the email asks only for what's left.
  const owed = await stillOwedOnBills(bills);
  const alreadyPaid = new Set([...owed].filter(([, rm]) => rm === 0).map(([id]) => id));
  const tenantIds = [...new Set(bills.map((b) => b.tenantId).filter((id): id is string => !!id))];
  const tenants = new Map(
    (await prisma.user.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, email: true, status: true } })).map((u) => [u.id, u])
  );

  const byTenant = new Map<string, typeof bills>();
  let skipped = 0;
  for (const b of bills) {
    const tenant = b.tenantId ? tenants.get(b.tenantId) : undefined;
    if (alreadyPaid.has(b.id) || !tenant?.email || !overdueJobApplies(b.contract, tenant)) {
      skipped++;
      continue;
    }
    byTenant.set(tenant.id, [...(byTenant.get(tenant.id) ?? []), b]);
  }

  let sent = 0;
  const sentTo: string[] = [];
  for (const [tenantId, list] of byTenant) {
    const tenant = tenants.get(tenantId)!;
    // The automatic ones go once per tenant per due date and kind, however often the job runs.
    const relatedId = kind === "MANUAL" ? list.map((b) => b.paymentCode).join(",") : `${tenantId}:${myDay(list[0].dueDate)}`;
    if (kind !== "MANUAL") {
      const done = await prisma.log.findFirst({ where: { type: LOG_TYPE[kind], relatedId }, select: { id: true } });
      if (done) continue;
    }
    const r = await notifyTenantPaymentReminder(
      tenant,
      list.map((b) => ({
        paymentCode: b.paymentCode,
        contractCode: b.contract.contractCode,
        roomCode: b.roomCode,
        type: b.type,
        amountDue: owed.get(b.id) ?? Number(b.amountDue),
        amountPaid: Number(b.amountPaid),
        dueDate: b.dueDate ? b.dueDate.toISOString() : null,
        periodMonth: b.periodMonth,
        label: b.customLabel,
      })),
      kind,
      relatedId,
      triggeredBy
    );
    if (r) {
      sent++;
      sentTo.push(tenant.name);
    }
  }
  return { sent, skipped, sentTo };
}
