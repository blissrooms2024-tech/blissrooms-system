import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { cleanBuildingCode } from "@/lib/roomRef";
import { buildingCodeError } from "@/lib/codeCheck";
import { buildingUse, clashesAfter } from "@/lib/codeCheckServer";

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
  /** The person has seen which Room codes change and said yes. */
  confirm: z.boolean().optional(),
});

/**
 * PUT /api/buildings — set the 代号 (PXC, GT1, 1W…) of many buildings at once (Boss / Admin).
 * Codes are fixed once set (docs/RULES.md §10): one can't be cleared, and changing one that
 * rooms already carry comes back with `needsConfirm` (what changes, how many rooms and
 * contracts) until it is sent again with `confirm: true`.
 */
async function handlePUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canEdit(user.role)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });

  const now = await prisma.building.findMany({
    where: { id: { in: parsed.data.buildings.map((b) => b.id) } },
    select: { id: true, name: true, code: true },
  });
  const byId = new Map(now.map((b) => [b.id, b]));
  const rows: { id: string; name: string; from: string | null; to: string }[] = [];
  for (const b of parsed.data.buildings) {
    const cur = byId.get(b.id);
    if (!cur) return NextResponse.json({ success: false, message: "找不到这栋楼，请重新打开再试" }, { status: 404 });
    const to = cleanBuildingCode(b.code);
    if (!to) {
      if (cur.code) return NextResponse.json({ success: false, message: `楼盘代号设了就不能删掉（${cur.name} 是 ${cur.code}）` }, { status: 400 });
      continue; // still no code — nothing to save
    }
    const bad = buildingCodeError(to);
    if (bad) return NextResponse.json({ success: false, message: `${cur.name}：${bad}` }, { status: 400 });
    if (to !== cur.code) rows.push({ id: cur.id, name: cur.name, from: cur.code, to });
  }
  if (!rows.length) return NextResponse.json({ success: true, message: "没有改变" });

  // Two buildings can't share one code — the Room codes would clash.
  const seen = new Map<string, string>();
  for (const r of rows) {
    if (seen.has(r.to)) return NextResponse.json({ success: false, message: `代号「${r.to}」重复了，每栋楼要不一样` }, { status: 400 });
    seen.set(r.to, r.id);
  }
  const clash = await prisma.building.findFirst({
    where: { id: { notIn: rows.map((r) => r.id) }, code: { in: [...seen.keys()] } },
    select: { name: true, code: true },
  });
  if (clash) return NextResponse.json({ success: false, message: `代号「${clash.code}」已经给「${clash.name}」用了` }, { status: 409 });

  // A code rooms already carry: say what changes before doing it.
  const changing = rows.filter((r) => r.from);
  if (changing.length && !parsed.data.confirm) {
    const use = await buildingUse();
    const changes = changing.map((r) => ({ name: r.name, from: r.from, to: r.to, ...(use.get(r.id) ?? { units: 0, rooms: 0, contracts: 0 }) }));
    return NextResponse.json(
      {
        success: false,
        needsConfirm: true,
        changes,
        message: `楼盘代号已经固定。改了以后，${changes
          .map((c) => `${c.name}（${c.from} → ${c.to}，${c.rooms} 间房、${c.contracts} 张合同）`)
          .join("、")}的 Room code 都会跟着变，合同、报销、维修显示的代号也会变。确定要改吗？`,
      },
      { status: 409 }
    );
  }

  // The new codes must not make two rooms share a Room code (PC + A-09-07 = PCA + 09-07).
  const to = new Map(rows.map((r) => [r.id, r.to]));
  const clashes = await clashesAfter((units) =>
    units.map((u) => (u.building && to.has(u.building.id) ? { ...u, building: { ...u.building, code: to.get(u.building.id)! } } : u))
  );
  if (clashes.length) return NextResponse.json({ success: false, message: `不能这样设：${clashes.join("；")}` }, { status: 409 });

  await prisma.$transaction([
    // Clear first so swapping two codes doesn't trip the unique index half-way.
    prisma.building.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { code: null } }),
    ...rows.map((r) => prisma.building.update({ where: { id: r.id }, data: { code: r.to } })),
  ]);
  return NextResponse.json({
    success: true,
    message: `楼盘代号已保存：${rows.map((r) => (r.from ? `${r.name} ${r.from} → ${r.to}` : `${r.name} ${r.to}`)).join("、")}`,
  });
}

export const PUT = withActivity(handlePUT);
