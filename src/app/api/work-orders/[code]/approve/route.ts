import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { approvalState, approveError, type Approval, type HistoryEntry } from "@/lib/workOrders";
import { bigApproverIds, canUseWorkOrders, findOrder, flowOrderOf, historyEntry, loadApprovalSettings } from "@/lib/workOrderServer";

/** POST /api/work-orders/M-2026-0001/approve — approve the quote (SOP 第 6 部分 门槛). Once it has
 * every approval it needs, an order waiting for approval moves on to 等 permit by itself. */
async function handlePOST(_req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { code } = await params;
  const o = await findOrder(code);
  if (!o) return NextResponse.json({ success: false, message: "找不到这张工单" }, { status: 404 });
  if (!["NEW", "PENDING_APPROVAL", "PENDING_PERMIT"].includes(o.status) && !(o.urgency === 1 && o.status !== "CLOSED" && o.status !== "CANCELLED")) {
    return NextResponse.json({ success: false, message: "这个状态不用批准" }, { status: 400 });
  }

  const settings = await loadApprovalSettings();
  const bigIds = await bigApproverIds(settings);
  const flow = flowOrderOf(o);
  const err = approveError(flow, settings, bigIds, user.sub);
  if (err) return NextResponse.json({ success: false, message: err }, { status: 400 });

  const amount = flow.quoteAmount!;
  const approvals: Approval[] = [...flow.approvals, { userId: user.sub, name: user.name, at: new Date().toISOString(), amount }];
  const history: HistoryEntry[] = [...((o.history as unknown as HistoryEntry[]) ?? []), historyEntry(user, `批准报价 RM${amount.toFixed(2)}${user.sub === o.assigneeId ? "（负责人）" : ""}`)];
  const done = approvalState({ ...flow, approvals }, settings, bigIds).done;
  const moveOn = done && o.status === "PENDING_APPROVAL";
  if (moveOn) history.push(historyEntry(user, "批准齐了", { from: o.status, to: "PENDING_PERMIT" }));

  await prisma.workOrder.update({
    where: { code },
    data: { approvals: approvals as unknown as object[], history: history as object[], ...(moveOn ? { status: "PENDING_PERMIT" } : {}) },
  });
  return NextResponse.json({ success: true, message: done ? `✅ ${code} 批准齐了${moveOn ? "，现在等 permit" : ""}` : `✅ 已批准，还要别人批准` });
}

export const POST = withActivity(handlePOST);
