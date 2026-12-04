import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { sendPaymentReminders } from "@/lib/dueReminders";

const schema = z.object({ ids: z.array(z.string().min(1)).min(1).max(500) });

/** 未清账单「一键提醒」: email the picked bills' tenants now, one email each (docs/RULES.md 第 8 条). */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ADMIN" && user.role !== "BOSS")) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请先选账单" }, { status: 400 });
  const r = await sendPaymentReminders(parsed.data.ids, "MANUAL", user.name);
  return NextResponse.json({
    success: true,
    ...r,
    message: r.sent
      ? `已发提醒给 ${r.sent} 位租客${r.skipped ? `（${r.skipped} 笔没发：已付、在审核、合同已结束或租客没有 email）` : ""}`
      : "没有发：选的账单都已付、在审核、合同已结束或租客没有 email",
  });
}

export const POST = withActivity(handlePOST);
