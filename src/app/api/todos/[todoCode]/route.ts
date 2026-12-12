import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { notifyTodoAssigned } from "@/lib/mail";
import { canUseTodos, dayToDate, isManager, todoPeople } from "@/lib/todos";
import { todoPatchSchema } from "@/lib/todoSchemas";

type Ctx = { params: Promise<{ todoCode: string }> };

const load = (todoCode: string) =>
  prisma.todo.findUnique({
    where: { todoCode },
    select: { id: true, title: true, note: true, dueDate: true, status: true, ownerId: true, createdById: true, acceptedAt: true },
  });

/** PATCH — tick done / reopen (the owner, whoever wrote it, Boss, Admin); change what it says
 * (whoever wrote it, Boss, Admin); change when it's due (those, and the owner); give it to someone
 * else, or back to 待确认 (Boss, Admin). */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUseTodos(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { todoCode } = await params;
  const todo = await load(todoCode);
  if (!todo) return NextResponse.json({ success: false, message: "找不到这项待办" }, { status: 404 });
  const parsed = todoPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料不对" }, { status: 400 });
  const d = parsed.data;

  const manager = isManager(user);
  const canToggle = manager || todo.ownerId === user.sub || todo.createdById === user.sub;
  const canEdit = manager || todo.createdById === user.sub;

  // 受理 (docs/RULES.md 第 27 条): only the person it was given to.
  if (d.accept) {
    if (todo.ownerId !== user.sub) return NextResponse.json({ success: false, message: "只有负责的人可以按受理" }, { status: 403 });
    if (!todo.acceptedAt) await prisma.todo.update({ where: { id: todo.id }, data: { acceptedAt: new Date() } });
    return NextResponse.json({ success: true, message: `已受理：${todo.title}` });
  }

  if (d.status) {
    if (!canToggle) return NextResponse.json({ success: false, message: "这不是你的待办" }, { status: 403 });
    if (d.status === "DONE") {
      // Ticking it done counts as accepting it.
      await prisma.todo.update({
        where: { id: todo.id },
        data: { status: "DONE", doneAt: new Date(), doneByName: user.name, ...(todo.acceptedAt ? {} : { acceptedAt: new Date() }) },
      });
      return NextResponse.json({ success: true, message: `完成：${todo.title}` });
    }
    await prisma.todo.update({ where: { id: todo.id }, data: { status: "OPEN", doneAt: null, doneByName: null } });
    return NextResponse.json({ success: true, message: `重新打开：${todo.title}` });
  }

  // The owner may move the date of a to-do someone gave them — nothing else.
  if (!canEdit) {
    const onlyDate = Object.keys(d).every((k) => k === "dueDate") && d.dueDate !== undefined;
    if (todo.ownerId !== user.sub || !onlyDate) return NextResponse.json({ success: false, message: "只有写这项待办的人或 Boss / Admin 可以改；你可以改期限" }, { status: 403 });
    await prisma.todo.update({ where: { id: todo.id }, data: { dueDate: d.dueDate ? dayToDate(d.dueDate) : null } });
    return NextResponse.json({ success: true, message: d.dueDate ? `期限改成 ${d.dueDate.slice(8, 10)}/${d.dueDate.slice(5, 7)}` : "已拿掉期限" });
  }
  if (d.unassigned) {
    if (!manager) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改成待确认" }, { status: 403 });
    await prisma.todo.update({ where: { id: todo.id }, data: { ownerId: null, acceptedAt: null } });
    return NextResponse.json({ success: true, message: "已改成负责人待确认" });
  }
  let newOwner: { id: string; name: string; email: string } | null = null;
  if (d.ownerId && d.ownerId !== todo.ownerId) {
    if (!manager) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以把待办给别人" }, { status: 403 });
    if (!(await todoPeople()).some((p) => p.id === d.ownerId)) return NextResponse.json({ success: false, message: "这个人不在员工名单里" }, { status: 400 });
    newOwner = await prisma.user.findUnique({ where: { id: d.ownerId }, select: { id: true, name: true, email: true } });
  }

  const updated = await prisma.todo.update({
    where: { id: todo.id },
    data: {
      ...(d.title !== undefined ? { title: d.title } : {}),
      ...(d.note !== undefined ? { note: d.note || null } : {}),
      ...(d.dueDate !== undefined ? { dueDate: d.dueDate ? dayToDate(d.dueDate) : null } : {}),
      // Whoever hands it over is now the one who "gave" it (and may change it); the new owner 受理s again.
      ...(newOwner ? { ownerId: newOwner.id, createdById: user.sub, createdByName: user.name, acceptedAt: null } : {}),
    },
    select: { title: true, note: true, dueDate: true },
  });

  // Handed to someone new (not to yourself): they hear about it, like a fresh one.
  if (newOwner?.email && newOwner.id !== user.sub) {
    const to = newOwner;
    after(() =>
      notifyTodoAssigned(to, { todoCode, title: updated.title, note: updated.note, dueDate: updated.dueDate ? updated.dueDate.toISOString().slice(0, 10) : null }, user.name)
    );
  }
  return NextResponse.json({ success: true, message: newOwner ? `已改给 ${newOwner.name}` : "已保存" });
}

/** DELETE — remove a to-do (whoever wrote it, Boss, Admin). */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUseTodos(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { todoCode } = await params;
  const todo = await load(todoCode);
  if (!todo) return NextResponse.json({ success: false, message: "找不到这项待办" }, { status: 404 });
  if (!isManager(user) && todo.createdById !== user.sub) return NextResponse.json({ success: false, message: "只有写这项待办的人或 Boss / Admin 可以删" }, { status: 403 });
  await prisma.todo.delete({ where: { id: todo.id } });
  return NextResponse.json({ success: true, message: `已删除：${todo.title}` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
