import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { DEPOSIT_PLAN_KEYS } from "@/lib/contractDefaults";

const schema = z.object({
  plans: z
    .array(z.object({ id: z.string().min(1), depositPlan: z.string().refine((k) => (DEPOSIT_PLAN_KEYS as string[]).includes(k), "押金规则不对") }))
    .min(1)
    .max(200),
});

/** PUT /api/buildings/deposit-plans — which 押金规则 each building's new contracts and quotes
 * start from (Boss / Admin). 标准 is stored as null, the same as a building never set. */
async function handlePUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "BOSS" && user.role !== "ADMIN")) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料格式不对" }, { status: 400 });

  await prisma.$transaction(
    parsed.data.plans.map((p) =>
      prisma.building.update({ where: { id: p.id }, data: { depositPlan: p.depositPlan === "STANDARD" ? null : p.depositPlan } })
    )
  );
  return NextResponse.json({ success: true, message: "押金规则已保存（只影响以后开的合同和报价）" });
}

export const PUT = withActivity(handlePUT);
