import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { RULES } from "@/lib/config";

/** Contracts Admin should be looking at for renewal right now: ACTIVE, with an expiredDate
 * that's already passed or falls inside the notice window — same threshold the "⏰ 快到期"
 * badge on the contracts list and the tenant's own lease-expiry notice use. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以看" }, { status: 403 });
  }

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  // 快到期 = 60 天内, the same window as everywhere else (RULES.EXPIRING_SOON_DAYS).
  const cutoff = new Date(startOfToday.getTime() + RULES.EXPIRING_SOON_DAYS * 24 * 3600 * 1000);
  // Once a contract's been expired this long, the tenant's assumed to have already moved out —
  // keeping it on the renewal list forever would just clutter it with units Admin has nothing
  // left to action.
  const hideOverdueCutoff = new Date(startOfToday.getTime() - RULES.RENEWAL_LIST_HIDE_AFTER_DAYS * 24 * 3600 * 1000);

  const contracts = await prisma.contract.findMany({
    where: {
      status: "ACTIVE",
      OR: [{ expiredDate: { lte: cutoff } }, { renewalRequestedAt: { not: null } }],
      AND: [{ OR: [{ expiredDate: null }, { expiredDate: { gte: hideOverdueCutoff } }] }],
    },
    orderBy: { expiredDate: "asc" },
    include: { room: { select: { roomCode: true } } },
  });

  // A renewal contract already exists for these — the old one stays ACTIVE (and would
  // otherwise keep showing up here) until the new one is actually signed, but Admin has
  // nothing left to action until then, so it'd just be clutter to still list it.
  const alreadyRenewed = await prisma.contract.findMany({
    where: { renewedFromContractId: { in: contracts.map((c) => c.contractCode) } },
    select: { renewedFromContractId: true },
  });
  const alreadyRenewedSet = new Set(alreadyRenewed.map((c) => c.renewedFromContractId));

  const list = contracts
    .filter((c) => !alreadyRenewedSet.has(c.contractCode))
    .map((c) => ({
      contractCode: c.contractCode,
      tenantName: c.tenantName,
      roomCode: c.room.roomCode,
      agentName: c.agentName,
      contactNumber: c.contactNumber,
      expiredDate: c.expiredDate,
      daysToExpiry: c.expiredDate
        ? Math.ceil((c.expiredDate.getTime() - startOfToday.getTime()) / (24 * 3600 * 1000))
        : null,
      renewalRequestedAt: c.renewalRequestedAt,
      renewalRequestedMonths: c.renewalRequestedMonths,
      // Prefills for the "续约开新合同" form — Admin usually keeps these the same, just adjusts
      // the ones that changed (e.g. a rent increase).
      roomRental: Number(c.roomRental),
      carparkRental: Number(c.carparkRental),
      securityDeposit: Number(c.securityDeposit),
      utilitiesDeposit: Number(c.utilitiesDeposit),
      accessCardDeposit: Number(c.accessCardDeposit),
    }));

  return NextResponse.json({ success: true, contracts: list });
}
