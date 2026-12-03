import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { fmtDate } from "@/lib/format";
import { FORFEIT_CANCELLED_WHERE, forfeitPlan } from "@/lib/forfeit";
import { roomRef } from "@/lib/roomRef";
import { COMPANY } from "@/lib/config";
import { notifyAgentBookingForfeited, notifyTenantBookingForfeited } from "@/lib/mail";

const canDo = (role: string) => role === "ADMIN" || role === "BOSS";

async function load(contractCode: string) {
  const contract = await prisma.contract.findUnique({
    where: { contractCode },
    include: {
      room: { include: { property: { select: { propertyCode: true, name: true, building: { select: { code: true } }, info: { select: { unitNo: true } } } } } },
      carparkRoom: true,
      tenant: { select: { name: true, email: true } },
      agent: { select: { name: true, email: true, status: true } },
    },
  });
  if (!contract) return null;
  const [payments, moveIn] = await Promise.all([
    prisma.payment.findMany({ where: { contractId: contract.id }, select: { id: true, status: true, amountDue: true, amountPaid: true, dueDate: true } }),
    prisma.moveInOutForm.findFirst({ where: { contractId: contract.id, type: "MOVE_IN" }, select: { id: true } }),
  ]);
  return { contract, payments, plan: forfeitPlan(contract, payments, !!moveIn), notify: notifyTo(contract) };
}

/** Who gets the formal cancellation notice (Chloe, 22C): the tenant, who paid the booking, and
 * the contract's Agent — not when the "Agent" is the company itself. */
function notifyTo(c: {
  tenantName: string;
  email: string | null;
  agentName: string;
  tenant: { name: string; email: string } | null;
  agent: { name: string; email: string; status: string } | null;
}) {
  const tenantEmail = c.tenant?.email || c.email || null;
  return {
    tenant: tenantEmail ? { name: c.tenant?.name || c.tenantName, email: tenantEmail } : null,
    agent: c.agent && c.agentName !== COMPANY.NAME && c.agent.status === "ACTIVE" && c.agent.email ? { name: c.agent.name, email: c.agent.email } : null,
  };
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
    notify: { tenant: x.notify.tenant?.email ?? null, agent: x.notify.agent?.email ?? null },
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
    await tx.payment.deleteMany({ where: { contractId: contract.id, ...FORFEIT_CANCELLED_WHERE } });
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

  // The formal notices (22C) — after the change is saved; an email can't be taken back by 恢复.
  const notice = {
    contractCode: contract.contractCode,
    // The Room code the team and tenant know (PXC250305), or the system's own when it has none.
    roomCode:
      (contract.room.property &&
        roomRef({
          roomCode: contract.room.roomCode,
          propertyCode: contract.room.property.propertyCode,
          buildingCode: contract.room.property.building?.code,
          unitNo: contract.room.property.info?.unitNo,
          unitName: contract.room.property.name,
          isCarpark: contract.room.isCarpark,
        })) ||
      contract.room.roomCode,
    propertyAddress: contract.propertyAddress,
    tenantName: contract.tenantName,
    commencementDate: contract.commencementDate?.toISOString() ?? null,
    cancelledOn: now.toISOString(),
    received: plan.received,
    cancelledBills: plan.cancel.count,
  };
  const sent: string[] = [];
  const { tenant, agent } = x.notify;
  if (tenant && (await notifyTenantBookingForfeited(tenant, notice, user.name)) === "sent") sent.push("租客");
  if (agent && (await notifyAgentBookingForfeited(agent, notice, plan.commission, user.name)) === "sent") sent.push("Agent");
  const mailMsg = sent.length ? `已寄正式通知给${sent.join("和")}。` : "";

  const comm = plan.commission
    ? plan.commission.paid
      ? `Agent 佣金之前已经发了（RM${plan.commission.amount.toFixed(2)}）`
      : `Agent ${contract.agentName} 佣金 RM${plan.commission.amount.toFixed(2)}${plan.commission.typed ? "（手动填的金额）" : "（半个月租金：房租 + 车位）"}，现在是「待发」`
    : "这张合同没有 Agent 佣金";
  return NextResponse.json({
    success: true,
    message: `${contract.contractCode} 已取消：Booking RM${plan.received.toFixed(2)} 没收${
      plan.cancel.count ? `，${plan.cancel.count} 张没付的账单（RM${plan.cancel.amount.toFixed(2)}）已取消` : ""
    }，房间放回空房。${comm}。${mailMsg}`,
  });
}

export const POST = withActivity(handlePOST);
