import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { canUseTodos, isManager, todoPeople } from "@/lib/todos";
import { repeatPatchSchema } from "@/lib/todoSchemas";

type Ctx = { params: Promise<{ repeatCode: string }> };

/** PATCH — change what it says, who, which day, or pause / resume it (Boss / Admin). Only later
 * months change; this month's to-do, if already given out, stays as it is. */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUseTodos(user) || !isManager(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改" }, { status: 403 });
  const { repeatCode } = await params;
  const r = await prisma.todoRepeat.findUnique({ where: { repeatCode }, select: { id: true, title: true } });
  if (!r) return NextResponse.json({ success: false, message: "找不到" }, { status: 404 });
  const parsed = repeatPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料不对" }, { status: 400 });
  const d = parsed.data;
  if (d.ownerId && !(await todoPeople()).some((p) => p.id === d.ownerId)) return NextResponse.json({ success: false, message: "这个人不在员工名单里" }, { status: 400 });
  await prisma.todoRepeat.update({
    where: { id: r.id },
    data: {
      ...(d.title !== undefined ? { title: d.title } : {}),
      ...(d.note !== undefined ? { note: d.note || null } : {}),
      ...(d.ownerId !== undefined ? { ownerId: d.ownerId } : {}),
      ...(d.dayOfMonth !== undefined ? { dayOfMonth: d.dayOfMonth } : {}),
      ...(d.active !== undefined ? { active: d.active } : {}),
    },
  });
  const msg = d.active === false ? `已暂停：${r.title}` : d.active === true ? `已恢复：${r.title}（下个月起照派）` : "已保存，下个月起照新的派";
  return NextResponse.json({ success: true, message: msg });
}

/** DELETE — stop it for good (Boss / Admin). To-dos already given out stay. */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUseTodos(user) || !isManager(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以删" }, { status: 403 });
  const { repeatCode } = await params;
  const r = await prisma.todoRepeat.findUnique({ where: { repeatCode }, select: { id: true, title: true } });
  if (!r) return NextResponse.json({ success: false, message: "找不到" }, { status: 404 });
  await prisma.todoRepeat.delete({ where: { id: r.id } });
  return NextResponse.json({ success: true, message: `已删除每月重复：${r.title}（已经派了的待办照留）` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
