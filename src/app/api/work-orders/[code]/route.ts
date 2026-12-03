import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { todayMY } from "@/lib/tenure";
import { CHECK_ITEMS, checkItemBlocked, holidayRegionOf, PERMIT, SOURCES, STATUS_LABEL, workTimeError, type HistoryEntry, type WorkOrderStatus } from "@/lib/workOrders";
import { assignees, canUseWorkOrders, checkFactsOf, findOrder, historyEntry, holidaysFor, orderDetail } from "@/lib/workOrderServer";

type Ctx = { params: Promise<{ code: string }> };

/** GET /api/work-orders/M-2026-0001 — the whole order for its page. */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { code } = await params;
  const o = await findOrder(code);
  if (!o) return NextResponse.json({ success: false, message: "找不到这张工单" }, { status: 404 });
  const [order, people] = await Promise.all([orderDetail(o), assignees()]);
  return NextResponse.json({ success: true, order, people });
}

const money = z.union([z.coerce.number().min(0), z.null()]);
const schema = z.object({
  problem: z.string().trim().min(1).optional(),
  details: z.string().trim().nullable().optional(),
  source: z.enum(Object.keys(SOURCES) as [keyof typeof SOURCES]).optional(),
  reportedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  urgency: z.coerce.number().int().min(1).max(4).optional(),
  assigneeId: z.string().trim().min(1).optional(),
  payer: z.enum(["COMPANY", "TENANT"]).optional(),
  tenantCharge: z.enum(["BILL", "DEPOSIT"]).nullable().optional(),
  ownerConsentNeeded: z.boolean().optional(),
  /** Owner said yes: their answer (who, how). */
  ownerConsent: z.string().trim().min(1).optional(),
  workerType: z.enum(["IN_HOUSE", "CONTRACTOR"]).optional(),
  contractorId: z.string().trim().nullable().optional(),
  quoteAmount: money.optional(),
  permitStatus: z.enum(Object.keys(PERMIT) as [keyof typeof PERMIT]).nullable().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  estDuration: z.string().trim().nullable().optional(),
  issues: z.array(z.string().trim()).max(20).optional(),
  method: z.string().trim().nullable().optional(),
  materialsBy: z.enum(["COMPANY", "WORKER"]).nullable().optional(),
  parking: z.string().trim().nullable().optional(),
  workStartedAt: z.string().datetime({ offset: true }).nullable().optional(),
  workEndedAt: z.string().datetime({ offset: true }).nullable().optional(),
  materialCost: money.optional(),
  actualCost: money.optional(),
  checklist: z.record(z.string(), z.boolean()).optional(),
  /** 结案后第 7 天跟进 tenant: what they said. */
  followUpNote: z.string().trim().min(1).optional(),
});

const LOCKED_WHEN_CLOSED = "这张工单已经结案，只可以记跟进";

/** PATCH /api/work-orders/M-2026-0001 — change what the order says. Status moves go through
 * …/status; approving through …/approve; files through …/files. */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { code } = await params;
  const o = await findOrder(code);
  if (!o) return NextResponse.json({ success: false, message: "找不到这张工单" }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  const keys = Object.keys(d) as (keyof typeof d)[];
  if (!keys.length) return NextResponse.json({ success: false, message: "没有要改的" }, { status: 400 });

  if (o.status === "CANCELLED") return NextResponse.json({ success: false, message: "这张工单已经取消了" }, { status: 409 });
  if (o.status === "CLOSED" && keys.some((k) => k !== "followUpNote")) return NextResponse.json({ success: false, message: LOCKED_WHEN_CLOSED }, { status: 409 });
  if (d.followUpNote !== undefined && o.status !== "CLOSED") return NextResponse.json({ success: false, message: "结案之后才跟进 tenant" }, { status: 400 });

  const data: Record<string, unknown> = {};
  const history: HistoryEntry[] = [];
  const set = <K extends keyof typeof d>(k: K, v: unknown = d[k]) => {
    if (d[k] !== undefined) data[k] = v;
  };

  set("problem");
  set("details");
  set("source");
  set("urgency");
  set("estDuration");
  set("method");
  set("materialsBy");
  set("parking");
  set("issues", d.issues?.filter(Boolean));
  if (d.reportedDate !== undefined) {
    if (d.reportedDate > todayMY()) return NextResponse.json({ success: false, message: "报修日期不能是还没到的日子" }, { status: 400 });
    data.reportedDate = d.reportedDate;
  }
  if (d.urgency !== undefined && d.urgency !== o.urgency) history.push(historyEntry(user, `紧急程度 ${o.urgency} → ${d.urgency}`));

  // 负责人: one per order; Chloe takes over when Yi Xuan is away (SOP 第 2 部分).
  if (d.assigneeId !== undefined && d.assigneeId !== o.assigneeId) {
    const a = await prisma.user.findFirst({ where: { id: d.assigneeId, role: { in: ["BOSS", "ADMIN"] }, status: "ACTIVE" }, select: { id: true, name: true } });
    if (!a) return NextResponse.json({ success: false, message: "负责人要是 Boss / Admin" }, { status: 400 });
    data.assigneeId = a.id;
    data.assigneeName = a.name;
    history.push(historyEntry(user, `负责人 ${o.assigneeName} → ${a.name}`));
  }

  // Who pays is decided before the work starts (SOP step 2).
  if (d.payer !== undefined && d.payer !== o.payer) {
    if (o.billCode) return NextResponse.json({ success: false, message: "已经开了账单给 tenant，不能改谁付钱" }, { status: 409 });
    data.payer = d.payer;
    if (d.payer === "COMPANY") data.tenantCharge = null;
    history.push(historyEntry(user, `谁付钱：${d.payer === "TENANT" ? "Tenant" : "公司"}`));
  }
  if (d.tenantCharge !== undefined) {
    if ((d.payer ?? o.payer) !== "TENANT") return NextResponse.json({ success: false, message: "公司付的单不用选" }, { status: 400 });
    if (o.billCode && d.tenantCharge !== "BILL") return NextResponse.json({ success: false, message: "已经开了账单给 tenant" }, { status: 409 });
    if (d.tenantCharge === "BILL" && !o.billCode && d.tenantCharge !== o.tenantCharge) {
      // Choosing 开账单 happens through …/bill-tenant, which opens the bill.
      return NextResponse.json({ success: false, message: "按「开账单给 tenant」开账单" }, { status: 400 });
    }
    data.tenantCharge = d.tenantCharge;
    if (d.tenantCharge === "DEPOSIT" && o.tenantCharge !== "DEPOSIT") history.push(historyEntry(user, "标记：从 tenant 押金扣"));
  }

  if (d.ownerConsentNeeded !== undefined && d.ownerConsentNeeded !== o.ownerConsentNeeded) {
    data.ownerConsentNeeded = d.ownerConsentNeeded;
    if (!d.ownerConsentNeeded) {
      data.ownerConsentAt = null;
      data.ownerConsentNote = null;
    }
    history.push(historyEntry(user, d.ownerConsentNeeded ? "标记：需要 owner 同意" : "取消「需要 owner 同意」"));
  }
  if (d.ownerConsent !== undefined) {
    if (!(d.ownerConsentNeeded ?? o.ownerConsentNeeded)) return NextResponse.json({ success: false, message: "这张单没有标记需要 owner 同意" }, { status: 400 });
    data.ownerConsentAt = new Date();
    data.ownerConsentNote = d.ownerConsent;
    history.push(historyEntry(user, "Owner 同意了", { note: d.ownerConsent }));
  }

  // 内部或外判
  const workerType = d.workerType ?? o.workerType;
  if (d.workerType !== undefined && d.workerType !== o.workerType) {
    if (!["NEW", "PENDING_APPROVAL", "PENDING_PERMIT"].includes(o.status)) return NextResponse.json({ success: false, message: "派工之后不能改内部 / 外判" }, { status: 409 });
    data.workerType = d.workerType;
    if (d.workerType === "IN_HOUSE") data.contractorId = null;
    history.push(historyEntry(user, d.workerType === "IN_HOUSE" ? "改成内部维修" : "改成外判"));
  }
  if (d.contractorId !== undefined && d.contractorId !== o.contractorId) {
    if (workerType !== "CONTRACTOR" && d.contractorId) return NextResponse.json({ success: false, message: "内部维修不用选师傅" }, { status: 400 });
    if (d.contractorId) {
      const c = await prisma.contractor.findUnique({ where: { id: d.contractorId } });
      if (!c) return NextResponse.json({ success: false, message: "找不到这个师傅" }, { status: 400 });
      history.push(historyEntry(user, `师傅：${c.name}`));
    }
    data.contractorId = d.contractorId || null;
  }

  // 报价: changing it after approval means approving again (SOP 第 6 部分).
  if (d.quoteAmount !== undefined) {
    const before = o.quoteAmount === null ? null : Number(o.quoteAmount);
    if (d.quoteAmount !== before) {
      data.quoteAmount = d.quoteAmount;
      history.push(historyEntry(user, `报价 ${before === null ? "—" : `RM${before.toFixed(2)}`} → ${d.quoteAmount === null ? "—" : `RM${d.quoteAmount.toFixed(2)}`}`));
      if (o.status === "PENDING_PERMIT" && workerType === "CONTRACTOR") {
        data.status = "PENDING_APPROVAL";
        history.push(historyEntry(user, "报价改了，要重新批准", { from: o.status, to: "PENDING_APPROVAL" }));
      }
    }
  }

  if (d.permitStatus !== undefined && d.permitStatus !== o.permitStatus) {
    data.permitStatus = d.permitStatus;
    history.push(historyEntry(user, `Permit：${d.permitStatus ? PERMIT[d.permitStatus].zh : "未申请"}`));
  }

  // 开工日期 / 时间: no Sundays, the building's public holidays, or outside working hours.
  if (d.startDate !== undefined || d.startTime !== undefined) {
    const date = d.startDate !== undefined ? d.startDate : o.startDate;
    const time = d.startTime !== undefined ? d.startTime : o.startTime;
    if (date && time) {
      const err = workTimeError(date, time, await holidaysFor(holidayRegionOf(o.property.building)));
      if (err) return NextResponse.json({ success: false, message: err }, { status: 400 });
    }
    data.startDate = date;
    data.startTime = time;
    if (date !== o.startDate || time !== o.startTime) history.push(historyEntry(user, `开工时间：${date ?? "—"} ${time ?? ""}`.trim()));
  }

  // 内部维修 start / end and materials.
  const ws = d.workStartedAt !== undefined ? (d.workStartedAt ? new Date(d.workStartedAt) : null) : o.workStartedAt;
  const we = d.workEndedAt !== undefined ? (d.workEndedAt ? new Date(d.workEndedAt) : null) : o.workEndedAt;
  if (ws && we && we <= ws) return NextResponse.json({ success: false, message: "结束时间要在开始时间之后" }, { status: 400 });
  if (d.workStartedAt !== undefined) data.workStartedAt = ws;
  if (d.workEndedAt !== undefined) data.workEndedAt = we;
  set("materialCost");
  if (d.actualCost !== undefined) {
    if (o.paidAt) return NextResponse.json({ success: false, message: "已经付款了，不能改实际费用" }, { status: 409 });
    data.actualCost = d.actualCost;
  }

  // 验收清单: only while checking; some items only once the system can see they're true.
  if (d.checklist !== undefined) {
    if (o.status !== "PENDING_CHECK") return NextResponse.json({ success: false, message: "等验收的时候才打勾" }, { status: 400 });
    const facts = checkFactsOf(o);
    const next: Record<string, boolean> = { ...((o.checklist as Record<string, boolean>) ?? {}) };
    for (const [k, v] of Object.entries(d.checklist)) {
      if (!CHECK_ITEMS.some((c) => c.key === k)) continue;
      if (v) {
        const why = checkItemBlocked(k, facts);
        if (why) return NextResponse.json({ success: false, message: why }, { status: 400 });
      }
      next[k] = v;
    }
    data.checklist = next;
  }

  if (d.followUpNote !== undefined) {
    data.followUpAt = new Date();
    data.followUpNote = d.followUpNote;
    history.push(historyEntry(user, "7 天跟进 tenant", { note: d.followUpNote }));
  }

  if (history.length) data.history = [...((o.history as unknown as HistoryEntry[]) ?? []), ...history] as object[];
  await prisma.workOrder.update({ where: { code }, data });
  const moved = data.status ? `（状态改回「${STATUS_LABEL[data.status as WorkOrderStatus].zh}」）` : "";
  return NextResponse.json({ success: true, message: `✅ 工单 ${code} 已更新${moved}` });
}

/** DELETE — remove an order opened by mistake (10 秒内可撤回, 活动记录可恢复). Not once it's paid. */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { code } = await params;
  const o = await prisma.workOrder.findUnique({ where: { code } });
  if (!o) return NextResponse.json({ success: false, message: "找不到这张工单" }, { status: 404 });
  if (o.paidAt) return NextResponse.json({ success: false, message: "已经付款的工单不能删" }, { status: 409 });
  if (o.billCode) return NextResponse.json({ success: false, message: "已经开了账单给 tenant，不能删（先取消那张账单）" }, { status: 409 });
  await prisma.workOrder.delete({ where: { code } });
  return NextResponse.json({ success: true, message: `✅ 工单 ${code} 已删除` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
