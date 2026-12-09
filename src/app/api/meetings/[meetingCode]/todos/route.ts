import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import { notifyMeetingTodos } from "@/lib/mail";
import { meetingAccess } from "@/lib/meetings";
import { meetingTodosSchema } from "@/lib/meetingSchemas";
import { canUseTodos, dayToDate, isManager, todoPeople } from "@/lib/todos";

/** POST /api/meetings/MT-0001/todos — 会议议程 → 派待办: give items from the meeting to people as
 * to-dos, several at once. Anyone in the meeting can take items for themselves; Boss / Admin can
 * give them to anyone on the staff list. Each person gets one email listing what they were given. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ meetingCode: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canUseTodos(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { meetingCode } = await params;
  const access = await meetingAccess(user, meetingCode);
  if (!access) return NextResponse.json({ success: false, message: "找不到这个会议" }, { status: 404 });
  if (!access.allowed) return NextResponse.json({ success: false, message: "你没有参加这个会议" }, { status: 403 });
  const parsed = meetingTodosSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料不完整" }, { status: 400 });
  const { items } = parsed.data;

  const manager = isManager(user);
  const people = new Map((await todoPeople()).map((p) => [p.id, p]));
  for (const it of items) {
    if (!it.ownerId && !manager) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以开「待确认」的待办" }, { status: 403 });
    if (!it.ownerId) continue;
    if (it.ownerId !== user.sub && !manager) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以派待办给别人" }, { status: 403 });
    if (it.ownerId !== user.sub && !people.has(it.ownerId)) return NextResponse.json({ success: false, message: "有人不在员工名单里" }, { status: 400 });
  }

  const created: { todoCode: string; title: string; dueDate: string | null; ownerId: string | null }[] = [];
  for (const it of items) {
    const todoCode = await newId("TD");
    await prisma.todo.create({
      data: {
        todoCode,
        title: it.title,
        note: `来自会议「${access.meeting.title}」（${meetingCode}）`,
        ownerId: it.ownerId,
        dueDate: it.dueDate ? dayToDate(it.dueDate) : null,
        createdById: user.sub,
        createdByName: user.name,
        meetingCode,
      },
    });
    created.push({ todoCode, title: it.title, dueDate: it.dueDate || null, ownerId: it.ownerId });
  }

  // One email per person, listing everything they were given (not for what you took yourself).
  const byOwner = new Map<string, typeof created>();
  for (const c of created) if (c.ownerId && c.ownerId !== user.sub) byOwner.set(c.ownerId, [...(byOwner.get(c.ownerId) ?? []), c]);
  if (byOwner.size) {
    const users = await prisma.user.findMany({ where: { id: { in: [...byOwner.keys()] } }, select: { id: true, name: true, email: true } });
    after(async () => {
      for (const u of users) {
        if (!u.email) continue;
        await notifyMeetingTodos(u, byOwner.get(u.id)!, { meetingCode, title: access.meeting.title }, user.name);
      }
    });
  }

  const names = [...new Set(created.map((c) => (!c.ownerId ? "待确认" : c.ownerId === user.sub ? "自己" : people.get(c.ownerId)?.name ?? "")))].filter(Boolean);
  return NextResponse.json({
    success: true,
    message: `已派 ${created.length} 项待办（${names.join("、")}）${byOwner.size ? "，已寄 email 通知" : ""}`,
    todoCodes: created.map((c) => c.todoCode),
  });
}

export const POST = withActivity(handlePOST);
