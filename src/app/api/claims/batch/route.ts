import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { newId } from "@/lib/id";
import { canApproveClaim, canPayClaim, claimsTotal, isOwnUploadUrl, MAX_CLAIMS_PER_BATCH, oneSubmitter } from "@/lib/claims";
import { approveClaim, once, payClaim, tellOwner } from "@/lib/claimServer";
import { fmtMoney } from "@/lib/format";
import { withActivity } from "@/lib/activity";

const codes = z.array(z.string().min(1)).min(1).max(MAX_CLAIMS_PER_BATCH);

const schema = z.discriminatedUnion("action", [
  /** 一起审批: one person's pending claims, approved together. */
  z.object({ action: z.literal("approve"), claimCodes: codes }),
  /** 按人一起付款: one person's approved claims, paid back in one transfer. */
  z.object({
    action: z.literal("pay"),
    claimCodes: codes,
    paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    paidMethod: z.string().trim().max(20).optional().default(""),
    paidFrom: z.string().trim().max(80).optional().default(""),
    paidRef: z.string().trim().max(80).optional().default(""),
    paidSlip: z.string().optional().default(""),
  }),
]);

function fail(message: string, status = 400) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * POST /api/claims/batch — docs/RULES.md 第 17 条. Each claim is still handled on its own (its
 * own expense, its own P&L month), exactly as if pressed one by one; one that someone else
 * already handled is skipped and listed, the rest go through. The person gets one email.
 */
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return fail("请重新登录", 401);

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("资料格式不对");
  const body = parsed.data;

  const claims = await prisma.expenseClaim.findMany({ where: { claimCode: { in: body.claimCodes } }, orderBy: { claimCode: "asc" } });
  if (claims.length !== new Set(body.claimCodes).size) return fail("有报销找不到了，请刷新", 404);
  if (!oneSubmitter(claims)) return fail("一次只能处理同一个人的报销");
  const by = { sub: user.sub, name: user.name };
  const done: typeof claims = [];
  const skipped: string[] = [];

  if (body.action === "approve") {
    if (!claims.every((c) => canApproveClaim(user, c))) {
      return fail(claims[0].submittedById === user.sub ? "自己的报销要由另一位股东批准" : "只有股东（Boss）可以批准报销", 403);
    }
    const now = new Date();
    for (const c of claims) {
      const ok = c.status === "PENDING" && (await once((tx) => approveClaim(tx, c, by, now)));
      if (ok) done.push(c);
      else skipped.push(c.claimCode);
    }
    if (done.length) after(() => tellOwner(claims[0].submittedById, "approved", done, {}, user.name));
  } else {
    if (!canPayClaim(user)) return fail("只有股东（Boss）可以记录付款", 403);
    const paidAt = new Date(`${body.paidAt}T00:00:00.000Z`);
    if (isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 24 * 3600 * 1000) return fail("付款日期不能是未来");
    if (body.paidSlip && !isOwnUploadUrl(body.paidSlip)) return fail("转账单文件无效，请重新上传");
    const payBatch = claims.length > 1 ? await newId("PB") : null;
    for (const c of claims) {
      const ok = c.status === "APPROVED" && (await once((tx) => payClaim(tx, c, by, { ...body, paidAt, payBatch })));
      if (ok) done.push(c);
      else skipped.push(c.claimCode);
    }
    if (done.length) after(() => tellOwner(claims[0].submittedById, "paid", done, { paidAt: body.paidAt, paidMethod: body.paidMethod }, user.name));
  }

  if (!done.length) return fail("这些报销已经处理过了，请刷新", 409);
  const verb = body.action === "approve" ? "批准" : "记录付款";
  const total = fmtMoney(claimsTotal(done.map((c) => ({ amount: Number(c.amount) }))));
  return NextResponse.json({
    success: true,
    done: done.map((c) => c.claimCode),
    skipped,
    message:
      `✅ 已${verb} ${claims[0].submittedByName} 的 ${done.length} 笔报销，共 ${total}` +
      (skipped.length ? `（${skipped.join("、")} 已经处理过，跳过）` : ""),
  });
}

export const POST = withActivity(handlePOST);
