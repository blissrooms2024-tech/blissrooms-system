import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import { isOwnUploadUrl } from "@/lib/claims";
import {
  canApprovePurchases,
  canDeletePurchase,
  canEditPurchase,
  canRecordBought,
  canUsePurchases,
  MAX_PURCHASE_RECEIPTS,
  overBudget,
  statusAfterEdit,
  type PurchaseStatus,
} from "@/lib/purchases";
import {
  day,
  dayToDate,
  purchaseFields,
  resolvePurchasePlace,
} from "@/lib/purchaseInput";
import {
  purchaseExpenseFields,
  purchaseInclude,
  tellApprovers,
  tellOverBudget,
  tellRequester,
  withHistory,
} from "@/lib/purchaseServer";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  /** 退回修改: back to the person who asked, to fix and send again (same code). */
  z.object({
    action: z.literal("return"),
    reason: z.string().trim().min(1).max(300),
  }),
  z.object({
    action: z.literal("reject"),
    reason: z.string().trim().min(1).max(300),
  }),
  /** Bought: what was really paid, where, when, with the receipts → books the expense. */
  z.object({
    action: z.literal("bought"),
    amount: z.coerce.number().positive().max(1_000_000),
    purchaseDate: day,
    merchant: z.string().trim().max(80).default(""),
    receiptNo: z.string().trim().max(40).default(""),
    paidFrom: z.string().trim().max(80).default(""),
    receipts: z.array(z.string().min(1)).min(1).max(MAX_PURCHASE_RECEIPTS),
  }),
  /** Boss taking a mistaken 已买 back: the booked expense goes, it's 已批准·待买 again. */
  z.object({ action: z.literal("unbuy") }),
  purchaseFields.extend({ action: z.literal("edit") }),
]);

type Ctx = { params: Promise<{ purchaseCode: string }> };

function fail(message: string, status = 400) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * One purchase (docs/RULES.md 第 24 条). Every change is a conditional update on the status it
 * started from, so two people pressing at once can't both succeed; each step is in the purchase's
 * history and the activity log.
 */
async function handlePATCH(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUsePurchases(user)) return fail("没有权限", 403);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const missing = parsed.error.issues[0]?.path[0];
    return fail(
      missing === "reason"
        ? "请写原因"
        : missing === "receipts"
          ? "请至少上传一张单据照片"
          : (parsed.error.issues[0]?.message ?? "资料格式不对"),
    );
  }
  const body = parsed.data;
  const { purchaseCode } = await params;
  const p = await prisma.purchaseRequest.findUnique({
    where: { purchaseCode },
    include: purchaseInclude,
  });
  if (!p) return fail("找不到这个采购", 404);
  const status = p.status as PurchaseStatus;
  const by = { sub: user.sub, name: user.name };
  const now = new Date();

  if (
    body.action === "approve" ||
    body.action === "return" ||
    body.action === "reject"
  ) {
    if (!canApprovePurchases(user))
      return fail("只有股东（Boss 身份）可以审批采购", 403);
    const from: PurchaseStatus[] =
      body.action === "reject" ? ["PENDING", "RETURNED"] : ["PENDING"];
    const to: PurchaseStatus =
      body.action === "approve"
        ? "APPROVED"
        : body.action === "return"
          ? "RETURNED"
          : "REJECTED";
    const reason = body.action === "approve" ? null : body.reason;
    const updated = await prisma.purchaseRequest.updateMany({
      where: { id: p.id, status: { in: from } },
      data: {
        status: to,
        reviewedById: user.sub,
        reviewedByName: user.name,
        reviewedAt: now,
        rejectReason: reason,
        history: withHistory(p, {
          by: user.name,
          action: body.action,
          ...(reason
            ? { reason }
            : p.requestedById === user.sub
              ? { reason: "自批" }
              : {}),
        }),
      },
    });
    if (updated.count !== 1) return fail("这个采购已经处理过了", 409);
    after(() =>
      tellRequester(
        p,
        body.action === "approve"
          ? "approved"
          : body.action === "return"
            ? "returned"
            : "rejected",
        reason,
        by,
      ),
    );
    const msg = {
      approve: `✅ 已批准采购 ${purchaseCode}：${p.title}`,
      return: `已退回 ${purchaseCode}，等申请人修改`,
      reject: `已拒绝采购 ${purchaseCode}`,
    };
    return NextResponse.json({ success: true, message: msg[body.action] });
  }

  if (body.action === "bought") {
    if (!canRecordBought(user))
      return fail("只有采购员、Boss、Admin 可以记录已买", 403);
    if (status !== "APPROVED")
      return fail(
        status === "BOUGHT" ? "这个已经记录买了" : "要先批准才能买",
        409,
      );
    const purchaseDate = dayToDate(body.purchaseDate)!;
    if (purchaseDate.getTime() > Date.now() + 24 * 3600 * 1000)
      return fail("单据日期不能是未来");
    if (body.receipts.some((u) => !isOwnUploadUrl(u)))
      return fail("单据文件无效，请重新上传");
    let expenseCode = "";
    const ok = await prisma
      .$transaction(async (tx) => {
        const updated = await tx.purchaseRequest.updateMany({
          where: { id: p.id, status: "APPROVED" },
          data: {
            status: "BOUGHT",
            amount: body.amount,
            purchaseDate,
            merchant: body.merchant || null,
            receiptNo: body.receiptNo || null,
            paidFrom: body.paidFrom || null,
            receipts: body.receipts,
            boughtById: user.sub,
            boughtByName: user.name,
            history: withHistory(p, { by: user.name, action: "bought" }),
          },
        });
        if (updated.count !== 1) throw new Error("ALREADY_HANDLED");
        const fresh = await tx.purchaseRequest.findUniqueOrThrow({
          where: { id: p.id },
        });
        expenseCode = await newId("EX", tx);
        const expense = await tx.expense.create({
          data: {
            expenseCode,
            ...purchaseExpenseFields(fresh),
            recordedBy: user.name,
          },
        });
        await tx.purchaseRequest.update({
          where: { id: p.id },
          data: { expenseId: expense.id },
        });
        return true;
      })
      .catch((e: Error) =>
        e.message === "ALREADY_HANDLED" ? false : Promise.reject(e),
      );
    if (!ok) return fail("这个采购已经处理过了", 409);
    const over = overBudget(Number(p.estAmount), body.amount);
    if (over > 0) after(() => tellOverBudget(p, body.amount, by));
    return NextResponse.json({
      success: true,
      message: `✅ ${purchaseCode} 已买 RM${body.amount.toFixed(2)}，已记入支出 ${expenseCode}${over > 0 ? `（比预算多 RM${over.toFixed(2)}，已通知 Boss）` : ""}`,
    });
  }

  if (body.action === "unbuy") {
    if (!canApprovePurchases(user))
      return fail("只有股东（Boss 身份）可以撤销已买", 403);
    if (status !== "BOUGHT") return fail("这个采购还没买", 409);
    const ok = await prisma
      .$transaction(async (tx) => {
        const updated = await tx.purchaseRequest.updateMany({
          where: { id: p.id, status: "BOUGHT" },
          data: {
            status: "APPROVED",
            expenseId: null,
            amount: null,
            purchaseDate: null,
            merchant: null,
            receiptNo: null,
            paidFrom: null,
            receipts: [],
            boughtById: null,
            boughtByName: null,
            history: withHistory(p, { by: user.name, action: "unbuy" }),
          },
        });
        if (updated.count !== 1) throw new Error("ALREADY_HANDLED");
        if (p.expenseId)
          await tx.expense.deleteMany({ where: { id: p.expenseId } });
        return true;
      })
      .catch((e: Error) =>
        e.message === "ALREADY_HANDLED" ? false : Promise.reject(e),
      );
    if (!ok) return fail("这个采购已经处理过了", 409);
    return NextResponse.json({
      success: true,
      message: `已撤销 ${purchaseCode} 的已买，支出${p.expense ? ` ${p.expense.expenseCode}` : ""} 已删除`,
    });
  }

  // edit
  if (!canEditPurchase(user, { requestedById: p.requestedById, status })) {
    return fail(
      status === "BOUGHT"
        ? "已经买了，不能改"
        : status === "REJECTED"
          ? "已拒绝的不能改，请重新申请"
          : "批准了之后只有 Boss / Admin 可以改",
      403,
    );
  }
  const place = await resolvePurchasePlace(body);
  if (typeof place === "string") return fail(place);
  const next = statusAfterEdit(status, Number(p.estAmount), body.estAmount);
  const backToPending = next === "PENDING" && status !== "PENDING";
  const updated = await prisma.purchaseRequest.updateMany({
    where: { id: p.id, status },
    data: {
      ...place,
      title: body.title,
      details: body.details || null,
      category: body.category,
      estAmount: body.estAmount,
      neededBy: dayToDate(body.neededBy),
      status: next,
      ...(backToPending
        ? { reviewedById: null, reviewedByName: null, reviewedAt: null }
        : {}),
      history: withHistory(p, {
        by: user.name,
        action: backToPending ? "resubmit" : "edit",
      }),
    },
  });
  if (updated.count !== 1)
    return fail("这个采购刚刚被别人处理了，请重新打开", 409);
  if (backToPending) {
    const fresh = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: p.id },
      include: purchaseInclude,
    });
    after(() => tellApprovers(fresh, true, user.name));
  }
  return NextResponse.json({
    success: true,
    message: backToPending
      ? `已改好 ${purchaseCode}，重新等 Boss 审批`
      : `已保存 ${purchaseCode}`,
  });
}

/** DELETE — anything not bought yet (the person who asked, Boss, Admin); 10 秒内可撤回. */
async function handleDELETE(_req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user || !canUsePurchases(user)) return fail("没有权限", 403);
  const { purchaseCode } = await params;
  const p = await prisma.purchaseRequest.findUnique({
    where: { purchaseCode },
  });
  if (!p) return fail("找不到这个采购", 404);
  if (
    !canDeletePurchase(user, {
      requestedById: p.requestedById,
      status: p.status as PurchaseStatus,
    })
  ) {
    return fail(
      p.status === "BOUGHT"
        ? "已经买了（有支出），要 Boss 先撤销已买"
        : "只有申请人或 Boss / Admin 可以删",
      403,
    );
  }
  const deleted = await prisma.purchaseRequest.deleteMany({
    where: { id: p.id, status: { not: "BOUGHT" } },
  });
  if (deleted.count !== 1) return fail("这个采购刚刚被记录买了，不能删", 409);
  return NextResponse.json({
    success: true,
    message: `已删除采购 ${purchaseCode}：${p.title}`,
  });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
