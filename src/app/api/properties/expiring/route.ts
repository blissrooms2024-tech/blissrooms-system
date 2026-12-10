import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { expiringRoomCodes } from "@/lib/expiringRoomsServer";

/** GET /api/properties/expiring — the Room codes the 楼盘 page marks 快到期 (docs/RULES.md 第 7 条). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !["BOSS", "ADMIN", "AGENT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  return NextResponse.json({ success: true, roomCodes: [...(await expiringRoomCodes(user.role))] });
}
