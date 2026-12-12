import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canPayClaim, claimVoucherCode, claimVoucherPrefix } from "@/lib/claims";
import { canPayWages, voucherCode, voucherPrefix } from "@/lib/repairWages";
import { canPayCommissions, payoutCode, payoutPrefix } from "@/lib/commissionPayout";
import { peekPayCodeSeq } from "@/lib/payCodeServer";

/** GET ?kind=claim|repair|commission&date=YYYY-MM-DD — the number this payment will get, shown on
 * the pay page so it can go in the bank transfer reference (src/lib/payCode.ts). Nothing is taken. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const kind = req.nextUrl.searchParams.get("kind");
  const date = req.nextUrl.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ success: false, message: "付款日期不对" }, { status: 400 });

  const kinds = {
    claim: { can: canPayClaim(user), prefix: claimVoucherPrefix, code: claimVoucherCode },
    repair: { can: canPayWages(user), prefix: voucherPrefix, code: voucherCode },
    commission: { can: canPayCommissions(user), prefix: payoutPrefix, code: payoutCode },
  } as const;
  const k = kinds[kind as keyof typeof kinds];
  if (!k) return NextResponse.json({ success: false, message: "不知道是哪一种付款" }, { status: 400 });
  if (!k.can) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const seq = await peekPayCodeSeq(k.prefix(date));
  return NextResponse.json({ success: true, code: k.code(date, seq) });
}
