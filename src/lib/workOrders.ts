/**
 * 维修工单 — docs/RULES.md 第 20 条, from the Bliss Rooms 维修 SOP (3/12/2026).
 * Every rule a work order follows is here, so the list, the order page and the API all agree:
 * the status flow, the approval threshold, the working hours and holidays, the 验收清单, the
 * in-house repair cost, and the overdue / 7-day follow-up reminders. No database in here.
 */
import { addDays, daysBetween, weekdayOf } from "@/lib/todoText";

// ── Status flow ────────────────────────────────────────────────────────────────────────────

/** 新单 → 等批准 → 等 permit → 已派工 → 等验收 → (返工 → 等验收) → 已结案; 取消 from any open one. */
export const WORK_ORDER_STATUSES = ["NEW", "PENDING_APPROVAL", "PENDING_PERMIT", "DISPATCHED", "PENDING_CHECK", "REWORK", "CLOSED", "CANCELLED"] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const STATUS_LABEL: Record<WorkOrderStatus, { zh: string; en: string }> = {
  NEW: { zh: "新单", en: "New" },
  PENDING_APPROVAL: { zh: "等批准", en: "Awaiting approval" },
  PENDING_PERMIT: { zh: "等 permit", en: "Awaiting permit" },
  DISPATCHED: { zh: "已派工", en: "Dispatched" },
  PENDING_CHECK: { zh: "等验收", en: "Awaiting check" },
  REWORK: { zh: "返工", en: "Rework" },
  CLOSED: { zh: "已结案", en: "Closed" },
  CANCELLED: { zh: "已取消", en: "Cancelled" },
};

/** Pill colour (docs/RULES.md 第 15 条): waiting on us = red, waiting on others = amber, done = teal, over = grey. */
export const STATUS_TONE: Record<WorkOrderStatus, "rose" | "amber" | "teal" | "gray"> = {
  NEW: "rose",
  PENDING_APPROVAL: "amber",
  PENDING_PERMIT: "amber",
  DISPATCHED: "amber",
  PENDING_CHECK: "rose",
  REWORK: "amber",
  CLOSED: "teal",
  CANCELLED: "gray",
};

export const OPEN_STATUSES: WorkOrderStatus[] = ["NEW", "PENDING_APPROVAL", "PENDING_PERMIT", "DISPATCHED", "PENDING_CHECK", "REWORK"];
/** Not started yet — these are the ones that can run past the urgency time limit. */
export const NOT_STARTED: WorkOrderStatus[] = ["NEW", "PENDING_APPROVAL", "PENDING_PERMIT"];

export const isOpen = (s: string) => (OPEN_STATUSES as string[]).includes(s);

// ── Choices ────────────────────────────────────────────────────────────────────────────────

export const SOURCES = {
  TENANT: { zh: "Tenant 报修", en: "Tenant report" },
  INSPECTION: { zh: "巡房", en: "Inspection" },
  MOVE_OUT: { zh: "退房检查", en: "Move-out check" },
} as const;
export type Source = keyof typeof SOURCES;

/** SOP 第 3 部分. `startDays`: days after the report date by which work must have started. */
export const URGENCY = {
  1: { zh: "紧急", en: "Emergency", reply: "30 分钟内", start: "当天", startDays: 0 as number | null, examples: "大漏水、全屋没电、门锁坏、电线冒烟、水管爆" },
  2: { zh: "高", en: "High", reply: "2 小时内", start: "48 小时内", startDays: 2 as number | null, examples: "冷气不冷、热水器坏、厕所塞、WiFi 不能用、洗衣机坏" },
  3: { zh: "一般", en: "Normal", reply: "当天", start: "7 天内", startDays: 7 as number | null, examples: "柜子门、抽屉、灯泡、小漏水、墙壁、窗帘" },
  4: { zh: "可等", en: "Can wait", reply: "当天", start: "排入下次巡房", startDays: null as number | null, examples: "外观问题，可以等退房或下次巡房一起做" },
} as const;
export type Urgency = keyof typeof URGENCY;
export const URGENCIES = [1, 2, 3, 4] as const;

export const PAYERS = { COMPANY: { zh: "公司", en: "Company" }, TENANT: { zh: "Tenant", en: "Tenant" } } as const;
export const TENANT_CHARGES = { BILL: { zh: "开账单给 tenant", en: "Bill the tenant" }, DEPOSIT: { zh: "从押金扣", en: "Deduct from deposit" } } as const;
export const PERMIT = { NOT_NEEDED: { zh: "不需要", en: "Not needed" }, APPLIED: { zh: "已申请", en: "Applied" }, APPROVED: { zh: "已批准", en: "Approved" } } as const;
export type PermitStatus = keyof typeof PERMIT;
export const MATERIALS_BY = { COMPANY: { zh: "Bliss Rooms", ms: "Bliss Rooms" }, WORKER: { zh: "师傅", ms: "Tukang" } } as const;

// ── Approval threshold (SOP 第 6 部分) ──────────────────────────────────────────────────────

/** Saved in AppSetting `workOrder.approval`. The amounts are still open (SOP): off by default. */
export interface ApprovalSettings {
  /** Off = whoever handles the order approves any amount. */
  enabled: boolean;
  /** Up to this, the 负责人 approves alone (SOP reference RM300). */
  selfLimit: number;
  /** Above this, at least 2 quotes too (SOP reference RM1,000). */
  twoQuotesAbove: number;
  /** Who approves above selfLimit (Chloe). Empty = every account whose main role is Boss. */
  approverIds: string[];
}
export const APPROVAL_SETTING_KEY = "workOrder.approval";
export const DEFAULT_APPROVAL: ApprovalSettings = { enabled: false, selfLimit: 300, twoQuotesAbove: 1000, approverIds: [] };

export function parseApprovalSettings(raw: string | null | undefined): ApprovalSettings {
  try {
    const v = JSON.parse(raw ?? "{}");
    return {
      enabled: v.enabled === true,
      selfLimit: Number.isFinite(Number(v.selfLimit)) && v.selfLimit !== null ? Number(v.selfLimit) : DEFAULT_APPROVAL.selfLimit,
      twoQuotesAbove: Number.isFinite(Number(v.twoQuotesAbove)) && v.twoQuotesAbove !== null ? Number(v.twoQuotesAbove) : DEFAULT_APPROVAL.twoQuotesAbove,
      approverIds: Array.isArray(v.approverIds) ? v.approverIds.filter((x: unknown) => typeof x === "string") : [],
    };
  } catch {
    return { ...DEFAULT_APPROVAL };
  }
}

export interface Approval {
  userId: string;
  name: string;
  at: string;
  amount: number;
}

/** What a quote of `amount` needs: SELF = the 负责人 (any Boss / Admin when the threshold is off);
 * BIG = the 负责人 and a big-amount approver (Chloe); `minQuotes` quotes uploaded. */
export function approvalNeed(amount: number, s: ApprovalSettings): { level: "SELF" | "BIG"; minQuotes: number } {
  if (!s.enabled || amount <= s.selfLimit) return { level: "SELF", minQuotes: 1 };
  return { level: "BIG", minQuotes: amount > s.twoQuotesAbove ? 2 : 1 };
}

export interface ApprovalOrder {
  workerType: string;
  quoteAmount: number | null;
  quoteFiles: string[];
  approvals: Approval[];
  assigneeId: string;
}

/** Where the approval stands. An approval only counts for the quote it was given for — change the
 * quote and it has to be approved again. */
export function approvalState(o: ApprovalOrder, s: ApprovalSettings, bigApproverIds: string[]) {
  if (o.workerType !== "CONTRACTOR") return { needed: false, done: true, level: "SELF" as const, minQuotes: 0, missing: [] as string[] };
  const amount = o.quoteAmount ?? 0;
  const need = approvalNeed(amount, s);
  const valid = o.approvals.filter((a) => o.quoteAmount !== null && Math.abs(a.amount - amount) < 0.005);
  const missing: string[] = [];
  if (o.quoteAmount === null) missing.push("先填报价");
  if (o.quoteFiles.length < need.minQuotes) missing.push(need.minQuotes > 1 ? `超过 RM${s.twoQuotesAbove} 要至少 ${need.minQuotes} 个报价比价（现在 ${o.quoteFiles.length} 个）` : "上传报价（WhatsApp 截图或照片都可以）");
  if (need.level === "SELF") {
    if (valid.length === 0) missing.push("负责人批准");
  } else {
    if (!valid.some((a) => a.userId === o.assigneeId)) missing.push("负责人批准");
    if (!valid.some((a) => bigApproverIds.includes(a.userId))) missing.push(`超过 RM${s.selfLimit}：要 Chloe 批准`);
  }
  return { needed: true, done: missing.length === 0, level: need.level, minQuotes: need.minQuotes, missing };
}

/** Can this person approve now? Null = yes. */
export function approveError(o: ApprovalOrder, s: ApprovalSettings, bigApproverIds: string[], userId: string): string | null {
  if (o.workerType !== "CONTRACTOR") return "内部维修不用报价和批准";
  if (o.quoteAmount === null) return "先填报价";
  const need = approvalNeed(o.quoteAmount, s);
  if (o.quoteFiles.length < need.minQuotes) return need.minQuotes > 1 ? `超过 RM${s.twoQuotesAbove} 要至少 ${need.minQuotes} 个报价` : "先上传报价";
  if (o.approvals.some((a) => a.userId === userId && Math.abs(a.amount - o.quoteAmount!) < 0.005)) return "你已经批准了这个报价";
  if (need.level === "BIG" && userId !== o.assigneeId && !bigApproverIds.includes(userId)) return `超过 RM${s.selfLimit}：要负责人和 Chloe 批准`;
  return null;
}

// ── Working hours, holidays, permit (SOP 第 7 部分) ─────────────────────────────────────────

export type HolidayRegion = "KL" | "PENANG";
/** 1 World and Golden Triangle 1 follow Penang's public holidays; every other building KL's. */
export const PENANG_BUILDINGS = ["1W", "GT1"];
export function holidayRegionOf(b: { code?: string | null; holidayRegion?: string | null } | null | undefined): HolidayRegion {
  if (b?.holidayRegion === "KL" || b?.holidayRegion === "PENANG") return b.holidayRegion;
  return PENANG_BUILDINGS.includes((b?.code ?? "").toUpperCase()) ? "PENANG" : "KL";
}

/** 进出规定 from the SOP, used when the building has none of its own. */
export const DEFAULT_ACCESS_RULES: Record<string, string> = {
  PXC: "每个 unit 最多 8 张 access card",
  GT1: "一定要有卡才能上去，保安不会帮忙开：先确认 mailbox 里有 access card；停车要先登记车牌",
};
export const GENERAL_ACCESS = "Access card 放在 unit 的 mailbox；没有卡就叫保安 scan lift 上去";
export function accessRulesOf(b: { code?: string | null; accessRules?: string | null } | null | undefined): string {
  return b?.accessRules?.trim() || DEFAULT_ACCESS_RULES[(b?.code ?? "").toUpperCase()] || GENERAL_ACCESS;
}
/** GT1: the guard won't open up — the order must check the mailbox has a card. */
export const mustHaveCard = (code: string | null | undefined) => (code ?? "").toUpperCase() === "GT1";

export const WORK_HOURS = { weekday: { from: "09:00", to: "17:00" }, saturday: { from: "09:00", to: "13:00" } };

/** Can the job start then? Null = yes. `holidays`: date → name for the building's region. */
export function workTimeError(date: string, time: string, holidays: Map<string, string>): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "请选开工日期";
  if (!/^\d{2}:\d{2}$/.test(time)) return "请选开工时间";
  const wd = weekdayOf(date);
  if (wd === 7) return "星期天不能做工";
  const h = holidays.get(date);
  if (h) return `${h}（公共假期）不能做工`;
  const hours = wd === 6 ? WORK_HOURS.saturday : WORK_HOURS.weekday;
  if (time < hours.from || time >= hours.to) return wd === 6 ? "星期六只能 9am–1pm 开工" : "星期一至五只能 9am–5pm 开工";
  return null;
}

/** 开工前 1 天申请 permit: the last day to apply, and a warning when it's already too late. */
export function permitReminder(startDate: string, today: string, permit: string | null): { applyBy: string; late: boolean } {
  const applyBy = addDays(startDate, -1);
  return { applyBy, late: permit !== "APPROVED" && permit !== "NOT_NEEDED" && permit !== "APPLIED" && today > applyBy };
}

// ── Moving between statuses ─────────────────────────────────────────────────────────────────

export interface FlowOrder extends ApprovalOrder {
  status: string;
  urgency: number;
  contractorId: string | null;
  permitStatus: string | null;
  startDate: string | null;
  startTime: string | null;
  ownerConsentNeeded: boolean;
  ownerConsentAt: string | Date | null;
  videosAfter: string[];
  checklist: Record<string, boolean>;
  actualCost: number | null;
}

export interface FlowContext {
  settings: ApprovalSettings;
  bigApproverIds: string[];
  holidays: Map<string, string>;
  /** Extra facts the 验收清单 checks against. */
  check: CheckFacts;
}

/** Can the order move to `to`? Null = yes. Urgency 1 (紧急) may be dispatched straight away —
 * permit and quote are filled in later the same day (SOP 第 3 部分). */
export function moveError(o: FlowOrder, to: WorkOrderStatus, ctx: FlowContext, note?: string): string | null {
  const from = o.status as WorkOrderStatus;
  if (from === to) return "已经是这个状态";
  if (from === "CLOSED" || from === "CANCELLED") return "这张工单已经结束了";
  const emergency = o.urgency === 1;
  const contractor = o.workerType === "CONTRACTOR";
  switch (to) {
    case "PENDING_APPROVAL":
      if (from !== "NEW") return "只有新单可以送批准";
      if (!contractor) return "内部维修不用报价和批准，直接去「等 permit」";
      if (!o.contractorId) return "先选师傅";
      if (o.quoteAmount === null) return "先填报价";
      return null;
    case "PENDING_PERMIT": {
      if (from !== "NEW" && from !== "PENDING_APPROVAL") return "只有新单或等批准的可以去「等 permit」";
      if (contractor) {
        if (!o.contractorId) return "先选师傅";
        const a = approvalState(o, ctx.settings, ctx.bigApproverIds);
        if (!a.done) return `还没批准：${a.missing.join("、")}`;
      }
      return null;
    }
    case "DISPATCHED": {
      if (!emergency && from !== "PENDING_PERMIT") return "要先批准、等 permit，才可以派工";
      if (emergency && !["NEW", "PENDING_APPROVAL", "PENDING_PERMIT"].includes(from)) return "这个状态不能派工";
      if (contractor && !o.contractorId) return "先选师傅";
      if (o.ownerConsentNeeded && !o.ownerConsentAt) return "要先等 owner 同意才可以派工";
      if (emergency) return null;
      if (o.permitStatus !== "APPROVED" && o.permitStatus !== "NOT_NEEDED") return "Permit 还没批准";
      return workTimeError(o.startDate ?? "", o.startTime ?? "", ctx.holidays);
    }
    case "PENDING_CHECK":
      if (from !== "DISPATCHED" && from !== "REWORK") return "派工之后才可以送验收";
      if (o.videosAfter.length === 0) return "先上传修后视频";
      return null;
    case "REWORK":
      if (from !== "PENDING_CHECK") return "验收的时候才可以退回返工";
      if (!note?.trim()) return "写返工的原因（哪一项漏了、哪里做得不好）";
      return null;
    case "CLOSED": {
      if (from !== "PENDING_CHECK") return "验收过了才可以结案";
      if (o.actualCost === null) return "先填实际费用";
      const left = CHECK_ITEMS.filter((c) => !o.checklist[c.key]);
      if (left.length) return `验收清单还有 ${left.length} 项没打勾`;
      const blocked = CHECK_ITEMS.map((c) => checkItemBlocked(c.key, ctx.check)).find(Boolean);
      if (blocked) return blocked;
      return null;
    }
    case "CANCELLED":
      if (!note?.trim()) return "写取消的原因";
      return null;
    default:
      return "不能改成这个状态";
  }
}

/** The next step(s) the order page offers, in order. */
export function nextSteps(o: { status: string; workerType: string; urgency: number }): WorkOrderStatus[] {
  switch (o.status) {
    case "NEW":
      return o.workerType === "CONTRACTOR" ? ["PENDING_APPROVAL", ...(o.urgency === 1 ? (["DISPATCHED"] as const) : [])] : ["PENDING_PERMIT", ...(o.urgency === 1 ? (["DISPATCHED"] as const) : [])];
    case "PENDING_APPROVAL":
      return o.urgency === 1 ? ["PENDING_PERMIT", "DISPATCHED"] : ["PENDING_PERMIT"];
    case "PENDING_PERMIT":
      return ["DISPATCHED"];
    case "DISPATCHED":
    case "REWORK":
      return ["PENDING_CHECK"];
    case "PENDING_CHECK":
      return ["CLOSED", "REWORK"];
    default:
      return [];
  }
}

// ── 验收清单 (SOP 8.4) ──────────────────────────────────────────────────────────────────────

export const CHECK_ITEMS = [
  { key: "videos", zh: "修前和修后视频都有，角度一样" },
  { key: "allItems", zh: "派工单上每一项都拍到了" },
  { key: "tested", zh: "有试用，功能正常" },
  { key: "clean", zh: "现场清理干净" },
  { key: "tenantOk", zh: "Tenant 确认可以用" },
  { key: "receipt", zh: "收据或 invoice 已上传" },
  { key: "doorCode", zh: "临时密码已作废（没用临时密码也打勾）" },
  { key: "tenantBill", zh: "要 tenant 付的已发账单（公司付的也打勾）" },
] as const;
export type CheckKey = (typeof CHECK_ITEMS)[number]["key"];

export interface CheckFacts {
  videosBefore: number;
  videosAfter: number;
  receiptFiles: number;
  workerType: string;
  materialCost: number | null;
  payer: string;
  tenantCharge: string | null;
  billCode: string | null;
}

/** Some items can only be ticked once the system can see it's true. Null = can tick. */
export function checkItemBlocked(key: string, f: CheckFacts): string | null {
  if (key === "videos" && (f.videosBefore === 0 || f.videosAfter === 0)) return "修前、修后视频都要上传";
  if (key === "receipt" && f.receiptFiles === 0 && !(f.workerType === "IN_HOUSE" && !f.materialCost)) return "先上传收据或 invoice";
  if (key === "tenantBill" && f.payer === "TENANT" && !(f.tenantCharge === "DEPOSIT" || (f.tenantCharge === "BILL" && f.billCode))) return "Tenant 付的：先开账单，或标记从押金扣";
  return null;
}

// ── Cost (SOP 第 6 部分) ─────────────────────────────────────────────────────────────────────

export const INTERNAL_FIRST_MINUTES = 30;
export const INTERNAL_FIRST_FEE = 30;
export const INTERNAL_PER_MINUTE = 1;

/** In-house repair (Yi Xuan): RM30 for the first 30 minutes, then RM1 a minute. */
export function internalLabourCost(minutes: number): number {
  if (!(minutes > 0)) return 0;
  const m = Math.ceil(minutes);
  return INTERNAL_FIRST_FEE + Math.max(0, m - INTERNAL_FIRST_MINUTES) * INTERNAL_PER_MINUTE;
}

export function minutesBetween(start: Date | string | null, end: Date | string | null): number | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 60_000) : null;
}

/** In-house: labour from the start/end times + materials. Contractor: what was actually paid. */
export function internalTotal(start: Date | string | null, end: Date | string | null, materialCost: number | null): number | null {
  const m = minutesBetween(start, end);
  if (m === null) return null;
  return internalLabourCost(m) + (materialCost ?? 0);
}

// ── Reminders (SOP 第 10 部分 #10) ───────────────────────────────────────────────────────────

/** Last day work should have started by (SOP 第 3 部分); null = no limit (可等). */
export function startDeadline(reportedDate: string, urgency: number): string | null {
  const days = URGENCY[urgency as Urgency]?.startDays;
  return days === null || days === undefined ? null : addDays(reportedDate, days);
}

/** Past its time limit and still not dispatched. */
export function isOverdue(o: { status: string; reportedDate: string; urgency: number }, today: string): boolean {
  if (!(NOT_STARTED as string[]).includes(o.status)) return false;
  const d = startDeadline(o.reportedDate, o.urgency);
  return d !== null && today > d;
}

export const FOLLOW_UP_DAYS = 7;
/** 结案后第 7 天问 tenant 有没有复发. */
export function followUpDue(o: { status: string; closedAt: string | Date | null; followUpAt: string | Date | null }, today: string, myDay: (d: Date | string) => string | null): boolean {
  if (o.status !== "CLOSED" || !o.closedAt || o.followUpAt) return false;
  const closed = myDay(o.closedAt);
  return !!closed && daysBetween(closed, today) >= FOLLOW_UP_DAYS;
}

/** M-2026-0001: numbered per year. */
export const codePrefix = (year: number | string) => `M-${year}`;

/** History line kept on the order for every step. */
export interface HistoryEntry {
  at: string;
  byId: string;
  byName: string;
  action: string;
  from?: string;
  to?: string;
  note?: string;
}
