import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { commStatusOf, loadCommissions } from "@/lib/commissions";
import { loadContractMoney } from "@/lib/contractMoney";
import { AGENT_USERS_WHERE } from "@/lib/agents";
import { COMPANY } from "@/lib/config";

/** Agent's own performance dashboard — how many deals closed, which tenants still have
 * something outstanding (signature/IC/move-in/deposit), commission status per contract
 * (worked out in lib/commissions — automatic for new contracts, typed in by Admin for older
 * ones; 等入住/押金 until the tenant has moved in and paid every deposit), and where the agent
 * ranks against everyone else. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "AGENT") {
    return NextResponse.json({ success: false, message: "只有 Agent 可以看" }, { status: 403 });
  }

  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const [myContracts, moveInForms, allAgents, allContractCounts, monthContractCounts, myCommissions] =
    await Promise.all([
      prisma.contract.findMany({
        where: { agentId: user.sub, status: { not: "DRAFT" } },
        orderBy: { createdAt: "desc" },
        include: { room: { select: { roomCode: true, isCarpark: true } } },
      }),
      prisma.moveInOutForm.findMany({
        where: { contract: { agentId: user.sub }, type: "MOVE_IN" },
        select: { contractId: true },
      }),
      prisma.user.findMany({ where: AGENT_USERS_WHERE, select: { id: true, userCode: true, name: true } }),
      prisma.contract.groupBy({ by: ["agentId"], where: { status: { not: "DRAFT" }, agentName: { not: COMPANY.NAME } }, _count: true }),
      prisma.contract.groupBy({
        by: ["agentId"],
        where: { status: { not: "DRAFT" }, agentName: { not: COMPANY.NAME }, createdAt: { gte: startOfMonth } },
        _count: true,
      }),
      loadCommissions({ agentId: user.sub }),
    ]);
  const commissionOf = new Map(myCommissions.map((r) => [r.id, r.commission]));

  const moveInSet = new Set(moveInForms.map((f) => f.contractId));
  // 押金 = 押金 + 水电押金 + 门卡押金, the same as the tenant's Move-in gate and the commission check.
  const money = await loadContractMoney(myContracts);

  const contracts = myContracts.map((c) => {
    const m = money.get(c.id)!;
    const depositPaid = m.depositPaid;
    const depositDue = m.depositDue;
    return {
      contractCode: c.contractCode,
      roomCode: c.room.roomCode,
      tenantName: c.tenantName,
      status: c.status,
      agentSigned: !!c.agentSignature,
      tenantSigned: !!c.tenantSignature,
      icDone: !!c.icFront && !!c.icBack,
      // A renewal has no move-in (same tenant, same room), so there is nothing to wait for.
      moveInDone: !!c.renewedFromContractId || moveInSet.has(c.id),
      depositDue,
      depositPaid,
      depositOutstanding: m.depositsOwed,
      commAmount: commissionOf.get(c.id)?.amount ?? null,
      commStatus: commissionOf.has(c.id) ? commStatusOf(commissionOf.get(c.id)!) : null,
    };
  });

  const occupiedRooms = contracts.filter((c) => c.status === "ACTIVE").length;
  const thisMonth = myContracts.filter((c) => c.createdAt >= startOfMonth).length;
  const commissionPaid = contracts.filter((c) => c.commStatus === "Paid").reduce((s, c) => s + (c.commAmount ?? 0), 0);
  const commissionPending = contracts.filter((c) => c.commStatus === "Pending").reduce((s, c) => s + (c.commAmount ?? 0), 0);
  // Not payable yet: the tenant still has to do the move-in check or finish paying deposits.
  const commissionWaiting = contracts.filter((c) => c.commStatus === "Waiting").reduce((s, c) => s + (c.commAmount ?? 0), 0);

  const totalMap = new Map(allContractCounts.map((g) => [g.agentId, g._count]));
  const monthMap = new Map(monthContractCounts.map((g) => [g.agentId, g._count]));
  const leaderboard = allAgents
    .map((a) => ({
      userCode: a.userCode,
      name: a.name,
      total: totalMap.get(a.id) ?? 0,
      thisMonth: monthMap.get(a.id) ?? 0,
      isMe: a.id === user.sub,
    }))
    .filter((a) => a.total > 0)
    .sort((a, b) => b.total - a.total);

  return NextResponse.json({
    success: true,
    stats: { totalContracts: contracts.length, thisMonth, occupiedRooms, commissionPaid, commissionPending, commissionWaiting },
    contracts,
    leaderboard,
  });
}
