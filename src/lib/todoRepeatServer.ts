import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { notifyMonthlyTodos } from "@/lib/mail";
import { dayToDate } from "@/lib/todos";
import { monthOf, repeatDueDay, repeatDueNow } from "@/lib/todoRepeat";

/** Give out this month's 每月重复 to-dos that haven't been given out yet (all of them, or one repeat
 * by code), and email each owner one list. Runs every morning at 8am before the reminder email, and
 * right after a repeat is made. A month is never given out twice: the repeat remembers the month. */
export async function issueRepeats(today: string, onlyCode?: string) {
  const month = monthOf(today);
  const repeats = await prisma.todoRepeat.findMany({
    where: { active: true, ...(onlyCode ? { repeatCode: onlyCode } : {}) },
    select: { id: true, active: true, repeatCode: true, title: true, note: true, ownerId: true, dayOfMonth: true, startMonth: true, lastMonth: true, meetingCode: true, createdById: true, createdByName: true },
  });

  const issued: { todoCode: string; title: string; dueDate: string; ownerId: string | null }[] = [];
  for (const r of repeats) {
    if (!repeatDueNow(r, today)) continue;
    // Claim the month first, so two runs at once can't both give it out.
    const claimed = await prisma.todoRepeat.updateMany({ where: { id: r.id, OR: [{ lastMonth: null }, { lastMonth: { not: month } }] }, data: { lastMonth: month } });
    if (claimed.count === 0) continue;
    const dueDate = repeatDueDay(month, r.dayOfMonth);
    const todoCode = await newId("TD");
    await prisma.todo.create({
      data: {
        todoCode,
        title: r.title,
        note: r.note,
        ownerId: r.ownerId,
        dueDate: dayToDate(dueDate),
        createdById: r.createdById,
        createdByName: r.createdByName,
        meetingCode: r.meetingCode,
        repeatCode: r.repeatCode,
      },
    });
    issued.push({ todoCode, title: r.title, dueDate, ownerId: r.ownerId });
  }

  const byOwner = new Map<string, typeof issued>();
  for (const i of issued) if (i.ownerId) byOwner.set(i.ownerId, [...(byOwner.get(i.ownerId) ?? []), i]);
  if (byOwner.size) {
    const users = await prisma.user.findMany({ where: { id: { in: [...byOwner.keys()] }, status: "ACTIVE" }, select: { id: true, name: true, email: true } });
    for (const u of users) if (u.email) await notifyMonthlyTodos(u, byOwner.get(u.id)!).catch(() => {});
  }
  return issued;
}
