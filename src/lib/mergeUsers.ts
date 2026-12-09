import { prisma } from "@/lib/prisma";
import { normaliseRoles, rolesOf } from "@/lib/roles";

/**
 * 合并账号 — one person ended up with two accounts (e.g. an old Worker login and their main
 * login). Everything that belongs to the old one moves to the main one: their work (维修工作 and
 * the pay worked out from it), 报销, 待办, 会议, 续约跟进, and — if any — contracts, bills and
 * commission. The main account gets the old one's identities, and its bank details where it has
 * none. The old account itself stays, empty, until Admin decides to remove or disable it.
 * What was done by whom (活动记录) isn't rewritten: it stays as it happened.
 *
 * Each move is [model, id field, name field?]: the name next to an id is changed with it, so
 * lists show the main account's name.
 */
const MOVES: { model: string; label: string; id: string; name?: string }[] = [
  { model: "maintenanceRequest", label: "维修工作（Worker 的工作和薪水）", id: "assignedWorkerId", name: "assignedTo" },
  { model: "maintenanceRequest", label: "报修（当租客报的）", id: "tenantId", name: "tenantName" },
  { model: "expenseClaim", label: "报销（报销人）", id: "submittedById", name: "submittedByName" },
  { model: "expenseClaim", label: "报销（代报的人）", id: "createdById", name: "createdByName" },
  { model: "expenseClaim", label: "报销（审批人）", id: "reviewedById", name: "reviewedByName" },
  { model: "expenseClaim", label: "报销（付款人）", id: "paidById", name: "paidByName" },
  { model: "todo", label: "待办（负责）", id: "ownerId" },
  { model: "todo", label: "待办（开的人）", id: "createdById", name: "createdByName" },
  { model: "todoRepeat", label: "每月重复的待办（负责）", id: "ownerId" },
  { model: "todoRepeat", label: "每月重复的待办（开的人）", id: "createdById", name: "createdByName" },
  { model: "meeting", label: "会议（开的人）", id: "createdById", name: "createdByName" },
  { model: "meetingNote", label: "会议记录", id: "authorId" },
  { model: "meetingIssue", label: "会议事项（负责）", id: "ownerId", name: "ownerName" },
  { model: "meetingIssue", label: "会议事项（跟进）", id: "followUpId" },
  { model: "meetingIssue", label: "会议事项（开的人）", id: "createdById", name: "createdByName" },
  { model: "renewalFollowUp", label: "续约跟进（负责人）", id: "ownerId", name: "ownerName" },
  { model: "renewalFollowUp", label: "续约跟进（记的人）", id: "createdById", name: "createdByName" },
  { model: "contractAmendment", label: "合同修改（开的人）", id: "createdById", name: "createdByName" },
  { model: "contract", label: "合同（租客）", id: "tenantId" },
  { model: "contract", label: "合同（负责 Agent）", id: "agentId" },
  { model: "commission", label: "Agent 佣金", id: "agentId" },
  { model: "room", label: "房间（现在的租客）", id: "currentTenantId" },
  { model: "moveInOutForm", label: "Move-in / Move-out 表", id: "tenantId" },
  { model: "payment", label: "账单", id: "tenantId" },
  { model: "voucher", label: "代金券", id: "tenantId" },
];

type Counter = { count(a: unknown): Promise<number>; updateMany(a: unknown): Promise<{ count: number }> };
const table = (model: string) => (prisma as unknown as Record<string, Counter>)[model];

const BANK = ["bankName", "bankAccountName", "bankAccountNumber"] as const;

export type MergePlan = {
  from: { userCode: string; name: string; email: string; roles: string[] };
  into: { userCode: string; name: string; email: string; roles: string[] };
  /** What moves, only the non-zero ones. */
  moves: { label: string; count: number }[];
  /** 会议: meetings both accounts are in — the old account's seat there stays where it is. */
  meetingsBoth: number;
  meetingsMoved: number;
  rolesAfter: string[];
  /** Bank details copied over (the main account had none). */
  bankCopied: string[];
  nothingToMove: boolean;
};

async function load(userCode: string) {
  return prisma.user.findUnique({ where: { userCode } });
}

export async function mergePlan(fromCode: string, intoCode: string): Promise<{ error: string } | { plan: MergePlan }> {
  if (fromCode === intoCode) return { error: "两个是同一个账号" };
  const [from, into] = await Promise.all([load(fromCode), load(intoCode)]);
  if (!from) return { error: "找不到旧账号" };
  if (!into) return { error: "找不到要合并过去的账号" };

  const moves: MergePlan["moves"] = [];
  for (const m of MOVES) {
    const count = await table(m.model).count({ where: { [m.id]: from.id } });
    if (count) moves.push({ label: m.label, count });
  }
  const [seats, both] = await Promise.all([
    prisma.meetingAttendee.findMany({ where: { userId: from.id }, select: { meetingId: true } }),
    prisma.meetingAttendee.count({ where: { userId: into.id, meeting: { attendees: { some: { userId: from.id } } } } }),
  ]);
  const meetingsMoved = seats.length - both;
  const rolesAfter = normaliseRoles([...rolesOf(into), ...rolesOf(from)], into.role)!.roles;
  const bankCopied = BANK.filter((k) => !into[k] && from[k]);

  return {
    plan: {
      from: { userCode: from.userCode, name: from.name, email: from.email, roles: rolesOf(from) },
      into: { userCode: into.userCode, name: into.name, email: into.email, roles: rolesOf(into) },
      moves,
      meetingsBoth: both,
      meetingsMoved,
      rolesAfter,
      bankCopied: [...bankCopied],
      nothingToMove: !moves.length && !meetingsMoved,
    },
  };
}

/** Does the move. Each step goes through Prisma, so 活动记录 can 恢复 it (docs/RULES.md 第 11 条). */
export async function mergeUsers(fromCode: string, intoCode: string): Promise<{ error: string } | { plan: MergePlan }> {
  const res = await mergePlan(fromCode, intoCode);
  if ("error" in res) return res;
  const [from, into] = await Promise.all([load(fromCode), load(intoCode)]);
  if (!from || !into) return { error: "找不到账号" };

  for (const m of MOVES) {
    const t = table(m.model);
    if (m.name) {
      // The old name next to the old id becomes the main account's name.
      await t.updateMany({ where: { [m.id]: from.id, [m.name]: from.name }, data: { [m.id]: into.id, [m.name]: into.name } });
    }
    await t.updateMany({ where: { [m.id]: from.id }, data: { [m.id]: into.id } });
  }
  // A meeting seat can't be there twice: only where the main account isn't in that meeting yet.
  const already = await prisma.meetingAttendee.findMany({ where: { userId: into.id }, select: { meetingId: true } });
  await prisma.meetingAttendee.updateMany({
    where: { userId: from.id, meetingId: { notIn: already.map((a) => a.meetingId) } },
    data: { userId: into.id },
  });

  const ids = normaliseRoles([...rolesOf(into), ...rolesOf(from)], into.role)!;
  const bank: Record<string, string> = {};
  for (const k of BANK) if (!into[k] && from[k]) bank[k] = from[k]!;
  await prisma.user.update({
    where: { id: into.id },
    data: {
      roles: ids.roles,
      alsoBoss: ids.role === "ADMIN" && ids.roles.includes("BOSS"),
      alsoAgent: ids.role === "ADMIN" && ids.roles.includes("AGENT"),
      ...bank,
    },
  });
  return res;
}
