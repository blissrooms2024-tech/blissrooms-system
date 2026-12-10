import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { expenseCategoryLabelEn } from "@/lib/config";
import { rangeBounds } from "@/lib/accounting";
import { roomRef, unitRef } from "@/lib/roomRef";
import { myDay } from "@/lib/tenure";
import type { Prisma } from "@/generated/prisma/client";
import {
  expenseSection,
  monthTitle,
  ownerKey,
  ownerUnitIssues,
  paymentBucket,
  PAYMENT_LABEL_EN,
  reportTotals,
  round2,
  type OwnerReportData,
  type OwnerReportLine,
  type OwnerReportRoom,
  type OwnerReportUnit,
} from "@/lib/ownerReport";

/** Who can see 屋主报表: Boss / Admin, and 会计 (look only) — same as the unit 报表 (RULES 第 13 条). */
export const canSeeOwnerReports = (u: { role: string }) => ["BOSS", "ADMIN", "ACCOUNTANT"].includes(u.role);
export const canEditOwnerReports = (u: { role: string }) => ["BOSS", "ADMIN"].includes(u.role);

const unitSelect = {
  id: true,
  propertyCode: true,
  name: true,
  landlord: true,
  managementFeeRate: true,
  status: true,
  info: { select: { unitNo: true, ownerPhone: true, ownerBank: true } },
  building: { select: { name: true, code: true } },
  rooms: {
    select: {
      roomCode: true,
      roomType: true,
      isCarpark: true,
      status: true,
      currentTenant: { select: { name: true } },
    },
    orderBy: { roomCode: "asc" },
  },
} satisfies Prisma.PropertySelect;

type OwnerUnitRow = Prisma.PropertyGetPayload<{ select: typeof unitSelect }>;

export interface OwnerGroup {
  ownerKey: string;
  ownerName: string;
  ownerPhone: string | null;
  ownerBank: string | null;
  units: OwnerUnitRow[];
}

export interface OwnerUnitCheck {
  propertyCode: string;
  name: string;
  unitRef: string | null;
  landlord: string | null;
  issues: string[];
}

const refOf = (u: OwnerUnitRow) =>
  unitRef({ buildingCode: u.building?.code, unitNo: u.info?.unitNo, unitName: u.name });

/**
 * Units managed for an owner: a 屋主名字 or a 管理费 % is set (a unit with only one of them is
 * listed with what's missing). Master-leased units (fixed owner rent) and test / inactive units
 * are not owner-report units.
 */
export async function loadOwnerUnits() {
  const units = await prisma.property.findMany({
    where: {
      OR: [{ landlord: { not: null } }, { managementFeeRate: { not: null } }],
      ownerRentalAmount: null,
      NOT: [{ status: "Inactive" }, { status: "Testing" }],
    },
    select: unitSelect,
    orderBy: { propertyCode: "asc" },
  });
  const groups = new Map<string, OwnerGroup>();
  const checks: OwnerUnitCheck[] = [];
  for (const u of units) {
    const issues = ownerUnitIssues({
      landlord: u.landlord,
      managementFeeRate: u.managementFeeRate ? Number(u.managementFeeRate) : null,
      ownerPhone: u.info?.ownerPhone ?? null,
      unitRef: refOf(u),
    });
    checks.push({ propertyCode: u.propertyCode, name: u.name, unitRef: refOf(u), landlord: u.landlord, issues });
    const key = ownerKey(u.landlord);
    if (!key || !u.managementFeeRate) continue; // can't build a report without both
    const g = groups.get(key) ?? {
      ownerKey: key,
      ownerName: (u.landlord ?? "").trim().replace(/\s+/g, " "),
      ownerPhone: null,
      ownerBank: null,
      units: [],
    };
    // Keep the nicest spelling of the name (not all lower case) when units differ in case.
    const name = (u.landlord ?? "").trim().replace(/\s+/g, " ");
    if (g.ownerName === g.ownerName.toLowerCase() && name !== name.toLowerCase()) g.ownerName = name;
    g.ownerPhone ||= u.info?.ownerPhone?.trim() || null;
    g.ownerBank ||= u.info?.ownerBank?.trim() || null;
    g.units.push(u);
    groups.set(key, g);
  }
  return { groups: [...groups.values()].sort((a, b) => a.ownerName.localeCompare(b.ownerName)), checks };
}

/** How the owner reads the bills we paid for them. */
const BILL_LABEL: Record<string, string> = { WIFI: "Internet", ELECTRIC: "Electricity (TNB)", WATER: "Water" };

const shortMonth = (month: string) => monthTitle(month).slice(0, 3);

/** Build one owner's month from what the system recorded: money received that month (Paid,
 * by paidDate — the same month line as P&L), the units' Expense rows booked to that month. */
export async function buildOwnerReportData(group: OwnerGroup, month: string): Promise<OwnerReportData> {
  const { start, end } = rangeBounds(month, month);
  const highlights: string[] = [];
  const units: OwnerReportUnit[] = [];

  for (const u of group.units) {
    const codes = u.rooms.map((r) => r.roomCode);
    const [payments, expenses, newContracts] = await Promise.all([
      codes.length
        ? prisma.payment.findMany({
            where: { roomCode: { in: codes }, status: "Paid", paidDate: { gte: start, lt: end } },
            select: { paymentCode: true, roomCode: true, tenantName: true, type: true, amountPaid: true, customLabel: true, contractId: true },
            orderBy: { paidDate: "asc" },
          })
        : Promise.resolve([]),
      prisma.expense.findMany({
        where: { propertyId: u.id, periodMonth: month },
        select: { expenseCode: true, category: true, customLabel: true, amount: true, notes: true, room: { select: { roomCode: true } } },
        orderBy: { expenseDate: "asc" },
      }),
      codes.length
        ? prisma.contract.findMany({
            where: { room: { roomCode: { in: codes } }, renewedFromContractId: null, moveInDate: { gte: new Date(start.getTime() - 86_400_000), lt: end } },
            select: { moveInDate: true, room: { select: { roomCode: true } } },
          })
        : Promise.resolve([]),
    ]);

    const title = `${u.building?.name ?? u.name}${u.info?.unitNo ? ` · Unit ${u.info.unitNo}` : ""}`;
    const ref = (roomCode: string, isCarpark: boolean) =>
      roomRef({ roomCode, propertyCode: u.propertyCode, buildingCode: u.building?.code, unitNo: u.info?.unitNo, unitName: u.name, isCarpark }) ?? roomCode;
    const newRooms = new Set(newContracts.filter((c) => myDay(c.moveInDate)?.slice(0, 7) === month).map((c) => c.room.roomCode));

    const rooms: OwnerReportRoom[] = [];
    for (const r of u.rooms) {
      const mine = payments.filter((p) => p.roomCode === r.roomCode);
      const rent = round2(mine.filter((p) => paymentBucket(p.type) === "RENT").reduce((s, p) => s + Number(p.amountPaid), 0));
      // A carpark bay is only a row when it brought in money this month.
      if (r.isCarpark && rent === 0) continue;
      const tenantName = mine.at(-1)?.tenantName ?? (r.status !== "VACANT" ? r.currentTenant?.name ?? null : null);
      const status = rent > 0 ? "RECEIVED" : r.status === "VACANT" ? "VACANT" : "NOT_RECEIVED";
      const code = ref(r.roomCode, r.isCarpark);
      const no = code.slice(-2);
      rooms.push({
        roomCode: r.roomCode,
        roomRef: code,
        label: r.isCarpark ? `Carpark ${no}` : `Room ${Number(no) || no}${r.roomType ? ` · ${r.roomType}` : ""}`,
        tenantName: status === "VACANT" ? null : tenantName,
        status,
        rent,
        isNew: newRooms.has(r.roomCode) || undefined,
      });
    }

    const lines: OwnerReportLine[] = [];
    let n = 0;
    const id = () => `${u.propertyCode}-${++n}`;
    // 其他收入: one line per kind (and per own label for 其他).
    const other = new Map<string, number>();
    for (const p of payments) {
      if (paymentBucket(p.type) !== "OTHER_INCOME") continue;
      const label = p.type === "OTHER" && p.customLabel ? p.customLabel : PAYMENT_LABEL_EN[p.type] ?? p.type;
      other.set(label, round2((other.get(label) ?? 0) + Number(p.amountPaid)));
    }
    for (const [label, amount] of other) lines.push({ id: id(), section: "OTHER_INCOME", label: `${label} (${shortMonth(month)})`, amount });
    // 押金: one line per contract (押金 + 水电押金 + 门卡押金 together).
    const dep = new Map<string, { roomCode: string; tenant: string | null; amount: number }>();
    for (const p of payments) {
      if (paymentBucket(p.type) !== "DEPOSIT") continue;
      const d = dep.get(p.contractId) ?? { roomCode: p.roomCode, tenant: p.tenantName, amount: 0 };
      d.amount = round2(d.amount + Number(p.amountPaid));
      dep.set(p.contractId, d);
    }
    for (const d of dep.values()) {
      const room = rooms.find((r) => r.roomCode === d.roomCode);
      lines.push({ id: id(), section: "DEPOSIT", label: `Received · ${room?.label.split(" · ")[0] ?? d.roomCode}`, note: d.tenant, amount: d.amount });
    }
    // 开销 booked to this unit this month.
    for (const e of expenses) {
      const section = expenseSection(e.category);
      if (!section) continue;
      lines.push({
        id: id(),
        section,
        label: BILL_LABEL[e.category] ?? expenseCategoryLabelEn(e.category, e.customLabel),
        note: e.notes?.trim() || (e.room ? ref(e.room.roomCode, false) : null),
        amount: round2(Number(e.amount)),
        ref: e.expenseCode,
      });
    }

    units.push({ propertyCode: u.propertyCode, title, unitRef: refOf(u), feeRate: Number(u.managementFeeRate ?? 0), rooms, lines });

    const name = u.building?.name ?? u.name;
    for (const r of rooms) {
      if (r.status === "VACANT") highlights.push(`${name} ${r.label.split(" · ")[0]} is vacant.`);
      if (r.status === "NOT_RECEIVED") highlights.push(`${name} ${r.label.split(" · ")[0]}: no rent received this month.`);
      if (r.isNew) highlights.push(`${name} ${r.label.split(" · ")[0]}: new tenant moved in.`);
    }
  }
  return { units, highlights };
}

/** Make (or rebuild) the draft for one owner and month. A confirmed / sent report is left alone. */
export async function upsertDraft(group: OwnerGroup, month: string, by: string) {
  const existing = await prisma.ownerReport.findUnique({ where: { ownerKey_month: { ownerKey: group.ownerKey, month } } });
  if (existing && existing.status !== "DRAFT") return { report: existing, created: false, skipped: true };
  const data = await buildOwnerReportData(group, month);
  const payout = reportTotals(data).payout;
  const owner = { ownerName: group.ownerName, ownerPhone: group.ownerPhone, ownerBank: group.ownerBank };
  if (existing) {
    const report = await prisma.ownerReport.update({
      where: { id: existing.id },
      data: { ...owner, data: data as unknown as Prisma.InputJsonValue, payout, generatedAt: new Date(), generatedBy: by, updatedBy: by },
    });
    return { report, created: false, skipped: false };
  }
  const report = await prisma.ownerReport.create({
    data: {
      reportCode: await newId("OR"),
      ownerKey: group.ownerKey,
      month,
      ...owner,
      data: data as unknown as Prisma.InputJsonValue,
      payout,
      generatedBy: by,
    },
  });
  return { report, created: true, skipped: false };
}

/** The 1st-of-the-month job: a draft for every owner who has none yet for `month`. */
export async function runOwnerReportJob(month: string) {
  const { groups } = await loadOwnerUnits();
  let created = 0;
  for (const g of groups) {
    const has = await prisma.ownerReport.findUnique({ where: { ownerKey_month: { ownerKey: g.ownerKey, month } }, select: { id: true } });
    if (has) continue;
    await upsertDraft(g, month, "系统（每月自动）");
    created++;
  }
  return { month, owners: groups.length, created };
}

export type OwnerReportRow = Awaited<ReturnType<typeof prisma.ownerReport.findFirstOrThrow>>;

export function reportView(r: OwnerReportRow) {
  return {
    reportCode: r.reportCode,
    ownerKey: r.ownerKey,
    ownerName: r.ownerName,
    ownerPhone: r.ownerPhone,
    ownerBank: r.ownerBank,
    month: r.month,
    status: r.status,
    data: r.data as unknown as OwnerReportData,
    payout: Number(r.payout),
    generatedAt: r.generatedAt.toISOString(),
    generatedBy: r.generatedBy,
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: r.updatedBy,
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    confirmedBy: r.confirmedBy,
    sentAt: r.sentAt?.toISOString() ?? null,
    sentBy: r.sentBy,
    transferDate: r.transferDate ? myDay(r.transferDate) : null,
    transferRef: r.transferRef,
  };
}
export type OwnerReportView = ReturnType<typeof reportView>;
