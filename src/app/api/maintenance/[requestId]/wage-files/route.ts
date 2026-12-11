import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { isOwnUploadUrl } from "@/lib/claims";
import { notifyBossesRepairOverQuote } from "@/lib/mail";
import { canPayWages, completionGaps, gapsText, MAX_FILES_PER_SLOT, overQuote, receiptsOf, wageFromFiles } from "@/lib/repairWages";
import { wageJobOf } from "@/lib/repairWagesServer";
import { syncMaintenanceExpense } from "@/lib/maintenanceExpense";

const files = z.array(z.string().min(1).refine(isOwnUploadUrl, "文件地址不对")).max(MAX_FILES_PER_SLOT);
const amount = z.union([z.number().positive().max(1_000_000), z.null()]);
const schema = z.object({
  before: files.optional(),
  after: files.optional(),
  quotes: files.optional(),
  receipts: files.optional(),
  quoteAmount: amount.optional(),
  actualAmount: amount.optional(),
  /** 「存好 · 完成（交去审核）」 */
  submit: z.boolean().optional(),
});

/** PATCH — 报销 › 维修工钱 核对 (docs/RULES.md 第 31 条): Admin adds / replaces the photos, 报价单 and
 *  收据 (the repair person's uploads are already there) and the amounts; the wage follows (收据 →
 *  实际金额, only 报价单 → 报价金额). submit = also 完成（交去审核）, once nothing is missing. */
async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canPayWages(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { requestId } = await params;
  const r = await prisma.maintenanceRequest.findUnique({ where: { requestCode: requestId } });
  if (!r) return NextResponse.json({ success: false, message: "找不到这个报修单" }, { status: 404 });
  if (r.costPaidAt) return NextResponse.json({ success: false, message: "已经出过钱了，不能再改" }, { status: 409 });
  if (r.status === "COMPLETED" || r.status === "CANCELLED") {
    return NextResponse.json({ success: false, message: "报修已经结束，要改工钱在报修页按「编辑」" }, { status: 409 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message ?? "资料格式不对" }, { status: 400 });
  const d = parsed.data;

  const before = wageJobOf(r);
  const after = {
    ...before,
    workerBeforePhotos: d.before ?? before.workerBeforePhotos,
    workerAfterPhotos: d.after ?? before.workerAfterPhotos,
    quoteUrls: d.quotes ?? before.quoteUrls,
    // The old single 单据 is folded into the receipts list the first time they're saved here.
    receiptUrls: d.receipts ?? before.receiptUrls,
    invoiceUrl: d.receipts ? null : before.invoiceUrl,
    quoteAmount: d.quoteAmount !== undefined ? d.quoteAmount : before.quoteAmount,
    actualAmount: d.actualAmount !== undefined ? d.actualAmount : before.actualAmount,
  };
  const gaps = completionGaps(after);
  if (d.submit && gaps.length) return NextResponse.json({ success: false, message: `不能完成：${gapsText(gaps)}` }, { status: 400 });

  const wage = r.workerType === "OUTSOURCED" ? wageFromFiles(after) : null;
  await prisma.maintenanceRequest.update({
    where: { requestCode: requestId },
    data: {
      workerBeforePhotos: after.workerBeforePhotos,
      workerAfterPhotos: after.workerAfterPhotos,
      quoteUrls: after.quoteUrls,
      receiptUrls: receiptsOf(after),
      invoiceUrl: after.invoiceUrl,
      quoteAmount: after.quoteAmount,
      actualAmount: after.actualAmount,
      ...(wage ? { cost: wage.amount } : {}),
      ...(d.submit && r.status !== "PENDING_REVIEW" ? { status: "PENDING_REVIEW" } : {}),
    },
  });
  await syncMaintenanceExpense(requestId, user.name);

  // 实际比报价多: recorded as the receipt says, every shareholder told — once for each new figure.
  const over = overQuote(after);
  const changed = after.quoteAmount !== before.quoteAmount || after.actualAmount !== before.actualAmount;
  if (over > 0 && (changed || overQuote(before) === 0)) {
    await notifyBossesRepairOverQuote(
      { requestCode: r.requestCode, roomCode: r.roomCode, title: r.title, worker: r.assignedTo ?? "", quoteAmount: after.quoteAmount!, actualAmount: after.actualAmount! },
      user.name
    ).catch((e) => console.error("[wage-files] over-quote email failed", e));
  }

  const note = over > 0 ? `（实际比报价多 RM${over.toFixed(2)}，已经 email 股东）` : "";
  return NextResponse.json({
    success: true,
    message: d.submit ? `✅ ${requestId} 存好 · 已交去审核${note}` : `✅ ${requestId} 已存${note}${gaps.length ? ` · ${gapsText(gaps)}` : ""}`,
  });
}

export const PATCH = withActivity(handlePATCH);
