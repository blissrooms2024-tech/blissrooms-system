import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { COMPANY, COMPANY_AUTO_SIGNATURE } from "@/lib/config";
import { withActivity } from "@/lib/activity";
import { isAgentUser } from "@/lib/agents";
import { notifyTenantBillCreated } from "@/lib/mail";

async function handlePOST(
  _req: NextRequest,
  { params }: { params: Promise<{ contractId: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以批" }, { status: 403 });
  }
  const { contractId } = await params;
  const contract = await prisma.contract.findUnique({
    where: { contractCode: contractId },
    include: { agent: { select: { role: true, roles: true } } },
  });
  if (!contract) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (contract.status !== "PENDING_APPROVE") {
    return NextResponse.json({ success: false, message: "这合同不在等批状态" }, { status: 409 });
  }

  // The company itself is the "Agent" on this contract — detected by the assigned agent's
  // actual role, not by whatever agentName happens to already say, so this works even for a
  // contract whose agentName hasn't been through the 补正公司 Agent backfill yet. Admin opened
  // it directly with no one entitled to commission, so there's no one to actually sign that
  // step — it's marked done automatically right here instead of leaving the flow stuck.
  // Anyone whose account has the Agent identity is a real agent (docs/RULES.md 第 6、16 条): their
  // name stays, they sign the Agent step and earn the commission.
  // 「公司（没有佣金）」picked on the form also means the company, even when the Admin who opened
  // it has an Agent identity of their own.
  const isCompanyAgent = contract.agentName === COMPANY.NAME || !isAgentUser(contract.agent);

  await prisma.contract.update({
    where: { contractCode: contractId },
    data: {
      status: "PENDING_SIGN",
      approvedBy: user.name,
      approvedAt: new Date(),
      ...(isCompanyAgent ? { agentName: COMPANY.NAME, agentSignature: COMPANY_AUTO_SIGNATURE, agentSignDate: new Date() } : {}),
    },
  });

  // Bills opened with the contract (e.g. pro-rata rent) weren't emailed while it was a draft —
  // now that Admin has checked it, tell the tenant. A mail failure never undoes the approval.
  let held = 0;
  try {
    const [tenant, bills] = await Promise.all([
      contract.tenantId ? prisma.user.findUnique({ where: { id: contract.tenantId }, select: { name: true, email: true } }) : null,
      prisma.payment.findMany({ where: { contractId: contract.id, status: "PENDING" }, orderBy: { dueDate: "asc" } }),
    ]);
    if (tenant?.email) {
      for (const b of bills) {
        await notifyTenantBillCreated(
          tenant,
          {
            paymentCode: b.paymentCode,
            contractCode: contract.contractCode,
            roomCode: b.roomCode,
            type: b.type,
            amountDue: Number(b.amountDue),
            amountPaid: Number(b.amountPaid),
            dueDate: b.dueDate?.toISOString() ?? null,
            periodMonth: b.periodMonth,
          },
          user.name
        );
        held++;
      }
    }
  } catch (e) {
    console.error("approve: held bill emails failed", e);
  }

  return NextResponse.json({
    success: true,
    message: (held ? `📧 已通知租客 ${held} 张账单 · ` : "") + (isCompanyAgent ? "✅ 已批准, Agent 是公司本身, 已自动完成, 现在等租客签名" : "✅ 已批准, 现在可以签名了"),
  });
}

export const POST = withActivity(handlePOST);
