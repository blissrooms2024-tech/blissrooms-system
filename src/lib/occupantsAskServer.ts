import { prisma } from "@/lib/prisma";
import { askTenantOccupants, OCCUPANTS_ASK_LOG } from "@/lib/mail";
import { roomRefsFor } from "@/lib/roomRefServer";
import { occupantsNeeded, OCCUPANTS_ASK_STATUSES } from "@/lib/occupants";

/** Email every tenant whose room contract still has 几个人住 unconfirmed — once per contract
 * (docs/RULES.md 第 22 条). Runs with the morning reminders; a failed send is tried again the
 * next day. */
export async function emailOccupantsAsks(triggeredBy: string) {
  const contracts = await prisma.contract.findMany({
    where: { occupantsConfirmedAt: null, status: { in: [...OCCUPANTS_ASK_STATUSES] }, room: { isCarpark: false } },
    select: {
      contractCode: true,
      status: true,
      occupantsConfirmedAt: true,
      email: true,
      tenantName: true,
      room: { select: { roomCode: true, isCarpark: true } },
      tenant: { select: { id: true, name: true, email: true, status: true } },
    },
  });
  const due = contracts.filter((c) => occupantsNeeded({ ...c, isCarpark: c.room.isCarpark }) && c.tenant && c.tenant.status === "ACTIVE");
  if (!due.length) return { sent: 0, skipped: 0 };

  // Contracts already asked (a send that went out) — never again.
  const logs = await prisma.log.findMany({
    where: { type: OCCUPANTS_ASK_LOG, status: { startsWith: "sent" } },
    select: { relatedId: true },
  });
  const asked = new Set(logs.flatMap((l) => (l.relatedId ?? "").split(",")));
  const todo = due.filter((c) => !asked.has(c.contractCode));
  const refs = await roomRefsFor(todo.map((c) => c.room.roomCode));

  const byTenant = new Map<string, typeof todo>();
  for (const c of todo) byTenant.set(c.tenant!.id, [...(byTenant.get(c.tenant!.id) ?? []), c]);
  let sent = 0;
  let skipped = 0;
  for (const list of byTenant.values()) {
    const t = list[0].tenant!;
    const email = t.email || list[0].email;
    if (!email) {
      skipped++;
      continue;
    }
    const status = await askTenantOccupants(
      { name: t.name || list[0].tenantName, email },
      list.map((c) => ({ contractCode: c.contractCode, roomRef: refs.get(c.room.roomCode) ?? c.room.roomCode })),
      triggeredBy
    );
    if (status.startsWith("sent")) sent++;
    else skipped++;
  }
  return { sent, skipped };
}
