import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { cleanBuildingCode } from "@/lib/roomRef";

const canEdit = (role: string) => role === "BOSS" || role === "ADMIN";

/** GET /api/buildings — every condo / apartment with its Room-code 代号, 押金规则 and unit count (Boss / Admin). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !canEdit(user.role)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以看" }, { status: 403 });
  const rows = await prisma.building.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, code: true, depositPlan: true, _count: { select: { units: true } } },
  });
  return NextResponse.json({
    success: true,
    buildings: rows.map((b) => ({ id: b.id, name: b.name, code: b.code, depositPlan: b.depositPlan, units: b._count.units })),
  });
}

const schema = z.object({
  buildings: z.array(z.object({ id: z.string().min(1), code: z.string().max(20) })).min(1).max(200),
});

/** PUT /api/buildings — set the 代号 (PXC, GT1, 1W…) of many buildings at once (Boss / Admin). */
async function handlePUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canEdit(user.role)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });

  const rows = parsed.data.buildings.map((b) => ({ id: b.id, code: cleanBuildingCode(b.code) || null }));
  // Two buildings can't share one code — the Room codes would clash.
  const seen = new Map<string, string>();
  for (const r of rows) {
    if (!r.code) continue;
    if (seen.has(r.code)) return NextResponse.json({ success: false, message: `代号「${r.code}」重复了，每栋楼要不一样` }, { status: 400 });
    seen.set(r.code, r.id);
  }
  const ids = rows.map((r) => r.id);
  const clash = await prisma.building.findFirst({
    where: { id: { notIn: ids }, code: { in: [...seen.keys()] } },
    select: { name: true, code: true },
  });
  if (clash) return NextResponse.json({ success: false, message: `代号「${clash.code}」已经给「${clash.name}」用了` }, { status: 409 });

  await prisma.$transaction([
    // Clear first so swapping two codes doesn't trip the unique index half-way.
    prisma.building.updateMany({ where: { id: { in: ids } }, data: { code: null } }),
    ...rows.filter((r) => r.code).map((r) => prisma.building.update({ where: { id: r.id }, data: { code: r.code } })),
  ]);
  return NextResponse.json({ success: true, message: "楼盘代号已保存" });
}

export const PUT = withActivity(handlePUT);
