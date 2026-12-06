import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, type SessionPayload } from "@/lib/auth/session";
import { serialize } from "@/lib/serialize";
import { billsStillOwed, computeBillBreakdown } from "@/lib/billBreakdown";

function canView(user: SessionPayload, contract: { agentId: string; tenantId: string | null }) {
  if (user.role === "BOSS" || user.role === "ADMIN") return true;
  if (user.role === "AGENT" && contract.agentId === user.sub) return true;
  // Not gated on role === "TENANT": an Agent can also be the tenant on their own contract.
  if (contract.tenantId === user.sub) return true;
  return false;
}

const stamp = (d: Date | null) => (d && !isNaN(d.getTime()) ? d.toISOString() : null);

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ contractId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });

  const { contractId } = await params;
  const c = await prisma.contract.findUnique({
    where: { contractCode: contractId },
    include: { agent: { select: { ic: true } }, room: { select: { hasAircon: true, isCarpark: true } } },
  });
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (!canView(user, c)) {
    return NextResponse.json({ success: false, message: "没有权限查看这张合同" }, { status: 403 });
  }

  const payments = await prisma.payment.findMany({
    where: { contractId: c.id },
    orderBy: { id: "desc" },
  });

  const { breakdown, totalDue, totalPaid, totalOutstanding, overpaid } = computeBillBreakdown(c, payments, c.room.isCarpark);
  // Not a stored field — always the live sum of this contract's CREDIT-type rows (already have
  // every payment in hand here, so no extra query needed), the same way totalDue/totalPaid/
  // totalOutstanding above are derived rather than cached, for the same reason: a cached number
  // can drift from its own ledger; a sum of the ledger itself cannot.
  const creditBalance = payments
    .filter((p) => p.type === "CREDIT" && p.status === "Paid")
    .reduce((s, p) => s + Number(p.amountPaid), 0);

  const { agent, ...contractRest } = c;
  // 内部备注 is company-internal: only Boss / Admin get it, never the tenant or Agent.
  const internal = user.role === "BOSS" || user.role === "ADMIN";
  const shown = internal ? payments : payments.map((p) => ({ ...p, adminRemark: null, adminRemarkBy: null, adminRemarkAt: null }));
  // What's really still owed on each unpaid bill (part may be covered by money paid too much on
  // another item): the tenant is asked for this, not the bill's whole amount.
  const owedSen = billsStillOwed(c, payments, c.room.isCarpark);
  const owedOf = (code: string) => (owedSen.has(code) ? owedSen.get(code)! / 100 : null);
  return NextResponse.json({
    success: true,
    contract: serialize({ ...contractRest, agentIc: agent.ic, creditBalance }),
    // serialize() keeps only the day; when a slip was uploaded and when Admin reviewed it are
    // shown with their time of day, so those two also go out as full timestamps.
    payments: serialize(shown).map((p, i) => ({ ...p, owed: owedOf(payments[i].paymentCode), paidAt: stamp(payments[i].paidDate), reviewedAtTime: stamp(payments[i].reviewedAt) })),
    breakdown,
    totalDue,
    totalPaid,
    totalOutstanding,
    // Paid beyond everything owed (多付) — what's paid too much on one item already covers the others.
    overpaid,
  });
}

