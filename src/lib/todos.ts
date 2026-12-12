import { prisma } from "@/lib/prisma";
import { needsAccept } from "@/lib/todoAccept";
import type { SessionPayload } from "@/lib/auth/session";
import { MEETING_ROLES, isManager, meetingPeople } from "@/lib/meetings";
import { addDays, todayMY } from "@/lib/todoText";

/** 待办 — who can do what, and the data the page needs.
 *
 *  - Every staff account (Boss, Admin, Agent, Worker) keeps its own list.
 *  - Boss and Admin also see everyone's list, and can give someone a to-do (they get an email).
 *  - Ticking it done: the owner, whoever wrote it, Boss, Admin. Changing what it says or deleting
 *    it: whoever wrote it, Boss, Admin. The owner can change its date (Chloe 9/12/2026).
 *  - A to-do can have no owner yet (待确认): Boss / Admin write it down and decide who later.
 *  - 每月重复 to-dos (TodoRepeat) are given out on the 1st of every month (src/lib/todoRepeatServer.ts).
 *  - Open to-dos that are due today or late are emailed to their owner every morning at 8am.
 */

export const TODO_ROLES = MEETING_ROLES;
export const canUseTodos = (s: Pick<SessionPayload, "role">) => (TODO_ROLES as readonly string[]).includes(s.role);
export { isManager };

/** Staff a to-do can be given to (the same people as in meetings). */
export const todoPeople = meetingPeople;

/** Date-only columns hold UTC midnight of the Malaysian day. */
export const dayToDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

const todoSelect = {
  todoCode: true,
  title: true,
  note: true,
  ownerId: true,
  owner: { select: { name: true, role: true } },
  dueDate: true,
  status: true,
  doneAt: true,
  doneByName: true,
  createdById: true,
  createdByName: true,
  meetingCode: true,
  repeatCode: true,
  acceptedAt: true,
  createdAt: true,
} as const;

type TodoRow = {
  todoCode: string;
  title: string;
  note: string | null;
  ownerId: string | null;
  owner: { name: string; role: string } | null;
  dueDate: Date | null;
  status: string;
  doneAt: Date | null;
  doneByName: string | null;
  createdById: string | null;
  createdByName: string;
  meetingCode: string | null;
  repeatCode: string | null;
  acceptedAt: Date | null;
  createdAt: Date;
};

/** A to-do for the page, with what this person may do to it. */
export function todoView(s: SessionPayload, t: TodoRow) {
  return {
    code: t.todoCode,
    title: t.title,
    note: t.note,
    ownerId: t.ownerId,
    /** null = 待确认 */
    owner: t.owner?.name ?? null,
    ownerRole: (t.owner?.role ?? null) as string | null,
    dueDate: dayOf(t.dueDate),
    status: t.status as "OPEN" | "DONE",
    doneAt: t.doneAt ? t.doneAt.toISOString() : null,
    doneByName: t.doneByName,
    /** Who gave it, when it isn't the owner's own. */
    givenBy: t.createdById === t.ownerId ? null : t.createdByName,
    meetingCode: t.meetingCode,
    /** Given out by a 每月重复 to-do */
    monthly: !!t.repeatCode,
    /** 待受理: someone else gave it and the owner hasn't pressed 受理 yet (第 27 条). */
    toAccept: needsAccept(t),
    /** Only the owner presses 受理. */
    canAccept: needsAccept(t) && t.ownerId === s.sub,
    createdAt: t.createdAt.toISOString(),
    canToggle: isManager(s) || t.ownerId === s.sub || t.createdById === s.sub,
    canEdit: isManager(s) || t.createdById === s.sub,
    /** The owner may move the date of a to-do someone gave them. */
    canEditDate: isManager(s) || t.createdById === s.sub || t.ownerId === s.sub,
  };
}
export type TodoView = ReturnType<typeof todoView>;

/** How far back finished to-dos stay on the list. */
const DONE_DAYS = 14;
const recentlyDone = () => ({ status: "DONE", doneAt: { gte: dayToDate(addDays(todayMY(), -DONE_DAYS)) } });

/** My list: everything open, and what I finished in the last two weeks. */
export async function myTodos(s: SessionPayload) {
  const rows = await prisma.todo.findMany({
    where: { ownerId: s.sub, OR: [{ status: "OPEN" }, recentlyDone()] },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: 500,
    select: todoSelect,
  });
  return rows.map((t) => todoView(s, t));
}

/** Everyone's list (Boss / Admin): open to-dos, and what was finished in the last two weeks. */
export async function teamTodos(s: SessionPayload) {
  if (!isManager(s)) return [];
  const rows = await prisma.todo.findMany({
    where: { OR: [{ status: "OPEN" }, recentlyDone()] },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: 2000,
    select: todoSelect,
  });
  return rows.map((t) => todoView(s, t));
}

/** Open meeting items I handle or follow up — they're to-dos too. */
export async function myMeetingItems(s: SessionPayload) {
  const rows = await prisma.meetingIssue.findMany({
    where: { status: "OPEN", OR: [{ ownerId: s.sub }, { followUpId: s.sub }] },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: 200,
    select: { issueCode: true, title: true, dueDate: true, ownerId: true, meeting: { select: { meetingCode: true, title: true } } },
  });
  return rows.map((i) => ({
    code: i.issueCode,
    title: i.title,
    dueDate: dayOf(i.dueDate),
    as: (i.ownerId === s.sub ? "OWNER" : "FOLLOW_UP") as "OWNER" | "FOLLOW_UP",
    meetingCode: i.meeting.meetingCode,
    meetingTitle: i.meeting.title,
  }));
}
export type MeetingItem = Awaited<ReturnType<typeof myMeetingItems>>[number];

/** For the home page: my open to-dos (and how many are late), and — for Boss / Admin — how many
 * of the team's to-dos are late. The first `peek` of each are listed too, soonest due first, so
 * 今日待办 can open a row without asking the server again. */
export async function todoCounts(viewer: { id: string; role: string }, peek = 10) {
  const today = dayToDate(todayMY());
  const manager = viewer.role === "BOSS" || viewer.role === "ADMIN";
  // 待确认 ones (no owner) are on the 团队 tab, not counted as someone's late work.
  const teamLateWhere = { status: "OPEN", dueDate: { lt: today }, AND: [{ ownerId: { not: null } }, { ownerId: { not: viewer.id } }] };
  const [mine, teamLate, teamLateRows] = await Promise.all([
    prisma.todo.findMany({
      where: { ownerId: viewer.id, status: "OPEN" },
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      select: { todoCode: true, title: true, dueDate: true, ownerId: true, createdById: true, createdByName: true, status: true, acceptedAt: true },
    }),
    manager ? prisma.todo.count({ where: teamLateWhere }) : Promise.resolve(0),
    manager
      ? prisma.todo.findMany({
          where: teamLateWhere,
          orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
          take: peek,
          select: { todoCode: true, title: true, dueDate: true, owner: { select: { name: true } } },
        })
      : Promise.resolve([]),
  ]);
  return {
    count: mine.length,
    overdue: mine.filter((t) => t.dueDate && t.dueDate < today).length,
    teamOverdue: teamLate,
    mine: mine.slice(0, peek).map((t) => ({
      code: t.todoCode,
      title: t.title,
      dueDate: dayOf(t.dueDate),
      givenBy: t.createdById === t.ownerId ? null : t.createdByName,
      toAccept: needsAccept(t),
    })),
    teamLate: teamLateRows.map((t) => ({ code: t.todoCode, title: t.title, dueDate: dayOf(t.dueDate), owner: t.owner?.name ?? "待确认" })),
  };
}

/** 每月重复的待办, for the page: everyone's for Boss / Admin, otherwise the ones that are mine. */
export async function listRepeats(s: SessionPayload) {
  const rows = await prisma.todoRepeat.findMany({
    where: isManager(s) ? {} : { ownerId: s.sub },
    orderBy: [{ active: "desc" }, { dayOfMonth: "asc" }, { createdAt: "asc" }],
    take: 200,
    select: { repeatCode: true, title: true, note: true, ownerId: true, owner: { select: { name: true } }, dayOfMonth: true, startMonth: true, lastMonth: true, active: true, createdByName: true },
  });
  return rows.map((r) => ({
    code: r.repeatCode,
    title: r.title,
    note: r.note,
    ownerId: r.ownerId,
    owner: r.owner?.name ?? null,
    dayOfMonth: r.dayOfMonth,
    startMonth: r.startMonth,
    lastMonth: r.lastMonth,
    active: r.active,
    createdByName: r.createdByName,
    canEdit: isManager(s),
  }));
}
export type RepeatView = Awaited<ReturnType<typeof listRepeats>>[number];
