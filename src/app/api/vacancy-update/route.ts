import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { todayMY } from "@/lib/tenure";
import { countRooms, vacancyText } from "@/lib/vacancyUpdate";
import { loadVacancy, loadVacancySettings } from "@/lib/vacancyUpdateServer";

const canUse = (u: { role: string } | null) => !!u && (u.role === "BOSS" || u.role === "ADMIN");

/** GET /api/vacancy-update — today's 空房 Update text for the agents' WhatsApp groups
 * (docs/RULES.md 第 28 条), plus the names / links / labels it's written with. Boss / Admin. */
export async function GET() {
  const user = await getCurrentUser();
  if (!canUse(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以看" }, { status: 403 });
  const today = todayMY();
  const [buildings, settings] = await Promise.all([loadVacancy(today), loadVacancySettings()]);
  return NextResponse.json({
    success: true,
    today,
    text: vacancyText(buildings, today),
    textNoLinks: vacancyText(buildings, today, { links: false }),
    counts: countRooms(buildings),
    settings,
  });
}

const text = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));
const schema = z.object({
  buildings: z
    .array(
      z.object({
        key: z.string().min(1).max(200),
        listingName: text(120),
        mapsLink: text(300).refine((v) => !v || /^https?:\/\/\S+$/i.test(v), "Google Maps 链接要以 https:// 开头"),
      })
    )
    .max(200)
    .default([]),
  units: z.array(z.object({ id: z.string().min(1), listingLabel: text(80), listingHidden: z.boolean() })).max(500).default([]),
});

/** PUT /api/vacancy-update — save the 楼盘 names / Google Maps links and the unit labels. */
async function handlePUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!canUse(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料格式不对" }, { status: 400 });

  await prisma.$transaction([
    ...parsed.data.buildings.map((b) =>
      prisma.vacancyListing.upsert({
        where: { key: b.key },
        create: { key: b.key, listingName: b.listingName, mapsLink: b.mapsLink },
        update: { listingName: b.listingName, mapsLink: b.mapsLink },
      })
    ),
    ...parsed.data.units.map((u) => prisma.property.update({ where: { id: u.id }, data: { listingLabel: u.listingLabel, listingHidden: u.listingHidden } })),
  ]);
  return NextResponse.json({ success: true, message: "空房 Update 设定已保存" });
}

export const PUT = withActivity(handlePUT);
