import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { todayMY } from "@/lib/tenure";
import { canPayWages, paidDayError } from "@/lib/repairWages";
import { payRepairWages } from "@/lib/repairWagesServer";

const schema = z.object({
  payeeKey: z.string().regex(/^(STAFF|CONTRACTOR|MEMBER):.+$/),
  requestCodes: z.array(z.string().min(1)).min(1).max(100),
  paidAt: z.string(),
  method: z.string().trim().max(30).default("转账"),
  paidFrom: z.string().trim().min(1, "请填哪个户口付").max(80),
  /** The 付款单 number the pay page showed (it goes in the bank transfer reference). */
  voucher: z.string().trim().max(20).optional(),
});

/** POST — 按人出工钱 (docs/RULES.md 第 31 条): one person, the repairs ticked, one transfer → one
 *  付款单 MNTyymmnn. Boss / Admin. 恢复 in 活动记录 undoes it (back to 待出钱). */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canPayWages(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以出工钱" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  const dayErr = paidDayError(d.paidAt, todayMY());
  if (dayErr) return NextResponse.json({ success: false, message: dayErr }, { status: 400 });

  const r = await payRepairWages(d, user);
  if (!r.ok) return NextResponse.json({ success: false, message: r.message }, { status: r.status });
  return NextResponse.json({
    success: true,
    message: `✅ 付款单 ${r.payoutCode}：${r.payeeName} ${r.count} 张报修 RM${r.total.toFixed(2)}`,
    payoutCode: r.payoutCode,
  });
}

export const POST = withActivity(handlePOST);
