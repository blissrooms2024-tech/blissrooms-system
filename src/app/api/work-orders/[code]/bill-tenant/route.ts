import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { issueBill } from "@/lib/issueBill";
import type { HistoryEntry } from "@/lib/workOrders";
import { canUseWorkOrders, currentTenancy, findOrder, historyEntry } from "@/lib/workOrderServer";

const schema = z.object({ amount: z.coerce.number().positive(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

/** POST /api/work-orders/M-2026-0001/bill-tenant — the tenant broke it, so they pay (SOP 第 6
 * 部分): open an 其他 bill on their contract, the same way 开账单 does, and link it to the order. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { code } = await params;
  const o = await findOrder(code);
  if (!o) return NextResponse.json({ success: false, message: "找不到这张工单" }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "金额、到期日一定要填" }, { status: 400 });
  if (o.payer !== "TENANT") return NextResponse.json({ success: false, message: "先把「谁付钱」改成 Tenant" }, { status: 400 });
  if (o.billCode) return NextResponse.json({ success: false, message: `已经开了账单 ${o.billCode}` }, { status: 409 });
  if (o.status === "CANCELLED") return NextResponse.json({ success: false, message: "这张工单已经取消了" }, { status: 409 });

  const tenancy = await currentTenancy(o.roomId);
  if (!tenancy) return NextResponse.json({ success: false, message: "这间房现在没有生效中的合同，开不了账单（可以标记从押金扣）" }, { status: 400 });

  const { amount, dueDate } = parsed.data;
  const { paymentCode, settledByCredit } = await issueBill(
    tenancy,
    { type: "OTHER", amountDue: amount, dueDate, customLabel: `维修 ${code}：${o.problem}`, notes: `维修工单 ${code}` },
    user.name
  );
  await prisma.workOrder.update({
    where: { code },
    data: {
      tenantCharge: "BILL",
      billCode: paymentCode,
      history: [...((o.history as unknown as HistoryEntry[]) ?? []), historyEntry(user, `开账单给 tenant ${paymentCode} RM${amount.toFixed(2)}（${tenancy.contractCode}）`)] as object[],
    },
  });
  return NextResponse.json({ success: true, message: `✅ 账单 ${paymentCode} 已开给 ${tenancy.tenantName}${settledByCredit ? "（已用预收余额抵扣）" : ""}` });
}

export const POST = withActivity(handlePOST);
