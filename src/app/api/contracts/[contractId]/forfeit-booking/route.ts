import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { fmtDate } from "@/lib/format";
import { forfeitPlan } from "@/lib/forfeit";

const canDo = (role: string) => role === "ADMIN" || role === "BOSS";

async function load(contractCode: string) {
  const contract = await prisma.contract.findUnique({
    where: { contractCode },
    include: { room: true, carparkRoom: true },
  });
  if (!contract) return null;
  const [payments, moveIn] = await Promise.all([
    prisma.payment.findMany({ where: { contractId: contract.id }, select: { id: true, status: true, amountDue: true, amountPaid: true } }),
    prisma.moveInOutForm.findFirst({ where: { contractId: contract.id, type: "MOVE_IN" }, select: { id: true } }),
  ]);
  return { contract, payments, plan: forfeitPlan(contract, payments, !!moveIn) };
}

/**
 * GET /api/contracts/[contractId]/forfeit-booking — what 「取消 + 没收 Booking」 would do: the
 * money kept, the unpaid bills that go away, the agent's half-month commission — or why it
 * can't be done (docs/RULES.md 第 5、6 条). Boss / Admin.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canDo(user.role)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以取消合同" }, { status: 403 });
  const { contractId } = await params;
  const x = await load(contractId);
  if (!x) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  return NextResponse.json({
    success: true,
    contractCode: x.contract.contractCode,
    tenantName: x.contract.tenantName,
    agentName: x.contract.agentName,
    roomRental: Number(x.contract.roomRental) || 0,
    ...x.plan,
  });
}

const schema = z.object({ reason: z.string().trim().max(300).optional().default("") });

/**
 * POST /api/contracts/[contractId]/forfeit-booking — the tenant cancelled before moving in: keep
 * the booking, end the contract, free the room. Its unpaid bills go away (nothing more is owed),
 * and the agent's commission becomes half a month's rent, payable now. Can be put back from the
 * 活动记录 (恢复).
 */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canDo(user.role)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以取消合同" }, { status: 403 });
  const { contractId } = await params;
  const x = await load(contractId);
  if (!x) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (!x.plan.ok) return NextResponse.json({ success: false, message: x.plan.why }, { status: 409 });
  const { reason } = schema.parse(await req.json().catch(() => ({})));
  const { contract, plan } = x;

  const now = new Date();
  const note = `[系统] ${fmtDate(now.toISOString())} ${user.name} 取消合同（租客取消，Booking 没收 RM${plan.received.toFixed(2)}）${reason ? `，原因: ${reason}` : ""}`;
  await prisma.$transaction(async (tx) => {
    // Nothing more is owed: the unpaid bills go away (the money received stays, as kept).
    await tx.payment.deleteMany({ where: { contractId: contract.id, status: "PENDING" } });
    await tx.contract.update({
      where: { id: contract.id },
      data: {
        status: "TERMINATED",
        bookingForfeitedAt: now,
        autoDeleteAt: null,
        remarks: contract.remarks ? `${contract.remarks}\n${note}` : note,
      },
    });
    for (const room of [contract.room, contract.carparkRoom]) {
      if (room && room.currentContractId === contract.contractCode) {
        await tx.room.update({ where: { id: room.id }, data: { status: "VACANT", currentContractId: null, currentTenantId: null } });
      }
    }
  });

  const comm = plan.commission
    ? plan.commission.paid
      ? `Agent 佣金之前已经发了（RM${plan.commission.amount.toFixed(2)}）`
      : `Agent ${contract.agentName} 佣金 RM${plan.commission.amount.toFixed(2)}${plan.commission.typed ? "（手动填的金额）" : "（半个月租金：房租 + 车位）"}，现在是「待发」`
    : "这张合同没有 Agent 佣金";
  return NextResponse.json({
    success: true,
    message: `${contract.contractCode} 已取消：Booking RM${plan.received.toFixed(2)} 没收${
      plan.cancel.count ? `，${plan.cancel.count} 张没付的账单（RM${plan.cancel.amount.toFixed(2)}）已取消` : ""
    }，房间放回空房。${comm}。`,
  });
}

export const POST = withActivity(handlePOST);
