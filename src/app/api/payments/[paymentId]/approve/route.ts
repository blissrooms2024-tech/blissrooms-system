import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { approveSlip } from "@/lib/slipApproval";

const schema = z.object({
  /** What was really received (RM), checked against the bank. Omitted = what the tenant said. */
  received: z.coerce.number().positive("请填收到的金额").optional(),
  /** The other bills of the same 一起付 slip, approved together with this one. */
  withIds: z.array(z.string()).max(20).optional(),
  /** Approve although it looks like money already recorded (Admin said yes to 可能重复). */
  force: z.boolean().optional(),
});

/** Admin approves a tenant's slip — the money is applied by lib/slipApproval (docs/RULES.md 第 5 条):
 * bills paid in full, a short slip leaves the rest open, anything extra is the 预收余额. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ paymentId: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以批准" }, { status: 403 });
  }
  const { paymentId } = await params;
  const parsed = schema.safeParse((await req.json().catch(() => null)) ?? {});
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料不对" }, { status: 400 });
  }
  const d = parsed.data;
  const r = await approveSlip([paymentId, ...(d.withIds ?? [])], d.received ?? null, d.force === true, user.name);
  if (!r.success) {
    return NextResponse.json({ success: false, message: r.message, needsConfirm: r.needsConfirm }, { status: r.status });
  }
  return NextResponse.json(r);
}

export const POST = withActivity(handlePOST);
