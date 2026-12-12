import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canSeeOwners, ownerList } from "@/lib/ownerLedgerServer";

/** GET /api/owners — 屋主清单 (docs/RULES.md 第 30 条). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !canSeeOwners(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  return NextResponse.json({ success: true, ...(await ownerList()) });
}
