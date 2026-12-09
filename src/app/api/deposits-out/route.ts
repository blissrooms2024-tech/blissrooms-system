import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canSeeDepositsOut, depositsOut } from "@/lib/ownerLedgerServer";

/** GET /api/deposits-out — 公司付出去的押金 (docs/RULES.md 第 26 条). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !canSeeDepositsOut(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  return NextResponse.json({ success: true, ...(await depositsOut()) });
}
