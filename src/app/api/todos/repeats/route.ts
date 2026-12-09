import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import { canUseTodos, isManager, listRepeats, todoPeople } from "@/lib/todos";
import { repeatSchema } from "@/lib/todoSchemas";
import { firstRepeatMonth, monthOf, repeatDueDay } from "@/lib/todoRepeat";
import { todayMY } from "@/lib/todoText";
import { issueRepeats } from "@/lib/todoRepeatServer";

/** GET /api/todos/repeats — 每月重复的待办: everyone's (Boss / Admin) or mine. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !canUseTodos(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  return NextResponse.json({ success: true, repeats: await listRepeats(user) });
}

/** POST /api/todos/repeats — make one (Boss / Admin). If this month's day hasn't passed, this
 * month's to-do is given out straight away; otherwise the first one comes on the 1st of next month. */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !canUseTodos(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  if (!isManager(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以开每月重复的待办" }, { status: 403 });
  const parsed = repeatSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料不完整" }, { status: 400 });
  const d = parsed.data;
  if (d.ownerId && !(await todoPeople()).some((p) => p.id === d.ownerId)) return NextResponse.json({ success: false, message: "这个人不在员工名单里" }, { status: 400 });

  const today = todayMY();
  const startMonth = firstRepeatMonth(today, d.dayOfMonth);
  const repeatCode = await newId("TR");
  await prisma.todoRepeat.create({
    data: { repeatCode, title: d.title, note: d.note || null, ownerId: d.ownerId, dayOfMonth: d.dayOfMonth, startMonth, createdById: user.sub, createdByName: user.name },
  });
  const now = startMonth === monthOf(today) ? await issueRepeats(today, repeatCode) : [];
  return NextResponse.json({
    success: true,
    message: now.length
      ? `已开：每月 ${d.dayOfMonth} 号「${d.title}」，这个月的已派（${repeatDueDay(startMonth, d.dayOfMonth).slice(8, 10)}/${startMonth.slice(5, 7)}）`
      : `已开：每月 ${d.dayOfMonth} 号「${d.title}」，${startMonth.slice(5, 7)}/${startMonth.slice(0, 4)} 1 号开始派`,
    repeatCode,
  });
}

export const POST = withActivity(handlePOST);
