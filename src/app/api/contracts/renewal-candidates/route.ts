import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { RULES } from "@/lib/config";
import { myDay, todayMY } from "@/lib/tenure";
import { daysBetween } from "@/lib/todoText";
import { followUpDue, renewalState, showOnRenewalList } from "@/lib/renewalFollowUp";
import { latestFollowUps, renewalOpenedFor } from "@/lib/renewalFollowUpServer";

/** Contracts Admin should be looking at for renewal right now (docs/RULES.md 第 7、12、18 条):
 * live contracts ending within 60 days or up to 10 days ago, any contract someone has followed
 * up on, and — past those 10 days — the ones still waiting for the tenant's answer or for the
 * renewal to be opened. Each with where it stands and its newest follow-up. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以看" }, { status: 403 });
  }

  const today = todayMY();
  // 快到期 = 60 天内, the same window as everywhere else (RULES.EXPIRING_SOON_DAYS).
  const cutoff = new Date(Date.parse(`${today}T00:00:00+08:00`) + (RULES.EXPIRING_SOON_DAYS + 1) * 24 * 3600 * 1000);

  const contracts = await prisma.contract.findMany({
    where: {
      status: { in: ["ACTIVE", "EXPIRING"] },
      OR: [{ expiredDate: { lt: cutoff } }, { renewalRequestedAt: { not: null } }, { renewalFollowUps: { some: {} } }],
    },
    orderBy: { expiredDate: "asc" },
    include: { room: { select: { roomCode: true } } },
  });

  // A renewal contract already exists for these — the old one stays ACTIVE until the new one is
  // signed, but there's nothing left to action here.
  const [latest, opened] = await Promise.all([latestFollowUps(contracts.map((c) => c.id)), renewalOpenedFor(contracts)]);

  const list = contracts
    .filter((c) => !opened.has(c.id))
    .map((c) => {
      const expiredDate = myDay(c.expiredDate);
      const latestFollowUp = latest.get(c.id) ?? null;
      return {
        contractCode: c.contractCode,
        tenantName: c.tenantName,
        roomCode: c.room.roomCode,
        agentName: c.agentName,
        contactNumber: c.contactNumber,
        expiredDate,
        daysToExpiry: expiredDate ? daysBetween(today, expiredDate) : null,
        renewalRequestedAt: c.renewalRequestedAt,
        renewalRequestedMonths: c.renewalRequestedMonths,
        moveOutNoticeDate: myDay(c.moveOutNoticeDate),
        state: renewalState(c, latestFollowUp),
        latestFollowUp,
        due: followUpDue(latestFollowUp, today),
        // Prefills for the "续约开新合同" form — Admin usually keeps these the same, just adjusts
        // the ones that changed (e.g. a rent increase).
        roomRental: Number(c.roomRental),
        carparkRental: Number(c.carparkRental),
        securityDeposit: Number(c.securityDeposit),
        utilitiesDeposit: Number(c.utilitiesDeposit),
        accessCardDeposit: Number(c.accessCardDeposit),
      };
    })
    .filter((c) => showOnRenewalList(c, c.state, !!c.latestFollowUp, today));

  return NextResponse.json({ success: true, today, me: user.sub, contracts: list });
}
