import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { uploadDataUrl } from "@/lib/storage";
import { notifyAdminsSlipUploaded } from "@/lib/mail";
import { withActivity } from "@/lib/activity";
import { stillOwedOnBills } from "@/lib/contractMoney";

const schema = z.object({
  dataUrl: z.string().min(1),
  /** How much the tenant transferred — required, so Admin checks it against the bank. */
  amount: z.coerce.number().positive(),
});

/** Tenant uploads a payment slip against a bill Admin issued. Allowed while the bill is
 * PENDING (first upload) or REJECTED (re-upload after Admin rejected the previous slip). */
async function handlePOST(
  req: NextRequest,
  { params }: { params: Promise<{ contractId: string; paymentId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });

  const { contractId, paymentId } = await params;
  const c = await prisma.contract.findUnique({ where: { contractCode: contractId } });
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (c.tenantId !== user.sub) {
    return NextResponse.json({ success: false, message: "只有这张合同的租客本人可以上传交易单" }, { status: 403 });
  }

  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment || payment.contractId !== c.id) {
    return NextResponse.json({ success: false, message: "找不到这笔账单" }, { status: 404 });
  }
  if (payment.status !== "PENDING" && payment.status !== "REJECTED") {
    return NextResponse.json({ success: false, message: "这笔账单不是等待上传的状态" }, { status: 409 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "请填转了多少钱，再选图片" }, { status: 400 });
  }

  // The slip pays what's really still owed on the bill — part of it may already be covered by
  // the 预收余额 (docs/RULES.md 第 5 条), and that part isn't paid twice.
  const owed = (await stillOwedOnBills([payment])).get(payment.id) ?? Number(payment.amountDue);

  try {
    const url = await uploadDataUrl(parsed.data.dataUrl, `${contractId}_SLIP_${payment.paymentCode}_${Date.now()}.png`);
    await prisma.payment.update({
      where: { id: paymentId },
      data: {
        receiptLink: url,
        paidDate: new Date(),
        amountPaid: Math.min(owed, parsed.data.amount),
        slipAmount: parsed.data.amount,
        status: "PENDING_REVIEW",
        reviewNote: null,
        recordedBy: user.name,
      },
    });

    await notifyAdminsSlipUploaded(
      {
        paymentCode: payment.paymentCode,
        contractCode: contractId,
        roomCode: payment.roomCode,
        type: payment.type,
        amountDue: Number(payment.amountDue),
        amountPaid: parsed.data.amount,
        periodMonth: payment.periodMonth,
      },
      c.tenantName,
      user.name
    );

    return NextResponse.json({ success: true, message: "✅ 交易单已上传，等 Admin 审核" });
  } catch (e) {
    return NextResponse.json(
      { success: false, message: "上传失败: " + (e instanceof Error ? e.message : String(e)) },
      { status: 500 }
    );
  }
}

export const POST = withActivity(handlePOST);
