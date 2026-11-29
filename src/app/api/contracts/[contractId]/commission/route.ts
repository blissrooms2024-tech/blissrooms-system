import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { fmtMoney } from "@/lib/format";

const schema = z.object({ amount: z.number().min(0).max(1_000_000).nullable() });

/** Admin changes one contract's commission by hand (特别情况) from the Agent 佣金 page: a number
 * replaces the automatic amount, null goes back to it (on an older contract: no commission), and
 * 0 means this contract has none. The same field Edit Contract writes; refused once paid. */
async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以改佣金" }, { status: 403 });
  }
  const { contractId } = await params;
  const contract = await prisma.contract.findUnique({ where: { contractCode: contractId }, select: { id: true, commStatus: true } });
  if (!contract) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (contract.commStatus === "Paid") {
    return NextResponse.json({ success: false, message: "这张合同的佣金已经发了，不能再改" }, { status: 409 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "金额不对" }, { status: 400 });
  const amount = parsed.data.amount === null ? null : Math.round(parsed.data.amount * 100) / 100;

  await prisma.contract.update({ where: { id: contract.id }, data: { commAmount: amount } });
  return NextResponse.json({
    success: true,
    message: amount === null ? "✅ 已经用回自动算的金额" : amount === 0 ? "✅ 这张合同不发佣金" : `✅ 佣金改成 ${fmtMoney(amount)}`,
  });
}

export const PATCH = withActivity(handlePATCH);
