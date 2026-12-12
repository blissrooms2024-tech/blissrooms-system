import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canSeeAllClaims } from "@/lib/claims";
import { loadClaimVoucher } from "@/lib/claimServer";

/** GET — one 报销付款单 ECF… (docs/RULES.md 第 17 条). Boss / Admin / 会计 see every one; the
 * person paid sees their own. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const { code } = await params;
  const voucher = await loadClaimVoucher(code);
  if (!voucher) return NextResponse.json({ success: false, message: "找不到这张付款单" }, { status: 404 });
  if (!canSeeAllClaims(user) && voucher.submittedById !== user.sub) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  return NextResponse.json({ success: true, voucher });
}
