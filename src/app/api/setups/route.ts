import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import {
  canManageSetups,
  canSeeSetups,
  normaliseSteps,
  startError,
} from "@/lib/unitSetup";
import { SETUP_STATUS, TEST_STATUS } from "@/lib/unitStatus";
import {
  LIVE_CONTRACT_STATUSES,
  setupInclude,
  setupPeople,
  setupView,
  stepsJson,
} from "@/lib/setupServer";

/** GET /api/setups — every 新单位进度 (docs/RULES.md 第 23 条); for those who start them, also the
 * units a sheet can be opened for and the people who can be 负责人. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !canSeeSetups(user))
    return NextResponse.json(
      { success: false, message: "没有权限" },
      { status: 403 },
    );
  const manage = canManageSetups(user);
  const [setups, units, people] = await Promise.all([
    prisma.unitSetup.findMany({
      include: setupInclude,
      orderBy: [{ status: "desc" }, { createdAt: "desc" }],
      take: 300,
    }),
    manage
      ? prisma.property.findMany({
          where: {
            AND: [
              {
                OR: [
                  { status: null },
                  {
                    status: { notIn: ["Inactive", TEST_STATUS, SETUP_STATUS] },
                  },
                ],
              },
              { setups: { none: { status: "IN_PROGRESS" } } },
              {
                rooms: {
                  none: {
                    contracts: {
                      some: { status: { in: [...LIVE_CONTRACT_STATUSES] } },
                    },
                  },
                },
              },
            ],
          },
          select: { propertyCode: true, name: true },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
    manage ? setupPeople() : Promise.resolve([]),
  ]);
  return NextResponse.json({
    success: true,
    setups: setups.map(setupView),
    units,
    people,
    canManage: manage,
    me: user.sub,
  });
}

const createSchema = z.object({
  propertyCode: z.string().trim().min(1, "请选单位"),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .or(z.literal(""))
    .default(""),
  ownerId: z.string().trim().default(""),
  notes: z.string().trim().max(1000).default(""),
});

/** POST /api/setups — open a 新单位进度 for a unit: the unit becomes 装修中 (Agents don't see it). */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canManageSetups(user))
    return NextResponse.json(
      { success: false, message: "只有装修部、Boss、Admin 可以开新单位进度" },
      { status: 403 },
    );
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      {
        success: false,
        message: parsed.error.issues[0]?.message ?? "资料不完整",
      },
      { status: 400 },
    );
  const d = parsed.data;

  const property = await prisma.property.findUnique({
    where: { propertyCode: d.propertyCode },
    select: {
      id: true,
      status: true,
      _count: { select: { setups: { where: { status: "IN_PROGRESS" } } } },
      rooms: {
        select: {
          _count: {
            select: {
              contracts: {
                where: { status: { in: [...LIVE_CONTRACT_STATUSES] } },
              },
            },
          },
        },
      },
    },
  });
  if (!property)
    return NextResponse.json(
      { success: false, message: "找不到这个单位" },
      { status: 404 },
    );
  const err = startError({
    status: property.status,
    openSetups: property._count.setups,
    liveContracts: property.rooms.reduce((n, r) => n + r._count.contracts, 0),
  });
  if (err)
    return NextResponse.json({ success: false, message: err }, { status: 400 });

  let owner: { id: string; name: string } | null = null;
  if (d.ownerId) {
    owner = (await setupPeople()).find((p) => p.id === d.ownerId) ?? null;
    if (!owner)
      return NextResponse.json(
        { success: false, message: "负责人要是装修部、Boss 或 Admin" },
        { status: 400 },
      );
  }

  const setupCode = await newId("NS");
  await prisma.$transaction(async (tx) => {
    await tx.unitSetup.create({
      data: {
        setupCode,
        propertyId: property.id,
        targetDate: d.targetDate
          ? new Date(`${d.targetDate}T00:00:00.000Z`)
          : null,
        ownerId: owner?.id ?? null,
        ownerName: owner?.name ?? null,
        notes: d.notes || null,
        steps: stepsJson(normaliseSteps([])),
        createdById: user.sub,
        createdByName: user.name,
      },
    });
    await tx.property.update({
      where: { id: property.id },
      data: { status: SETUP_STATUS },
    });
  });
  const fresh = await prisma.unitSetup.findUniqueOrThrow({
    where: { setupCode },
    include: setupInclude,
  });
  return NextResponse.json({
    success: true,
    message: `已开新单位进度 ${setupCode}（${d.propertyCode}）：单位改成「装修中」，开放出租之前 Agent 看不到`,
    setup: setupView(fresh),
  });
}

export const POST = withActivity(handlePOST);
