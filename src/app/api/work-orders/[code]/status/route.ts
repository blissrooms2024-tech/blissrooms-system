import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { holidayRegionOf, moveError, STATUS_LABEL, WORK_ORDER_STATUSES, type HistoryEntry } from "@/lib/workOrders";
import { bigApproverIds, canUseWorkOrders, checkFactsOf, findOrder, flowOrderOf, historyEntry, holidaysFor, loadApprovalSettings } from "@/lib/workOrderServer";

const schema = z.object({ to: z.enum(WORK_ORDER_STATUSES), note: z.string().trim().optional().default("") });

/** POST /api/work-orders/M-2026-0001/status — move the order along the SOP flow. Every move is
 * written into the order's history with the time and who did it. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { code } = await params;
  const o = await findOrder(code);
  if (!o) return NextResponse.json({ success: false, message: "找不到这张工单" }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const { to, note } = parsed.data;

  const settings = await loadApprovalSettings();
  const [bigIds, holidays] = await Promise.all([bigApproverIds(settings), holidaysFor(holidayRegionOf(o.property.building))]);
  const err = moveError(flowOrderOf(o), to, { settings, bigApproverIds: bigIds, holidays, check: checkFactsOf(o) }, note);
  if (err) return NextResponse.json({ success: false, message: err }, { status: 400 });

  const emergency = to === "DISPATCHED" && o.urgency === 1 && o.status !== "PENDING_PERMIT";
  const entry = historyEntry(user, emergency ? "紧急先派工（当天补齐 permit 和报价）" : `${STATUS_LABEL[to].zh}`, {
    from: o.status,
    to,
    ...(note ? { note } : {}),
  });
  await prisma.workOrder.update({
    where: { code },
    data: {
      status: to,
      ...(to === "CLOSED" ? { closedAt: new Date() } : {}),
      ...(to === "CANCELLED" ? { cancelReason: note } : {}),
      // Rework: the checklist starts again for the next check.
      ...(to === "REWORK" ? { checklist: {} } : {}),
      history: [...((o.history as unknown as HistoryEntry[]) ?? []), entry] as object[],
    },
  });
  return NextResponse.json({ success: true, message: `✅ 工单 ${code}：${STATUS_LABEL[to].zh}` });
}

export const POST = withActivity(handlePOST);
