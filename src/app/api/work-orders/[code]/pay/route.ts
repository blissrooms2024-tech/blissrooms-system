import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import type { HistoryEntry } from "@/lib/workOrders";
import { canUseWorkOrders, historyEntry } from "@/lib/workOrderServer";

const schema = z.object({ claimCode: z.string().trim().optional().default(""), note: z.string().trim().optional().default("") });

/** POST /api/work-orders/M-2026-0001/pay — note that the job has been paid (SOP: 验收过了才付款,
 * through 报销 — Tan Phui Yian transfers). The 报销 books the expense, so this never books it again. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { code } = await params;
  const o = await prisma.workOrder.findUnique({ where: { code } });
  if (!o) return NextResponse.json({ success: false, message: "找不到这张工单" }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  if (o.status !== "CLOSED") return NextResponse.json({ success: false, message: "验收过了（结案）才付款" }, { status: 400 });
  if (o.paidAt) return NextResponse.json({ success: false, message: "已经记了付款" }, { status: 409 });

  const claimCode = parsed.data.claimCode.toUpperCase();
  if (claimCode) {
    const claim = await prisma.expenseClaim.findUnique({ where: { claimCode }, select: { claimCode: true } });
    if (!claim) return NextResponse.json({ success: false, message: `找不到报销 ${claimCode}` }, { status: 400 });
  }
  await prisma.workOrder.update({
    where: { code },
    data: {
      paidAt: new Date(),
      claimCode: claimCode || null,
      history: [...((o.history as unknown as HistoryEntry[]) ?? []), historyEntry(user, `已付款${claimCode ? `（报销 ${claimCode}）` : ""}`, parsed.data.note ? { note: parsed.data.note } : {})] as object[],
    },
  });
  return NextResponse.json({ success: true, message: `✅ ${code} 记了已付款` });
}

export const POST = withActivity(handlePOST);
