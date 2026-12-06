import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { uploadDataUrl } from "@/lib/storage";
import { notifyAdminsCombinedSlip } from "@/lib/mail";
import { withActivity } from "@/lib/activity";
import { stillOwedOnBills } from "@/lib/contractMoney";

const schema = z.object({
  paymentIds: z.array(z.string().min(1)).min(2).max(20),
  dataUrl: z.string().min(1),
  /** How much the tenant transferred in total — required, so Admin checks it against the bank. */
  amount: z.coerce.number().positive(),
});

/**
 * 一起付 — the tenant paid several of this contract's bills (e.g. rent + car park for the month)
 * with ONE bank transfer and uploads ONE slip for all of them. Each bill stays its own record
 * (amounts, months, late-fee rules unchanged) and goes to PENDING_REVIEW for its full amount,
 * exactly as if uploaded one by one — they just share the same slip (receiptLink). That shared
 * slip is what groups them: Admin reviews them as one card (批准全部) and the receipt lists
 * them together. Same rules as a single upload: only bills waiting for a slip (PENDING, or
 * REJECTED for a redo) can be included.
 */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const { contractId } = await params;
  const c = await prisma.contract.findUnique({ where: { contractCode: contractId } });
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (c.tenantId !== user.sub) {
    return NextResponse.json({ success: false, message: "只有这张合同的租客本人可以上传交易单" }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "请至少选 2 张账单，填转了多少钱，再选收据图片" }, { status: 400 });
  }
  const ids = [...new Set(parsed.data.paymentIds)];
  if (ids.length < 2) return NextResponse.json({ success: false, message: "请至少选 2 张账单" }, { status: 400 });

  const bills = await prisma.payment.findMany({ where: { id: { in: ids } }, orderBy: [{ periodMonth: "asc" }, { dueDate: "asc" }] });
  if (bills.length !== ids.length || bills.some((b) => b.contractId !== c.id)) {
    return NextResponse.json({ success: false, message: "找不到其中一张账单" }, { status: 404 });
  }
  const notWaiting = bills.find((b) => b.status !== "PENDING" && b.status !== "REJECTED");
  if (notWaiting) {
    return NextResponse.json(
      { success: false, message: "其中一张账单已经上传过交易单或已经付了，请刷新页面再选" },
      { status: 409 }
    );
  }

  // Each bill is paid for what's really still owed on it (docs/RULES.md 第 5 条).
  const owedMap = await stillOwedOnBills(bills);
  const owedOf = (b: (typeof bills)[number]) => owedMap.get(b.id) ?? Number(b.amountDue);

  try {
    const url = await uploadDataUrl(parsed.data.dataUrl, `${contractId}_SLIP_COMBINED_${Date.now()}.png`);
    const now = new Date();
    for (const b of bills) {
      await prisma.payment.update({
        where: { id: b.id },
        data: {
          receiptLink: url,
          paidDate: now,
          amountPaid: owedOf(b),
          slipAmount: parsed.data.amount,
          status: "PENDING_REVIEW",
          reviewNote: null,
          recordedBy: user.name,
        },
      });
    }

    await notifyAdminsCombinedSlip(
      bills.map((b) => ({
        paymentCode: b.paymentCode,
        contractCode: contractId,
        roomCode: b.roomCode,
        type: b.type,
        amountDue: Number(b.amountDue),
        amountPaid: owedOf(b),
        periodMonth: b.periodMonth,
        label: b.customLabel,
      })),
      contractId,
      bills[0].roomCode,
      c.tenantName,
      user.name
    );

    return NextResponse.json({
      success: true,
      message: `✅ 已上传，${bills.length} 张账单，转账 RM${parsed.data.amount.toFixed(2)}，等 Admin 审核`,
    });
  } catch (e) {
    return NextResponse.json({ success: false, message: "上传失败: " + (e instanceof Error ? e.message : String(e)) }, { status: 500 });
  }
}

export const POST = withActivity(handlePOST);
