import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canSeeAllReceipts } from "@/lib/commissionPayout";
import { loadReceipt } from "@/lib/commissionPayoutServer";

/** One 佣金 Receipt (docs/RULES.md 第 6 条): Boss / Admin / 会计 any, an Agent only their own. */
export async function GET(_req: Request, { params }: { params: Promise<{ payoutCode: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const { payoutCode } = await params;
  const r = await loadReceipt(payoutCode);
  if (!r || (!canSeeAllReceipts(user) && r.agentId !== user.sub)) {
    return NextResponse.json({ success: false, message: "找不到这张 Receipt" }, { status: 404 });
  }
  // The transfer slip and the company account it came from are for the office only.
  const receipt = canSeeAllReceipts(user) ? r : { ...r, slip: null, paidFrom: null };
  return NextResponse.json({ success: true, receipt });
}
