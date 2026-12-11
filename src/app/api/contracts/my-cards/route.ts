import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { loadContractMoney } from "@/lib/contractMoney";
import { occupantsNeeded } from "@/lib/occupants";
import { roomRefsFor } from "@/lib/roomRefServer";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  // Not restricted to role === "TENANT": an Agent can also be the tenant on their own contract,
  // the query below is already scoped to their own tenantId either way.
  if (user.role !== "TENANT" && user.role !== "AGENT") {
    return NextResponse.json({ success: false, message: "只有租客可以看" }, { status: 403 });
  }

  const contracts = await prisma.contract.findMany({
    where: { tenantId: user.sub },
    orderBy: { createdAt: "desc" },
    include: {
      room: { select: { roomCode: true, isCarpark: true, carparkLotNumber: true } },
      carparkRoom: { select: { roomCode: true, carparkLotNumber: true } },
    },
  });

  const [money, moveForms, unpaidBills, openMaintenance, warningLetters, openAmendments] = await Promise.all([
    // 已收 / 还欠 / 押金还欠 — the same numbers the tenant's 账单 page and every staff page show.
    loadContractMoney(contracts),
    prisma.moveInOutForm.findMany({
      where: { contractId: { in: contracts.map((c) => c.id) } },
      select: { contractId: true, type: true },
    }),
    prisma.payment.findMany({
      where: { contractId: { in: contracts.map((c) => c.id) }, status: { in: ["PENDING", "REJECTED"] } },
      select: { contractId: true },
    }),
    prisma.maintenanceRequest.findMany({
      where: {
        contractId: { in: contracts.map((c) => c.id) },
        status: { in: ["SUBMITTED", "ACKNOWLEDGED", "IN_PROGRESS"] },
      },
      select: { contractId: true },
    }),
    prisma.warningLetter.findMany({
      where: { contractId: { in: contracts.map((c) => c.id) } },
      select: { contractId: true },
    }),
    // 合同修改 waiting for the tenant to sign (docs/RULES.md 第 14 条).
    prisma.contractAmendment.findMany({
      where: { contractId: { in: contracts.map((c) => c.id) }, status: { in: ["SENT", "QUESTION"] } },
      select: { contractId: true },
    }),
  ]);

  const moveSet = new Set(moveForms.map((m) => `${m.contractId}_${m.type}`));
  const unpaidBillCount = new Map<string, number>();
  for (const b of unpaidBills) unpaidBillCount.set(b.contractId, (unpaidBillCount.get(b.contractId) ?? 0) + 1);
  const openMaintenanceCount = new Map<string, number>();
  for (const m of openMaintenance) if (m.contractId) openMaintenanceCount.set(m.contractId, (openMaintenanceCount.get(m.contractId) ?? 0) + 1);
  const warningLetterCount = new Map<string, number>();
  for (const w of warningLetters) warningLetterCount.set(w.contractId, (warningLetterCount.get(w.contractId) ?? 0) + 1);
  // Tenants see their rooms by Room code (PXC-2503-05), as staff do — docs/RULES.md 第 10 条.
  const roomRefs = await roomRefsFor(contracts.flatMap((c) => [c.room.roomCode, c.carparkRoom?.roomCode]));
  const shown = (code: string | null | undefined) => (code ? (roomRefs.get(code) ?? code) : null);
  const amendmentCount = new Map<string, number>();
  for (const a of openAmendments) amendmentCount.set(a.contractId, (amendmentCount.get(a.contractId) ?? 0) + 1);

  const cards = contracts.map((c) => {
    const m = money.get(c.id)!;
    const paid = m.totalPaid;
    const outstanding = m.totalOutstanding;
    const depositOutstanding = m.depositsOwed;
    const daysToExpiry = c.expiredDate
      ? Math.ceil((new Date(c.expiredDate).getTime() - Date.now()) / (24 * 3600 * 1000))
      : null;
    return {
      contractCode: c.contractCode,
      roomCode: shown(c.room.roomCode) ?? c.room.roomCode,
      status: c.status,
      // Either the main room itself IS the carpark, or there's a separate linked carpark
      // add-on — either way, show the tenant which lot is theirs.
      carparkRoomCode: shown(c.room.isCarpark ? c.room.roomCode : c.carparkRoom?.roomCode),
      carparkLotNumber: c.room.isCarpark ? c.room.carparkLotNumber : (c.carparkRoom?.carparkLotNumber ?? null),
      totalDue: m.totalDue,
      paid,
      outstanding,
      depositOutstanding,
      agentSigned: !!c.agentSignature,
      tenantSigned: !!c.tenantSignature,
      // Legacy-imported contracts go straight to ACTIVE with no digital signature on either
      // side — they were signed on paper before import, so the sign-in-app flow and the
      // original move-in form (already recorded in the old Google Form) don't apply.
      isLegacy: c.status === "ACTIVE" && !c.agentSignature && !c.tenantSignature,
      // A renewal reuses the same tenant/IC as the contract it replaces — no new move-in form
      // or IC (re-)upload is ever required before they can sign it, unlike a brand-new contract.
      isRenewal: !!c.renewedFromContractId,
      hasICFront: !!c.icFront,
      hasICBack: !!c.icBack,
      moveInDone: moveSet.has(`${c.id}_MOVE_IN`),
      moveOutDone: moveSet.has(`${c.id}_MOVE_OUT`),
      unpaidBillCount: unpaidBillCount.get(c.id) ?? 0,
      openMaintenanceCount: openMaintenanceCount.get(c.id) ?? 0,
      warningLetterCount: warningLetterCount.get(c.id) ?? 0,
      pendingAmendmentCount: amendmentCount.get(c.id) ?? 0,
      // 几个人住 — the tenant answers once (RULES 第 22 条).
      occupants: c.occupants,
      occupantsNeeded: occupantsNeeded({ occupantsConfirmedAt: c.occupantsConfirmedAt, status: c.status, isCarpark: c.room.isCarpark }),
      expiredDate: c.expiredDate,
      daysToExpiry,
      moveOutNoticeDate: c.moveOutNoticeDate,
      renewalRequestedAt: c.renewalRequestedAt,
      renewalRequestedMonths: c.renewalRequestedMonths,
      nationality: c.nationality,
      contactNumber: c.contactNumber,
      email: c.email,
      occupation: c.occupation,
      company: c.company,
      carPlate: c.carPlate,
      emergencyName: c.emergencyName,
      emergencyContact: c.emergencyContact,
      emergencyRelationship: c.emergencyRelationship,
      pdfLink: c.pdfLink,
    };
  });

  return NextResponse.json({ success: true, cards });
}
