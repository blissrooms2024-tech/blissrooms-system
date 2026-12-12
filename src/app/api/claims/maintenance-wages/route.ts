import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canPayWages, canSeeWages } from "@/lib/repairWages";
import { loadWageBoard } from "@/lib/repairWagesServer";

/** GET /api/claims/maintenance-wages — 报销页「维修工钱」(docs/RULES.md 第 21、31 条): 外包 jobs to
 *  核对, wages (待出钱 first), who's waiting to be paid (one row a person) and the 付款单. Boss / Admin
 *  / 会计 see it; Boss / Admin pay (POST /api/repair-payouts). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  if (!canSeeWages(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const board = await loadWageBoard();
  return NextResponse.json({ success: true, ...board, canPay: canPayWages(user) });
}
