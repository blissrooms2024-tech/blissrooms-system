import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { cleanName, setUnitBuilding } from "@/lib/propertyNotes";
import { normUnitNo } from "@/lib/buildingNames";
import { unitRef } from "@/lib/roomRef";
import { newClashes, unitCodeFixed } from "@/lib/codeCheck";
import { loadCodeUnits, type CodeUnitWithId } from "@/lib/codeCheckServer";

const schema = z.object({
  units: z
    .array(
      z.object({
        propertyCode: z.string().min(1).max(40),
        building: z.string().trim().max(80),
        unitNo: z.string().trim().max(40),
      })
    )
    .min(1)
    .max(300),
  /** The person has seen which Room codes change and said yes. */
  confirm: z.boolean().optional(),
});

/**
 * GET /api/properties/placement — every unit with what the 楼盘 / 单位号码 sheet needs to work
 * out where it is: its name and address as well as the 楼盘 and unit number already set, plus
 * the 楼盘 names in use. Boss / Admin.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ADMIN" && user.role !== "BOSS")) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以看" }, { status: 403 });
  }
  const [units, buildings] = await Promise.all([
    prisma.property.findMany({
      select: { propertyCode: true, name: true, address: true, status: true, building: { select: { name: true, code: true } }, info: { select: { unitNo: true } } },
      orderBy: { propertyCode: "asc" },
    }),
    prisma.building.findMany({ select: { name: true }, orderBy: { name: "asc" } }),
  ]);
  return NextResponse.json({
    success: true,
    units: units.map((u) => ({
      propertyCode: u.propertyCode,
      name: u.name,
      address: u.address,
      building: u.building?.name ?? null,
      /** Its 楼盘代号: with a saved 单位号码 the unit's Room codes are fixed. */
      buildingCode: u.building?.code ?? null,
      unitNo: u.info?.unitNo ?? null,
      status: u.status,
    })),
    buildings: buildings.map((b) => b.name),
  });
}

/**
 * PUT /api/properties/placement — set many units' 楼盘 (condo) and 单位号码 at once, for the
 * 楼盘 → 单位号码 → 房间 dropdowns. Boss / Admin. Rows go one by one, in order, so two units
 * named into the same new condo end up together.
 *
 * Codes are fixed once set (docs/RULES.md §10): a saved 单位号码 can't be cleared; changing the
 * 楼盘 or 单位号码 of a unit whose Room codes are already fixed comes back with `needsConfirm`
 * (which unit codes change) until sent again with `confirm: true`; and nothing may make two units
 * share a 单位号码 in one 楼盘, or two rooms share a Room code.
 */
async function handlePUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ADMIN" && user.role !== "BOSS")) {
    return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改" }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });

  // Play the rows through on a copy first: what each unit's 楼盘 and 单位号码 become (a 楼盘 that
  // holds only this unit is renamed, keeping its code — the way setUnitBuilding does it).
  const before = await loadCodeUnits();
  const sim = new Map(before.map((u) => [u.propertyCode, { ...u }]));
  const named = new Map<string, NonNullable<CodeUnitWithId["building"]>>();
  for (const b of await prisma.building.findMany({ select: { id: true, name: true, code: true } })) named.set(b.name.toLowerCase(), b);
  const unitsIn = (id: string) => [...sim.values()].filter((x) => x.building?.id === id).length;
  const plan: { propertyCode: string; building: string; unitNo: string | null }[] = [];
  const fixed: { propertyCode: string; name: string; from: string; to: string | null }[] = [];
  const missing: string[] = [];
  for (const row of parsed.data.units) {
    const u = sim.get(row.propertyCode);
    if (!u) {
      missing.push(row.propertyCode);
      continue;
    }
    const unitNo = row.unitNo ? normUnitNo(row.unitNo) : null;
    if (!unitNo && u.unitNo?.trim()) {
      return NextResponse.json({ success: false, message: `单位号码设了就不能删掉（${u.propertyCode} 是 ${u.unitNo}）` }, { status: 400 });
    }
    let building = u.building;
    const target = row.building ? cleanName(row.building) : "";
    if (target) {
      const existing = named.get(target.toLowerCase());
      if (existing && existing.id === u.building?.id) {
        // same 楼盘
      } else if (!existing && u.building && unitsIn(u.building.id) === 1) {
        named.delete(u.building.name.toLowerCase());
        building = { ...u.building, name: target };
        named.set(target.toLowerCase(), building);
      } else {
        building = existing ?? { id: `new:${target}`, name: target, code: null };
        named.set(target.toLowerCase(), building);
      }
    }
    const after = { ...u, building, unitNo };
    const was = unitRef({ buildingCode: u.building?.code, unitNo: u.unitNo });
    const now = unitRef({ buildingCode: after.building?.code, unitNo: after.unitNo });
    if ((building?.id ?? null) === (u.building?.id ?? null) && building?.name === u.building?.name && unitNo === (u.unitNo ?? null)) continue;
    if (unitCodeFixed(u) && was && was !== now) fixed.push({ propertyCode: u.propertyCode, name: u.name, from: was, to: now });
    sim.set(u.propertyCode, after);
    plan.push({ propertyCode: u.propertyCode, building: target, unitNo });
  }
  if (!plan.length) {
    return NextResponse.json({ success: true, changed: 0, message: missing.length ? `找不到：${missing.join("、")}` : "没有改变" });
  }

  if (fixed.length && !parsed.data.confirm) {
    return NextResponse.json(
      {
        success: false,
        needsConfirm: true,
        changes: fixed,
        message: `这些单位的 Room code 已经固定，改了会跟着变（合同、报销、维修显示的代号也会变）：${fixed
          .map((f) => `${f.from} → ${f.to ?? "没有代号"}`)
          .join("、")}。确定要改吗？`,
      },
      { status: 409 }
    );
  }
  const clashes = newClashes(before, [...sim.values()]);
  if (clashes.length) return NextResponse.json({ success: false, message: `不能这样设：${clashes.join("；")}` }, { status: 409 });

  let changed = 0;
  for (const row of plan) {
    const p = await prisma.property.findUnique({
      where: { propertyCode: row.propertyCode },
      select: { id: true, info: { select: { unitNo: true } } },
    });
    if (!p) continue;
    let touched = false;
    if (row.building) touched = (await setUnitBuilding(p.id, row.building)).changed || touched;
    if ((p.info?.unitNo ?? null) !== row.unitNo) {
      await prisma.propertyInfo.upsert({ where: { propertyId: p.id }, create: { propertyId: p.id, unitNo: row.unitNo }, update: { unitNo: row.unitNo } });
      touched = true;
    }
    if (touched) changed++;
  }
  return NextResponse.json({
    success: true,
    changed,
    message: changed
      ? `已更新 ${changed} 个单位的楼盘 / 单位号码${missing.length ? `（找不到：${missing.join("、")}）` : ""}`
      : "没有改变",
  });
}

export const PUT = withActivity(handlePUT);
