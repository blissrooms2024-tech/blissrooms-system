import { NextRequest, NextResponse } from "next/server";
import { syncMaintenanceExpense } from "@/lib/maintenanceExpense";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { uploadDataUrl } from "@/lib/storage";
import { notifyTenantMaintenanceUpdated, notifyTenantMaintenanceNoteAdded } from "@/lib/mail";
import { withActivity } from "@/lib/activity";
import { locateMaintenance } from "@/lib/maintenanceServer";
import { assigneeLabel } from "@/lib/technicians";
import { completionGaps, gapsText, wageFromFiles } from "@/lib/repairWages";
import { wageJobOf } from "@/lib/repairWagesServer";

const schema = z.object({
  title: z.string().trim().min(1).optional(),
  description: z.string().trim().optional(),
  status: z.enum(["ACKNOWLEDGED", "IN_PROGRESS", "PENDING_REVIEW", "COMPLETED", "CANCELLED"]).optional(),
  assignedTo: z.string().trim().optional(),
  adminNote: z.string().trim().optional(),
  workerType: z.enum(["IN_HOUSE", "OUTSOURCED"]).optional(),
  assignedWorkerId: z.string().trim().optional(),
  /** 外包 from 维修工名单 (docs/RULES.md 第 25 条): the contractor, and who under it ("" = the
   * contractor itself). The name saved in `assignedTo` is built from these. */
  contractorCode: z.string().trim().optional(),
  contractorMemberCode: z.string().trim().optional(),
  invoiceDataUrl: z.string().min(1).optional(),
  cost: z.coerce.number().optional(),
  /** Move it to another room / the whole unit / the common area (docs/RULES.md 第 21 条). */
  location: z.object({ propertyCode: z.string().trim().min(1), room: z.string().trim().default("") }).optional(),
});

/** Admin-only: move a request through its status flow, assign a worker (in-house account or
 * outsourced contractor name), and record the cost once it's done — either an in-house wage or
 * an outsourced invoice. Every field is independently optional so Admin can e.g. just assign a
 * worker without also changing status, or just record cost when finalizing. */
async function handlePATCH(
  req: NextRequest,
  { params }: { params: Promise<{ requestId: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以更新报修单" }, { status: 403 });
  }

  const { requestId } = await params;
  const reqRow = await prisma.maintenanceRequest.findUnique({
    where: { requestCode: requestId },
    include: { contract: { select: { contractCode: true, room: { select: { propertyId: true } } } } },
  });
  if (!reqRow) return NextResponse.json({ success: false, message: "找不到这个报修单" }, { status: 404 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  }
  const d = parsed.data;

  // Once a job's cost has actually been paid out, the Expense it booked is already fixed in
  // the books — silently changing the figure here would leave that Expense wrong with no
  // trace. Correcting a mistake at that point means editing the Expense directly, not this.
  if (d.cost !== undefined && reqRow.costPaidAt) {
    return NextResponse.json({ success: false, message: "已经出过钱了, 不能再改费用 (会跟已登记的支出对不上)" }, { status: 409 });
  }

  let place: Awaited<ReturnType<typeof locateMaintenance>> | null = null;
  if (d.location) {
    place = await locateMaintenance(d.location.propertyCode, d.location.room);
    if ("error" in place) return NextResponse.json({ success: false, message: place.error }, { status: 400 });
  }
  const moveTo =
    place && !("error" in place)
      ? { propertyId: place.propertyId, roomId: place.roomId, roomCode: place.roomCode, area: place.area, contractId: place.contractId, tenantId: place.tenantId, tenantName: place.tenantName }
      : null;

  // 外包 picked from 维修工名单: check the worker really is under that contractor, and save the
  // name with it so the job still reads right if the contractor later leaves the list.
  let outsourced: { contractorId: string | null; contractorMemberId: string | null; assignedTo?: string } | null = null;
  if (d.contractorCode !== undefined) {
    if (!d.contractorCode) {
      outsourced = { contractorId: null, contractorMemberId: null };
    } else {
      const c = await prisma.repairContractor.findUnique({ where: { contractorCode: d.contractorCode }, include: { members: true } });
      if (!c) return NextResponse.json({ success: false, message: "维修工名单里找不到这个 Contractor" }, { status: 400 });
      const m = d.contractorMemberCode ? c.members.find((x) => x.memberCode === d.contractorMemberCode) : null;
      if (d.contractorMemberCode && !m) {
        return NextResponse.json({ success: false, message: `这个人不在 ${c.name} 下面` }, { status: 400 });
      }
      outsourced = { contractorId: c.id, contractorMemberId: m?.id ?? null, assignedTo: assigneeLabel(c.name, m?.name) };
    }
  } else if (d.workerType === "IN_HOUSE") {
    outsourced = { contractorId: null, contractorMemberId: null };
  }

  // 完成之前要齐 (docs/RULES.md 第 31 条): 「完成（交去审核）」, or closing a job that skipped that step.
  // Jobs already 完成 / 审核通过 before this rule don't need anything added.
  const workerType = d.workerType ?? reqRow.workerType;
  const finishing =
    (d.status === "PENDING_REVIEW" && reqRow.status !== "PENDING_REVIEW" && reqRow.status !== "COMPLETED") ||
    (d.status === "COMPLETED" && reqRow.status !== "PENDING_REVIEW" && reqRow.status !== "COMPLETED");
  const job = wageJobOf({ ...reqRow, workerType });
  if (finishing) {
    const gaps = completionGaps(job);
    if (gaps.length) {
      return NextResponse.json({ success: false, message: `不能完成：${gapsText(gaps)}${workerType === "OUTSOURCED" ? "（发上传链接给师傅，或去 报销 › 维修工钱 自己上传）" : ""}` }, { status: 400 });
    }
  }
  // 外包 wage = the receipt's actual amount, else the quotation's (filled in 报销 › 维修工钱).
  const fromFiles = workerType === "OUTSOURCED" && d.cost === undefined && (d.status === "PENDING_REVIEW" || d.status === "COMPLETED") ? wageFromFiles(job) : null;

  let invoiceUrl: string | undefined;
  if (d.invoiceDataUrl) {
    try {
      invoiceUrl = await uploadDataUrl(d.invoiceDataUrl, `${reqRow.contractId ?? reqRow.roomCode}_INVOICE_${reqRow.requestCode}_${Date.now()}.jpg`);
    } catch (e) {
      return NextResponse.json(
        { success: false, message: "单据上传失败: " + (e instanceof Error ? e.message : String(e)) },
        { status: 500 }
      );
    }
  }

  await prisma.maintenanceRequest.update({
    where: { requestCode: requestId },
    data: {
      ...(d.title !== undefined ? { title: d.title } : {}),
      ...(d.description !== undefined ? { description: d.description } : {}),
      ...(d.status ? { status: d.status, resolvedAt: d.status === "COMPLETED" ? new Date() : reqRow.resolvedAt } : {}),
      ...(d.assignedTo !== undefined ? { assignedTo: d.assignedTo } : {}),
      ...(d.adminNote !== undefined ? { adminNote: d.adminNote } : {}),
      ...(d.workerType !== undefined ? { workerType: d.workerType } : {}),
      ...(d.assignedWorkerId !== undefined ? { assignedWorkerId: d.assignedWorkerId || null } : {}),
      ...(invoiceUrl ? { invoiceUrl } : {}),
      ...(d.cost !== undefined ? { cost: d.cost } : fromFiles ? { cost: fromFiles.amount } : {}),
      // The 师傅上传链接 stops working once the job is closed (docs/RULES.md 第 31 条).
      ...(d.status === "COMPLETED" || d.status === "CANCELLED" ? { uploadToken: null } : {}),
      ...(moveTo ?? {}),
      ...(outsourced ?? {}),
    },
  });

  // The job's cost is booked as a MAINTENANCE expense once it's done (like an approved 报销), and
  // follows any change until it's paid out (lib/maintenanceExpense, docs/RULES.md 第 21 条).
  const expenseWarning = await syncMaintenanceExpense(reqRow.requestCode, user.name);

  if (reqRow.tenantId && (d.status || (d.adminNote !== undefined && d.adminNote && d.adminNote !== reqRow.adminNote))) {
    const tenant = await prisma.user.findUnique({ where: { id: reqRow.tenantId } });
    if (tenant) {
      const info = { requestCode: reqRow.requestCode, contractCode: reqRow.contract?.contractCode ?? "", roomCode: reqRow.roomCode, title: reqRow.title, status: d.status ?? reqRow.status };
      if (d.status) {
        await notifyTenantMaintenanceUpdated(tenant, info, user.name);
      } else {
        await notifyTenantMaintenanceNoteAdded(tenant, info, d.adminNote!, user.name);
      }
    }
  }

  return NextResponse.json({ success: true, message: `✅ 报修单已更新${expenseWarning}` });
}

/** Admin-only: remove a maintenance request outright (e.g. a duplicate or test entry). If the
 * job's cost was already paid out, the Expense it booked is left untouched — same convention
 * as deleting a Payment record elsewhere in the app, which never un-books anything either. */
async function handleDELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ requestId: string }> }
) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ success: false, message: "只有 Admin 可以删除报修单" }, { status: 403 });
  }

  const { requestId } = await params;
  const reqRow = await prisma.maintenanceRequest.findUnique({ where: { requestCode: requestId } });
  if (!reqRow) return NextResponse.json({ success: false, message: "找不到这个报修单" }, { status: 404 });

  await prisma.maintenanceRequest.delete({ where: { requestCode: requestId } });
  // Its expense goes too, unless the worker was already paid.
  if (!reqRow.costPaidAt) await syncMaintenanceExpense(requestId, user.name);

  return NextResponse.json({ success: true, message: `✅ 报修单 ${requestId} 已删除` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
