import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { serialize } from "@/lib/serialize";
import { commStatusOf, loadCommissions } from "@/lib/commissions";
import { myDay } from "@/lib/tenure";

/** Every agent commission, for the Admin / Boss 💰 Agent 佣金 page: the new contracts' automatic
 * ones (等入住/押金 until the tenant has done the move-in check and paid every deposit, then
 * 待发) and the older contracts' typed-in ones, plus everything already paid. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !["ADMIN", "BOSS", "ACCOUNTANT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }

  const rows = await loadCommissions();
  return NextResponse.json({
    success: true,
    contracts: serialize(
      rows.map((c) => ({
        contractCode: c.contractCode,
        roomCode: c.room.roomCode,
        tenantName: c.tenantName,
        agentId: c.agentId,
        agentName: c.agent.name,
        agentUserCode: c.agent.userCode,
        contractStatus: c.status,
        moveInDate: c.moveInDate,
        /** 租约开始日 (Malaysian day) — 按人发放 ticks the ones that started by last month's end. */
        startDate: myDay(c.commencementDate),
        /** The 佣金 Receipt it was paid on (docs/RULES.md 第 6 条). */
        payoutCode: c.commPayoutCode,
        commAmount: c.commission.amount,
        commStatus: commStatusOf(c.commission),
        commPaidAt: c.commPaidAt,
        auto: c.commission.auto,
        months: c.commission.months,
        forfeited: c.commission.forfeited,
        autoAmount: c.commission.autoAmount,
        signed: c.commission.signed,
        movedIn: c.commission.movedIn,
        depositsOwed: c.commission.depositsOwed,
      }))
    ),
  });
}
