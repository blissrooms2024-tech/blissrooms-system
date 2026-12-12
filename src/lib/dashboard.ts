import { prisma } from "@/lib/prisma";
import { todoCounts } from "@/lib/todos";
import { getReports } from "@/lib/reports";
import { getBillReminders, myDay, periodOf } from "@/lib/bills";
import { getCollection } from "@/lib/collection";
import { RULES } from "@/lib/config";
import { stillOwedOnBills } from "@/lib/contractMoney";
import { signStepOf, type SignStep } from "@/lib/signStep";
import { billingOverview, defaultBillingPeriod } from "@/lib/utilityBilling";
import { renewalState } from "@/lib/renewalFollowUp";
import { dueFollowUps, latestFollowUps } from "@/lib/renewalFollowUpServer";

import { canApproveClaims } from "@/lib/claims";

/** Everything the Boss/Admin home page shows, in one call. */

const DAY_MS = 24 * 3600 * 1000;
const OPEN_MAINTENANCE = ["SUBMITTED", "ACKNOWLEDGED", "IN_PROGRESS", "PENDING_REVIEW"] as const;
export const MOVE_IN_AHEAD_DAYS = 30;
const MOVE_IN_LATE_DAYS = 7;
/** 今日待办 opens a row in place, so the first few of each queue come down with the page. */
const TODO_PEEK = RULES.TODO_PEEK;

const daysBetween = (from: Date, to: Date) => Math.round((myDay(to).getTime() - myDay(from).getTime()) / DAY_MS);
/** Date-only columns hold UTC midnight of the Malaysian day. */
const dayStr = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export async function getDashboardData(viewer: { id: string; role: string; roles?: readonly string[] | null }) {
  // 报销 (docs/RULES.md 第 17 条): the shareholders approve and pay — their own claims too — as Boss or Admin.
  const approver = canApproveClaims(viewer);
  const toReviewWhere = approver ? { status: "PENDING" as const } : { id: "-" };
  const toPayWhere = approver ? { status: "APPROVED" as const } : { id: "-" };
  const today = myDay();
  const curP = periodOf(today);
  const year = curP.slice(0, 4);
  // 「60 天内到期」: contracts ending within this many days, counted in days so the label is exact.
  const expiryCutoff = new Date(today.getTime() + RULES.EXPIRING_SOON_DAYS * DAY_MS);
  const expiryHideBefore = new Date(today.getTime() - RULES.RENEWAL_LIST_HIDE_AFTER_DAYS * DAY_MS);

  const [
    reports,
    roomGroups,
    activeTenantRows,
    expiring,
    moveInCandidates,
    openMaintenance,
    bills,
    pendingReview,
    pendingApprove,
    pendingUsers,
    claimGroups,
    activity,
    outstandingBills,
    signing,
    collection,
    propertyCount,
    meterUnits,
    myMeetingIssues,
    todoNums,
    reviewSlips,
    claimsToReview,
    claimsToPay,
    pendingUserRows,
    claimMonthRows,
    purchasesToReview,
  ] = await Promise.all([
    getReports(curP, Number(year)),
    prisma.room.groupBy({ by: ["status", "isCarpark"], _count: true }),
    prisma.contract.findMany({
      where: { status: { in: ["ACTIVE", "EXPIRING"] } },
      select: { tenantId: true, tenantName: true },
    }),
    prisma.contract.findMany({
      where: {
        status: { in: ["ACTIVE", "EXPIRING"] },
        expiredDate: { gte: expiryHideBefore, lte: expiryCutoff },
      },
      select: {
        id: true,
        contractCode: true,
        tenantName: true,
        expiredDate: true,
        moveOutNoticeDate: true,
        renewalRequestedAt: true,
        room: { select: { roomCode: true } },
      },
      orderBy: { expiredDate: "asc" },
    }),
    prisma.contract.findMany({
      where: {
        status: { in: ["PENDING_APPROVE", "PENDING_SIGN", "ACTIVE"] },
        moveForms: { none: { type: "MOVE_IN" } },
        // A renewal is the same tenant staying in the same room — no move-in, no move-in check.
        renewedFromContractId: null,
        OR: [
          { moveInDate: { gte: new Date(today.getTime() - MOVE_IN_LATE_DAYS * DAY_MS), lte: new Date(today.getTime() + MOVE_IN_AHEAD_DAYS * DAY_MS) } },
          {
            moveInDate: null,
            commencementDate: { gte: new Date(today.getTime() - MOVE_IN_LATE_DAYS * DAY_MS), lte: new Date(today.getTime() + MOVE_IN_AHEAD_DAYS * DAY_MS) },
          },
        ],
      },
      select: {
        contractCode: true,
        tenantName: true,
        status: true,
        moveInDate: true,
        commencementDate: true,
        contactNumber: true,
        room: { select: { roomCode: true } },
      },
    }),
    prisma.maintenanceRequest.findMany({
      where: { status: { in: [...OPEN_MAINTENANCE] } },
      select: {
        requestCode: true,
        roomCode: true,
        title: true,
        status: true,
        assignedTo: true,
        createdAt: true,
        updatedAt: true,
        property: { select: { propertyCode: true, name: true } },
        contract: { select: { room: { select: { property: { select: { propertyCode: true, name: true } } } } } },
      },
      orderBy: { createdAt: "asc" },
    }),
    getBillReminders(),
    prisma.payment.count({ where: { status: "PENDING_REVIEW" } }),
    prisma.contract.count({ where: { status: "PENDING_APPROVE" } }),
    prisma.user.count({ where: { status: "PENDING" } }),
    prisma.expenseClaim.groupBy({
      by: ["status"],
      where: { OR: [toReviewWhere, toPayWhere] },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.activityLog.findMany({ orderBy: { createdAt: "desc" }, take: 12 }),
    // Same set as the 未清账单 page, so the number on the home tile matches what it opens.
    // Every unpaid bill — 未清账单 and 逾期账单 below count what's really still owed on them.
    prisma.payment.findMany({
      where: { status: { in: ["PENDING", "PENDING_REVIEW", "REJECTED"] } },
      orderBy: { dueDate: "asc" },
      select: {
        id: true,
        contractId: true,
        paymentCode: true,
        roomCode: true,
        tenantName: true,
        type: true,
        customLabel: true,
        periodMonth: true,
        amountDue: true,
        dueDate: true,
        status: true,
        contract: { select: { contractCode: true } },
      },
    }),
    prisma.contract.findMany({
      where: { status: { in: ["PENDING_APPROVE", "PENDING_SIGN"] } },
      select: {
        contractCode: true,
        tenantName: true,
        agentName: true,
        status: true,
        agentSignature: true,
        tenantSignature: true,
        icFront: true,
        icBack: true,
        createdAt: true,
        approvedAt: true,
        room: { select: { roomCode: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    getCollection(curP),
    prisma.property.count({ where: { OR: [{ status: null }, { status: { not: "Inactive" } }] } }),
    billingOverview(defaultBillingPeriod(today)),
    // 会议记录: open issues this person handles or follows up.
    prisma.meetingIssue.findMany({
      where: { status: "OPEN", OR: [{ ownerId: viewer.id }, { followUpId: viewer.id }] },
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      select: { issueCode: true, title: true, dueDate: true, ownerId: true, meeting: { select: { meetingCode: true, title: true } } },
    }),
    // 待办: mine, and (Boss / Admin) how many of the team's are late.
    todoCounts(viewer, TODO_PEEK),
    // --- The first few of each queue, for 今日待办 ---
    // Slips waiting longest first (paidDate is when the tenant uploaded it).
    prisma.payment.findMany({
      where: { status: "PENDING_REVIEW" },
      orderBy: { paidDate: { sort: "asc", nulls: "last" } },
      take: TODO_PEEK,
      select: { paymentCode: true, roomCode: true, tenantName: true, type: true, customLabel: true, periodMonth: true, amountPaid: true, amountDue: true, paidDate: true },
    }),
    prisma.expenseClaim.findMany({
      where: toReviewWhere,
      orderBy: { createdAt: "asc" },
      take: TODO_PEEK,
      select: { claimCode: true, submittedByName: true, category: true, customLabel: true, amount: true, merchant: true, expenseDate: true },
    }),
    prisma.expenseClaim.findMany({
      where: toPayWhere,
      orderBy: { reviewedAt: { sort: "asc", nulls: "last" } },
      take: TODO_PEEK,
      select: { claimCode: true, submittedByName: true, category: true, customLabel: true, amount: true, merchant: true, expenseDate: true },
    }),
    prisma.user.findMany({
      where: { status: "PENDING" },
      orderBy: { createdAt: "asc" },
      take: TODO_PEEK,
      select: { userCode: true, name: true, role: true, phone: true, createdAt: true },
    }),
    // Boss 首页「本月报销」: this month's claims by receipt date (= the P&L month), shareholders only.
    approver
      ? prisma.expenseClaim.findMany({
          where: { periodMonth: curP, status: { in: ["PENDING", "RETURNED", "APPROVED", "PAID"] } },
          select: { status: true, amount: true, submittedByName: true, property: { select: { name: true, building: { select: { name: true } } } } },
          take: 2000,
        })
      : Promise.resolve([]),
    // 采购等审批 (docs/RULES.md 第 24 条): the shareholders approve, like 报销.
    approver
      ? prisma.purchaseRequest.findMany({
          where: { status: "PENDING" },
          orderBy: { createdAt: "asc" },
          select: { purchaseCode: true, requestedByName: true, title: true, estAmount: true, property: { select: { propertyCode: true } } },
        })
      : Promise.resolve([]),
  ]);

  // 未清账单 / 逾期账单 = what's really still owed (docs/RULES.md 第 5 条), the same as the
  // 未清账单 page: a bill other money already covers isn't counted; a partly covered one counts
  // only what's left. A slip waiting for review still counts as unpaid.
  const owedOnBill = await stillOwedOnBills(outstandingBills);
  const owedOf = (p: (typeof outstandingBills)[number]) => owedOnBill.get(p.id) ?? Number(p.amountDue);
  const unpaid = outstandingBills.filter((p) => p.status === "PENDING_REVIEW" || owedOf(p) > 0);
  const overdueAll = unpaid.filter((p) => p.status !== "PENDING_REVIEW" && p.dueDate && p.dueDate < today);
  const sumOwed = (rows: typeof unpaid) => Math.round(rows.reduce((sum, p) => sum + owedOf(p), 0) * 100) / 100;
  const overdueRows = overdueAll.slice(0, TODO_PEEK);

  // --- Rooms -------------------------------------------------------------------------------
  const blank = () => ({ VACANT: 0, OCCUPIED: 0, RESERVED: 0, MAINTENANCE: 0, STORE: 0 } as Record<string, number>);
  const rc = blank();
  const cc = blank();
  for (const g of roomGroups) (g.isCarpark ? cc : rc)[g.status] = g._count;
  // STORE isn't rentable, so it's left out of the total and the occupancy rate.
  const rentable = (c: Record<string, number>) => c.VACANT + c.OCCUPIED + c.RESERVED + c.MAINTENANCE;
  const tenantKeys = new Set(activeTenantRows.map((r) => r.tenantId ?? `name:${r.tenantName}`));

  const renewedFrom = expiring.length
    ? new Set(
        (
          await prisma.contract.findMany({
            where: { renewedFromContractId: { in: expiring.map((c) => c.contractCode) } },
            select: { renewedFromContractId: true },
          })
        ).map((c) => c.renewedFromContractId)
      )
    : new Set<string | null>();
  // 续约跟进 (docs/RULES.md 第 18 条): the newest follow-up says where each one stands.
  const todayDay = today.toISOString().slice(0, 10);
  const [latestFollowUp, followUpsDue] = await Promise.all([latestFollowUps(expiring.map((c) => c.id)), dueFollowUps(todayDay)]);
  const expiringList = expiring
    .filter((c) => !renewedFrom.has(c.contractCode))
    .map((c) => {
      const f = latestFollowUp.get(c.id) ?? null;
      return {
        contractCode: c.contractCode,
        roomCode: c.room.roomCode,
        tenantName: c.tenantName,
        expiredDate: c.expiredDate!.toISOString().slice(0, 10),
        daysLeft: daysBetween(today, c.expiredDate!),
        state: renewalState(c, f),
        followUpStatus: f?.status ?? null,
      };
    });

  // --- To-do -------------------------------------------------------------------------------
  const moveIns = moveInCandidates
    .map((c) => {
      const d = (c.moveInDate ?? c.commencementDate)!;
      return {
        contractCode: c.contractCode,
        roomCode: c.room.roomCode,
        tenantName: c.tenantName,
        contactNumber: c.contactNumber,
        status: c.status,
        date: d.toISOString().slice(0, 10),
        daysUntil: daysBetween(today, d),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const maintenanceByUnit = new Map<
    string,
    { propertyCode: string; name: string; items: { requestCode: string; roomCode: string; title: string; status: string; assignedTo: string | null; daysOpen: number; daysIdle: number }[] }
  >();
  for (const m of openMaintenance) {
    const p = m.property ?? m.contract?.room.property;
    const key = p?.propertyCode ?? "-";
    if (!maintenanceByUnit.has(key)) maintenanceByUnit.set(key, { propertyCode: key, name: p?.name ?? "", items: [] });
    maintenanceByUnit.get(key)!.items.push({
      requestCode: m.requestCode,
      roomCode: m.roomCode,
      title: m.title,
      status: m.status,
      assignedTo: m.assignedTo,
      daysOpen: daysBetween(m.createdAt, today),
      daysIdle: daysBetween(m.updatedAt, today),
    });
  }
  const maintenance = Array.from(maintenanceByUnit.values()).sort(
    (a, b) => Math.max(...b.items.map((i) => i.daysOpen)) - Math.max(...a.items.map((i) => i.daysOpen))
  );

  const claimRow = (c: (typeof claimsToReview)[number]) => ({
    code: c.claimCode,
    by: c.submittedByName,
    category: c.category as string,
    customLabel: c.customLabel,
    merchant: c.merchant,
    amount: Number(c.amount),
    expenseDate: c.expenseDate.toISOString().slice(0, 10),
  });

  const claimSum = (s: string) => {
    const g = claimGroups.find((x) => x.status === s);
    return { count: g?._count._all ?? 0, amount: Number(g?._sum.amount ?? 0) };
  };

  // --- Contracts waiting to go live --------------------------------------------------------
  const signingList = signing.map((c) => {
    const step: SignStep = signStepOf(c) ?? "APPROVE";
    const since = step === "APPROVE" ? c.createdAt : (c.approvedAt ?? c.createdAt);
    return {
      contractCode: c.contractCode,
      roomCode: c.room.roomCode,
      tenantName: c.tenantName,
      agentName: c.agentName,
      step,
      daysWaiting: Math.max(daysBetween(since, today), 0),
    };
  });

  const countStatus = (...s: string[]) => openMaintenance.filter((m) => s.includes(m.status)).length;

  return {
    today: today.toISOString().slice(0, 10),
    reports,
    collection,
    propertyCount,
    signing: signingList,
    maintenanceStatus: {
      fresh: countStatus("SUBMITTED"),
      working: countStatus("ACKNOWLEDGED", "IN_PROGRESS"),
      toCheck: countStatus("PENDING_REVIEW"),
    },
    outstanding: { count: unpaid.length, amount: sumOwed(unpaid) },
    rooms: {
      total: rentable(rc),
      occupied: rc.OCCUPIED,
      vacant: rc.VACANT,
      reserved: rc.RESERVED,
      maintenance: rc.MAINTENANCE,
      store: rc.STORE,
      occupancyRate: rentable(rc) ? rc.OCCUPIED / rentable(rc) : 0,
      carparks: { total: rentable(cc), vacant: cc.VACANT, occupied: cc.OCCUPIED },
      tenants: tenantKeys.size,
      expiring: expiringList,
    },
    todo: {
      renewalFollowUps: followUpsDue,
      pendingReview,
      pendingApprove,
      pendingUsers,
      overdueBills: { count: overdueAll.length, amount: sumOwed(overdueAll) },
      moveIns,
      maintenance,
      maintenanceCount: openMaintenance.length,
      maintenanceToClose: openMaintenance.filter((m) => m.status === "PENDING_REVIEW").length,
      bills,
      // Units with meters whose last month hasn't been billed yet (抄表开单).
      meterBilling: {
        period: defaultBillingPeriod(today),
        units: meterUnits.filter((u) => !u.run && !u.startsLater).map((u) => ({ propertyCode: u.propertyCode, name: u.name })),
      },
      meetingIssues: {
        count: myMeetingIssues.length,
        overdue: myMeetingIssues.filter((i) => i.dueDate && i.dueDate < today).length,
        items: myMeetingIssues.slice(0, TODO_PEEK).map((i) => ({
          code: i.issueCode,
          title: i.title,
          dueDate: dayStr(i.dueDate),
          mine: i.ownerId === viewer.id,
          meetingCode: i.meeting.meetingCode,
          meetingTitle: i.meeting.title,
        })),
      },
      todos: todoNums,
      // The first few of each queue, for 今日待办.
      reviewSlips: reviewSlips.map((p) => ({
        code: p.paymentCode,
        roomCode: p.roomCode,
        tenantName: p.tenantName,
        type: p.type as string,
        customLabel: p.customLabel,
        periodMonth: p.periodMonth,
        amount: Number(p.amountPaid) || Number(p.amountDue),
        uploadedAt: p.paidDate && !isNaN(p.paidDate.getTime()) ? p.paidDate.toISOString() : null,
      })),
      overdueList: overdueRows.map((p) => ({
        code: p.paymentCode,
        contractCode: p.contract.contractCode,
        roomCode: p.roomCode,
        tenantName: p.tenantName,
        type: p.type as string,
        customLabel: p.customLabel,
        periodMonth: p.periodMonth,
        amount: owedOf(p),
        rejected: p.status === "REJECTED",
        daysLate: daysBetween(p.dueDate!, today),
      })),
      pendingUserList: pendingUserRows.map((u) => ({
        userCode: u.userCode,
        name: u.name,
        role: u.role as string,
        phone: u.phone,
        // The Malaysian day they signed up on.
        createdAt: myDay(u.createdAt).toISOString().slice(0, 10),
      })),
    },
    claims: {
      pending: claimSum("PENDING"),
      toPay: claimSum("APPROVED"),
      pendingList: claimsToReview.map(claimRow),
      toPayList: claimsToPay.map(claimRow),
      month: approver ? claimMonthSummary(curP, claimMonthRows) : null,
    },
    purchases: {
      pending: { count: purchasesToReview.length, amount: purchasesToReview.reduce((n, p) => n + Number(p.estAmount), 0) },
      pendingList: purchasesToReview.slice(0, TODO_PEEK).map((p) => ({
        code: p.purchaseCode,
        by: p.requestedByName,
        title: p.title,
        propertyCode: p.property?.propertyCode ?? null,
        amount: Number(p.estAmount),
      })),
    },
    activity: activity.map((a) => ({
      id: a.id,
      at: a.createdAt.toISOString(),
      userName: a.userName,
      role: a.role,
      method: a.method,
      area: a.area,
      target: a.target,
      summary: a.summary,
    })),
  };
}

export type DashboardData = Awaited<ReturnType<typeof getDashboardData>>;

/** 本月报销 on the Boss home page: approved + paid (what's in this month's P&L), what's still
 * waiting, and who / which building it went to. */
function claimMonthSummary(
  month: string,
  rows: { status: string; amount: unknown; submittedByName: string; property: { name: string; building: { name: string } | null } | null }[]
) {
  const cents = (v: unknown) => Math.round(Number(v) * 100);
  let booked = 0;
  let waiting = 0;
  let count = 0;
  const byPerson = new Map<string, number>();
  const byBuilding = new Map<string, number>();
  for (const r of rows) {
    const c = cents(r.amount);
    if (r.status === "APPROVED" || r.status === "PAID") {
      booked += c;
      count++;
      byPerson.set(r.submittedByName, (byPerson.get(r.submittedByName) ?? 0) + c);
      const b = r.property ? (r.property.building?.name ?? r.property.name) : "公司开销";
      byBuilding.set(b, (byBuilding.get(b) ?? 0) + c);
    } else waiting += c;
  }
  const list = (m: Map<string, number>) =>
    [...m].map(([name, c]) => ({ name, amount: c / 100 })).sort((a, b) => b.amount - a.amount);
  return { month, total: booked / 100, count, waiting: waiting / 100, byPerson: list(byPerson), byBuilding: list(byBuilding) };
}
