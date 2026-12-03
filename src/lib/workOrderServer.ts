/**
 * 维修工单 — the database side (docs/RULES.md 第 20 条). The rules themselves are in
 * lib/workOrders; this loads what they need and shapes an order for the pages.
 */
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { myDay, todayMY } from "@/lib/tenure";
import { roomRef, unitRef } from "@/lib/roomRef";
import {
  APPROVAL_SETTING_KEY,
  accessRulesOf,
  approvalState,
  followUpDue,
  holidayRegionOf,
  internalTotal,
  isOverdue,
  mustHaveCard,
  parseApprovalSettings,
  permitReminder,
  startDeadline,
  type Approval,
  type ApprovalSettings,
  type CheckFacts,
  type FlowOrder,
  type HistoryEntry,
  type HolidayRegion,
} from "@/lib/workOrders";

/** 师傅资料库 fields. */
export const contractorSchema = z.object({
  name: z.string().trim().min(1),
  idNumber: z.string().trim().nullable().optional(),
  carPlate: z.string().trim().nullable().optional(),
  phone: z.string().trim().nullable().optional(),
  trade: z.string().trim().nullable().optional(),
  notes: z.string().trim().nullable().optional(),
  active: z.boolean().optional(),
});

/** Boss / Admin only (SOP: Yi Xuan runs it, Chloe approves; Claude prepares). */
export const canUseWorkOrders = (u: { role: string } | null | undefined) => !!u && (u.role === "BOSS" || u.role === "ADMIN");

export async function loadApprovalSettings(): Promise<ApprovalSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: APPROVAL_SETTING_KEY } });
  return parseApprovalSettings(row?.value);
}

/** Who approves above the threshold: the people picked in 设定, or every active main-role Boss (Chloe). */
export async function bigApproverIds(s: ApprovalSettings): Promise<string[]> {
  if (s.approverIds.length) return s.approverIds;
  const bosses = await prisma.user.findMany({ where: { role: "BOSS", status: "ACTIVE" }, select: { id: true } });
  return bosses.map((b) => b.id);
}

export async function holidaysFor(region: HolidayRegion): Promise<Map<string, string>> {
  const rows = await prisma.publicHoliday.findMany({ where: { region } });
  return new Map(rows.map((h) => [h.date, h.name]));
}

/** Staff who can be a work order's 负责人. */
export async function assignees() {
  return prisma.user.findMany({ where: { role: { in: ["BOSS", "ADMIN"] }, status: "ACTIVE" }, select: { id: true, name: true }, orderBy: { name: "asc" } });
}

export const ORDER_INCLUDE = {
  property: { select: { id: true, propertyCode: true, name: true, address: true, building: { select: { name: true, code: true, holidayRegion: true, accessRules: true } }, info: { select: { unitNo: true } } } },
  room: { select: { id: true, roomCode: true, isCarpark: true } },
  contractor: true,
} as const;

type LoadedOrder = NonNullable<Awaited<ReturnType<typeof findOrder>>>;
export function findOrder(code: string) {
  return prisma.workOrder.findUnique({ where: { code }, include: ORDER_INCLUDE });
}

const num = (d: { toString(): string } | null | undefined) => (d === null || d === undefined ? null : Number(d));

/** The tenant living in the room now (for the notice and the bill) — never stored on the order. */
export async function currentTenancy(roomId: string | null) {
  if (!roomId) return null;
  return prisma.contract.findFirst({
    where: { roomId, status: { in: ["ACTIVE", "EXPIRING"] } },
    orderBy: { commencementDate: "desc" },
    include: { room: { select: { roomCode: true } }, tenant: { select: { email: true, name: true } } },
  });
}

export function refsOf(o: LoadedOrder) {
  const base = { buildingCode: o.property.building?.code, unitNo: o.property.info?.unitNo, unitName: o.property.name };
  const unit = unitRef(base) ?? o.property.propertyCode;
  const room = o.room ? (roomRef({ ...base, roomCode: o.room.roomCode, propertyCode: o.property.propertyCode, isCarpark: o.room.isCarpark }) ?? o.room.roomCode) : null;
  return { unitRef: unit, roomRef: room ?? `${unit}（整个单位）` };
}

export function flowOrderOf(o: LoadedOrder): FlowOrder {
  return {
    status: o.status,
    urgency: o.urgency,
    workerType: o.workerType,
    contractorId: o.contractorId,
    quoteAmount: num(o.quoteAmount),
    quoteFiles: o.quoteFiles,
    approvals: (o.approvals as unknown as Approval[]) ?? [],
    assigneeId: o.assigneeId,
    permitStatus: o.permitStatus,
    startDate: o.startDate,
    startTime: o.startTime,
    ownerConsentNeeded: o.ownerConsentNeeded,
    ownerConsentAt: o.ownerConsentAt,
    videosAfter: o.videosAfter,
    checklist: (o.checklist as Record<string, boolean>) ?? {},
    actualCost: num(o.actualCost),
  };
}

export function checkFactsOf(o: LoadedOrder): CheckFacts {
  return {
    videosBefore: o.videosBefore.length,
    videosAfter: o.videosAfter.length,
    receiptFiles: o.receiptFiles.length,
    workerType: o.workerType,
    materialCost: num(o.materialCost),
    payer: o.payer,
    tenantCharge: o.tenantCharge,
    billCode: o.billCode,
  };
}

/** A list row: what the list, filters and reminders need. */
export function orderRow(o: LoadedOrder, today = todayMY()) {
  const refs = refsOf(o);
  return {
    code: o.code,
    status: o.status,
    urgency: o.urgency,
    problem: o.problem,
    source: o.source,
    reportedDate: o.reportedDate,
    assigneeId: o.assigneeId,
    assigneeName: o.assigneeName,
    buildingName: o.property.building?.name ?? null,
    buildingCode: o.property.building?.code ?? null,
    propertyCode: o.property.propertyCode,
    roomCode: o.room?.roomCode ?? null,
    roomRef: refs.roomRef,
    unitRef: refs.unitRef,
    workerType: o.workerType,
    contractorName: o.contractor?.name ?? null,
    startDate: o.startDate,
    startTime: o.startTime,
    payer: o.payer,
    quoteAmount: num(o.quoteAmount),
    actualCost: num(o.actualCost),
    ownerConsentNeeded: o.ownerConsentNeeded && !o.ownerConsentAt,
    closedAt: o.closedAt,
    deadline: startDeadline(o.reportedDate, o.urgency),
    overdue: isOverdue(o, today),
    followUpDue: followUpDue(o, today, myDay),
  };
}

/** Everything the order page shows. */
export async function orderDetail(o: LoadedOrder) {
  const today = todayMY();
  const [settings, tenancy] = await Promise.all([loadApprovalSettings(), currentTenancy(o.roomId)]);
  const bigIds = await bigApproverIds(settings);
  const region = holidayRegionOf(o.property.building);
  const holidays = await holidaysFor(region);
  const flow = flowOrderOf(o);
  const labourMinutes = o.workStartedAt && o.workEndedAt ? Math.ceil((o.workEndedAt.getTime() - o.workStartedAt.getTime()) / 60_000) : null;
  return {
    ...orderRow(o, today),
    today,
    requestCode: o.requestCode,
    details: o.details,
    propertyName: o.property.name,
    address: o.property.address,
    tenantCharge: o.tenantCharge,
    billCode: o.billCode,
    ownerConsentNeeded: o.ownerConsentNeeded,
    ownerConsentAt: o.ownerConsentAt,
    ownerConsentNote: o.ownerConsentNote,
    contractor: o.contractor
      ? { id: o.contractor.id, name: o.contractor.name, idNumber: o.contractor.idNumber, carPlate: o.contractor.carPlate, phone: o.contractor.phone, trade: o.contractor.trade }
      : null,
    contractorId: o.contractorId,
    quoteFiles: o.quoteFiles,
    approvals: flow.approvals,
    approval: approvalState(flow, settings, bigIds),
    settings,
    bigApproverIds: bigIds,
    permitStatus: o.permitStatus,
    permit: o.startDate ? permitReminder(o.startDate, today, o.permitStatus) : null,
    estDuration: o.estDuration,
    issues: o.issues,
    method: o.method,
    materialsBy: o.materialsBy,
    parking: o.parking,
    videosReport: o.videosReport,
    videosBefore: o.videosBefore,
    videosAfter: o.videosAfter,
    receiptFiles: o.receiptFiles,
    workStartedAt: o.workStartedAt,
    workEndedAt: o.workEndedAt,
    labourMinutes,
    materialCost: num(o.materialCost),
    internalCost: internalTotal(o.workStartedAt, o.workEndedAt, num(o.materialCost)),
    checklist: flow.checklist,
    checkFacts: checkFactsOf(o),
    paidAt: o.paidAt,
    claimCode: o.claimCode,
    followUpAt: o.followUpAt,
    followUpNote: o.followUpNote,
    cancelReason: o.cancelReason,
    history: (o.history as unknown as HistoryEntry[]) ?? [],
    createdByName: o.createdByName,
    createdAt: o.createdAt,
    building: {
      region,
      accessRules: accessRulesOf(o.property.building),
      mustHaveCard: mustHaveCard(o.property.building?.code),
      holidays: Object.fromEntries([...holidays].filter(([d]) => d >= today)),
    },
    tenancy: tenancy ? { contractCode: tenancy.contractCode, tenantName: tenancy.tenantName } : null,
  };
}

export type WorkOrderDetail = Awaited<ReturnType<typeof orderDetail>>;
export type WorkOrderRow = ReturnType<typeof orderRow>;

export function historyEntry(user: { sub: string; name: string }, action: string, extra: Omit<HistoryEntry, "at" | "byId" | "byName" | "action"> = {}): HistoryEntry {
  return { at: new Date().toISOString(), byId: user.sub, byName: user.name, action, ...extra };
}

/** Stored file links must be ours: an uploaded Blob (read through /api/blob) or a local dev upload. */
export function isOurFile(url: string): boolean {
  if (url.startsWith("/uploads/")) return true;
  const m = url.match(/^\/api\/blob(?:\/media)?\?u=(.+)$/);
  if (!m) return false;
  try {
    return new URL(decodeURIComponent(m[1])).hostname.endsWith(".vercel-storage.com");
  } catch {
    return false;
  }
}
