import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canSeeWages } from "@/lib/repairWages";
import { loadVoucher } from "@/lib/repairWagesServer";

/** GET — one 付款单 (docs/RULES.md 第 31 条). Boss / Admin / 会计 (it has IC and bank details). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ payoutCode: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  if (!canSeeWages(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { payoutCode } = await params;
  const voucher = await loadVoucher(payoutCode);
  if (!voucher) return NextResponse.json({ success: false, message: "找不到这张付款单" }, { status: 404 });
  return NextResponse.json({ success: true, voucher });
}
