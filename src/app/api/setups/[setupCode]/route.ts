import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { isOwnUploadUrl } from "@/lib/claims";
import {
  canManageSetups,
  canSeeSetups,
  MAX_STEP_PHOTOS,
  normaliseSteps,
  SETUP_STEP_KEYS,
  setupStatusOf,
  stepName,
  tickError,
  unitStatusFor,
  untickError,
  type SetupStepKey,
} from "@/lib/unitSetup";
import { SETUP_STATUS } from "@/lib/unitStatus";
import { purchaseInclude, purchaseView } from "@/lib/purchaseServer";
import {
  setupInclude,
  setupPeople,
  setupView,
  stepsJson,
} from "@/lib/setupServer";
import type { Prisma } from "@/generated/prisma/client";

type Ctx = { params: Promise<{ setupCode: string }> };

const stepKey = z.enum(SETUP_STEP_KEYS as [SetupStepKey, ...SetupStepKey[]]);

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("tick"),
    key: stepKey,
    note: z.string().trim().max(500).default(""),
    photos: z.array(z.string().min(1)).max(MAX_STEP_PHOTOS).default([]),
  }),
  z.object({ action: z.literal("untick"), key: stepKey }),
  /** Change a done step's note / photos without taking the tick back. */
  z.object({
    action: z.literal("note"),
    key: stepKey,
    note: z.string().trim().max(500).default(""),
    photos: z.array(z.string().min(1)).max(MAX_STEP_PHOTOS).default([]),
  }),
  z.object({
    action: z.literal("edit"),
    targetDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .or(z.literal(""))
      .default(""),
    ownerId: z.string().trim().default(""),
    notes: z.string().trim().max(1000).default(""),
  }),
]);

function fail(message: string, status = 400) {
  return NextResponse.json({ success: false, message }, { status });
}

/** GET — one sheet, with the unit's rooms (look only) and what's been bought for it. */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canSeeSetups(user)) return fail("没有权限", 403);
  const { setupCode } = await params;
  const s = await prisma.unitSetup.findUnique({
    where: { setupCode },
    include: setupInclude,
  });
  if (!s) return fail("找不到这个新单位进度", 404);
  const [rooms, purchases] = await Promise.all([
    prisma.room.findMany({
      where: { propertyId: s.propertyId },
      select: {
        roomCode: true,
        roomType: true,
        isCarpark: true,
        hasAircon: true,
        furnitureConfirmedAt: true,
      },
      orderBy: { roomCode: "asc" },
    }),
    prisma.purchaseRequest.findMany({
      where: {
        OR: [
          { setupId: s.id },
          { propertyId: s.propertyId, createdAt: { gte: s.createdAt } },
        ],
      },
      include: purchaseInclude,
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return NextResponse.json({
    success: true,
    setup: setupView(s),
    rooms: rooms.map((r) => ({
      ...r,
      furnitureConfirmedAt: r.furnitureConfirmedAt?.toISOString() ?? null,
    })),
    purchases: purchases.map(purchaseView),
  });
}

/**
 * PATCH (装修部 / Boss / Admin) — tick a step (date, who, note, photos), take a tick back, change
 * a done step's note / photos, or the sheet's 预计开放 date, 负责人 and notes. Ticking 开放出租
 * closes the sheet and puts the unit back to Active; taking it back makes the unit 装修中 again.
 */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canManageSetups(user))
    return fail("只有装修部、Boss、Admin 可以改进度", 403);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return fail(parsed.error.issues[0]?.message ?? "资料格式不对");
  const body = parsed.data;
  const { setupCode } = await params;
  const s = await prisma.unitSetup.findUnique({
    where: { setupCode },
    include: setupInclude,
  });
  if (!s) return fail("找不到这个新单位进度", 404);

  if (body.action === "edit") {
    let owner: { id: string; name: string } | null = null;
    if (body.ownerId) {
      owner = (await setupPeople()).find((p) => p.id === body.ownerId) ?? null;
      if (!owner && body.ownerId !== s.ownerId)
        return fail("负责人要是装修部、Boss 或 Admin");
    }
    await prisma.unitSetup.update({
      where: { id: s.id },
      data: {
        targetDate: body.targetDate
          ? new Date(`${body.targetDate}T00:00:00.000Z`)
          : null,
        ownerId: body.ownerId || null,
        ownerName: body.ownerId ? (owner?.name ?? s.ownerName) : null,
        notes: body.notes || null,
      },
    });
    return NextResponse.json({ success: true, message: `已保存 ${setupCode}` });
  }

  if ("photos" in body && body.photos.some((u) => !isOwnUploadUrl(u)))
    return fail("照片无效，请重新上传");
  const steps = normaliseSteps(s.steps);
  const step = steps.find((x) => x.key === body.key)!;

  if (body.action === "note") {
    if (!step.doneAt) return fail("这一步还没打勾");
    step.note = body.note || null;
    step.photos = body.photos;
  } else if (body.action === "tick") {
    const roomCount = await prisma.room.count({
      where: { propertyId: s.propertyId, isCarpark: false },
    });
    const err = tickError(steps, body.key, roomCount);
    if (err) return fail(err, 409);
    step.doneAt = new Date().toISOString();
    step.doneByName = user.name;
    step.note = body.note || null;
    step.photos = body.photos;
  } else {
    const err = untickError(steps, body.key);
    if (err) return fail(err, 409);
    step.doneAt = null;
    step.doneByName = null;
  }

  const status = setupStatusOf(steps);
  const opened = status === "DONE" && s.status !== "DONE";
  const reopened = status !== "DONE" && s.status === "DONE";
  const ok = await prisma
    .$transaction(async (tx) => {
      // Conditional on the steps as they were read, so two people ticking at once can't lose one.
      const updated = await tx.unitSetup.updateMany({
        where: {
          id: s.id,
          status: s.status,
          steps: { equals: s.steps as Prisma.InputJsonValue },
        },
        data: {
          steps: stepsJson(steps),
          status,
          doneAt: opened ? new Date() : reopened ? null : s.doneAt,
        },
      });
      if (updated.count !== 1) throw new Error("STALE");
      // The unit follows the sheet — but never overwrite a status someone set by hand (停用, 测试).
      const unitNow = s.property.status;
      if (opened && unitNow === SETUP_STATUS)
        await tx.property.update({
          where: { id: s.propertyId },
          data: { status: unitStatusFor("DONE") },
        });
      if (reopened && (unitNow === "Active" || unitNow === null))
        await tx.property.update({
          where: { id: s.propertyId },
          data: { status: unitStatusFor("IN_PROGRESS") },
        });
      return true;
    })
    .catch((e: Error) => (e.message === "STALE" ? false : Promise.reject(e)));
  if (!ok) return fail("刚刚有人也改了这个进度，请重新打开再试", 409);

  const name = stepName(step);
  const message =
    body.action === "note"
      ? `已保存「${name}」的备注`
      : body.action === "untick"
        ? `已取消「${name}」${reopened ? `，${s.property.propertyCode} 改回装修中（Agent 看不到）` : ""}`
        : opened
          ? `🎉 ${s.property.propertyCode} 开放出租了！单位改回 Active，Agent 看得到了`
          : `✅ ${s.property.propertyCode}「${name}」完成`;
  return NextResponse.json({ success: true, message });
}

/** DELETE (Boss / Admin, or whoever opened it) — a sheet opened by mistake. An unfinished one puts
 * the unit back to Active. 10 秒内可撤回. */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canManageSetups(user)) return fail("没有权限", 403);
  const { setupCode } = await params;
  const s = await prisma.unitSetup.findUnique({
    where: { setupCode },
    include: setupInclude,
  });
  if (!s) return fail("找不到这个新单位进度", 404);
  if (
    user.role !== "BOSS" &&
    user.role !== "ADMIN" &&
    s.createdById !== user.sub
  )
    return fail("只有开这个进度的人或 Boss / Admin 可以删", 403);
  await prisma.$transaction(async (tx) => {
    await tx.unitSetup.delete({ where: { id: s.id } });
    if (s.status !== "DONE" && s.property.status === SETUP_STATUS)
      await tx.property.update({
        where: { id: s.propertyId },
        data: { status: "Active" },
      });
  });
  return NextResponse.json({
    success: true,
    message: `已删除新单位进度 ${setupCode}（${s.property.propertyCode}）`,
  });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
