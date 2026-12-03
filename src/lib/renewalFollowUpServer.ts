import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { dayToDate } from "@/lib/todos";
import { myDay, todayMY } from "@/lib/tenure";
import { isBossUser } from "@/lib/roles";
import { followUpDue, isOpenStatus, OPEN_STATUSES, type FollowUpStatus } from "@/lib/renewalFollowUp";

/** Who works on renewals: Boss and Admin (including an Admin ticked 也是 Boss, docs/RULES.md 第 16 条). */
export const canFollowUp = (u: { role: string; alsoBoss?: boolean | null }) => u.role === "ADMIN" || isBossUser(u);

export const FOLLOW_UP_SELECT = {
  followUpCode: true,
  contractId: true,
  status: true,
  method: true,
  contactedOn: true,
  nextOn: true,
  months: true,
  note: true,
  ownerId: true,
  ownerName: true,
  createdById: true,
  createdByName: true,
  createdAt: true,
} as const;

type Row = {
  followUpCode: string;
  contractId: string;
  status: string;
  method: string | null;
  contactedOn: Date | null;
  nextOn: Date | null;
  months: number | null;
  note: string | null;
  ownerId: string | null;
  ownerName: string | null;
  createdById: string;
  createdByName: string;
  createdAt: Date;
};

const day = (d: Date | null) => myDay(d);

/** A follow-up as the pages get it: days as YYYY-MM-DD, times as ISO. */
export function followUpView(r: Row) {
  return {
    followUpCode: r.followUpCode,
    status: r.status as FollowUpStatus,
    method: r.method,
    contactedOn: day(r.contactedOn),
    nextOn: day(r.nextOn),
    months: r.months,
    note: r.note,
    ownerId: r.ownerId,
    ownerName: r.ownerName,
    createdById: r.createdById,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
  };
}
export type FollowUpView = ReturnType<typeof followUpView>;

/** The newest follow-up of each of these contracts (by Contract.id). */
export async function latestFollowUps(contractIds: string[]): Promise<Map<string, FollowUpView>> {
  const out = new Map<string, FollowUpView>();
  if (!contractIds.length) return out;
  const rows = await prisma.renewalFollowUp.findMany({
    where: { contractId: { in: contractIds } },
    orderBy: [{ createdAt: "desc" }, { followUpCode: "desc" }],
    select: FOLLOW_UP_SELECT,
  });
  for (const r of rows) if (!out.has(r.contractId)) out.set(r.contractId, followUpView(r));
  return out;
}

/** Contracts (by Contract.id) a renewal contract has already been opened for. */
export async function renewalOpenedFor(contracts: { id: string; contractCode: string }[]): Promise<Set<string>> {
  if (!contracts.length) return new Set();
  const renewed = await prisma.contract.findMany({
    where: { renewedFromContractId: { in: contracts.map((c) => c.contractCode) } },
    select: { renewedFromContractId: true },
  });
  const codes = new Set(renewed.map((r) => r.renewedFromContractId));
  return new Set(contracts.filter((c) => codes.has(c.contractCode)).map((c) => c.id));
}

/** Who can be 负责人: everyone who works on renewals. */
export async function followUpStaff() {
  const users = await prisma.user.findMany({
    where: { status: "ACTIVE", OR: [{ role: "ADMIN" }, { role: "BOSS" }] },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return users;
}

/**
 * The tenant answered in the system themself (「我要续约」 or the move-out notice): recorded as a
 * follow-up too, so the newest answer always wins and the 负责人 sees it in the history. The
 * 负责人 of the last follow-up stays on it.
 */
export async function recordTenantAnswer(
  contract: { id: string; status: string },
  tenant: { sub: string; name: string },
  answer: { status: Extract<FollowUpStatus, "RENEWING" | "NOT_RENEWING">; months?: number | null; note: string }
) {
  if (!["ACTIVE", "EXPIRING"].includes(contract.status)) return null;
  const last = await prisma.renewalFollowUp.findFirst({
    where: { contractId: contract.id },
    orderBy: { createdAt: "desc" },
    select: { ownerId: true, ownerName: true },
  });
  return prisma.renewalFollowUp.create({
    data: {
      followUpCode: await newId("RF"),
      contractId: contract.id,
      status: answer.status,
      method: "SYSTEM",
      contactedOn: dayToDate(todayMY()),
      nextOn: null,
      months: answer.months ?? null,
      note: answer.note,
      ownerId: last?.ownerId ?? null,
      ownerName: last?.ownerName ?? null,
      createdById: tenant.sub,
      createdByName: tenant.name,
    },
  });
}

/** Only an open answer keeps a next follow-up day. */
export const nextOnFor = (status: string, nextOn: string | null | undefined) => (isOpenStatus(status) && nextOn ? dayToDate(nextOn) : null);

/** What the follow-up form sends (checked again with followUpError). */
export const followUpSchema = z.object({
  status: z.string(),
  method: z.string().nullish(),
  contactedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  nextOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  months: z.coerce.number().int().nullish(),
  note: z.string().trim().max(2000).nullish(),
  ownerId: z.string().nullish(),
});

/**
 * Follow-ups due today or late (docs/RULES.md 第 18 条): the newest follow-up of a live contract,
 * still waiting on the tenant, whose next follow-up day has come. Contracts that already have a
 * renewal contract open are left out. For 今日待办 and the 负责人's morning email.
 */
export async function dueFollowUps(today: string) {
  const candidates = await prisma.renewalFollowUp.findMany({
    where: { status: { in: [...OPEN_STATUSES] }, nextOn: { lte: dayToDate(today) }, contract: { status: { in: ["ACTIVE", "EXPIRING"] } } },
    select: { contractId: true },
    distinct: ["contractId"],
  });
  const ids = candidates.map((c) => c.contractId);
  if (!ids.length) return [];
  const [latest, contracts] = await Promise.all([
    latestFollowUps(ids),
    prisma.contract.findMany({
      where: { id: { in: ids } },
      select: { id: true, contractCode: true, tenantName: true, expiredDate: true, room: { select: { roomCode: true } } },
    }),
  ]);
  const opened = await renewalOpenedFor(contracts);
  const out: {
    contractCode: string;
    roomCode: string;
    tenantName: string;
    expiredDate: string | null;
    followUp: FollowUpView;
    daysLate: number;
  }[] = [];
  for (const c of contracts) {
    const f = latest.get(c.id);
    const due = f && !opened.has(c.id) ? followUpDue(f, today) : null;
    if (f && due) out.push({ contractCode: c.contractCode, roomCode: c.room.roomCode, tenantName: c.tenantName, expiredDate: myDay(c.expiredDate), followUp: f, daysLate: due.daysLate });
  }
  return out.sort((a, b) => (a.followUp.nextOn ?? "").localeCompare(b.followUp.nextOn ?? "") || a.contractCode.localeCompare(b.contractCode));
}
