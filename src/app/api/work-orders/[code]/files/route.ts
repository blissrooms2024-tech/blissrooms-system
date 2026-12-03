import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import type { HistoryEntry } from "@/lib/workOrders";
import { canUseWorkOrders, historyEntry, isOurFile } from "@/lib/workOrderServer";

/** 报修 / 修前 / 修后 videos (SOP 第 5 部分), 报价 and 收据. */
const KINDS = {
  report: { field: "videosReport", zh: "报修视频" },
  before: { field: "videosBefore", zh: "修前视频" },
  after: { field: "videosAfter", zh: "修后视频" },
  quote: { field: "quoteFiles", zh: "报价" },
  receipt: { field: "receiptFiles", zh: "收据 / invoice" },
} as const;
const MAX_FILES = 20;

const schema = z.object({ kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS]), url: z.string().min(1), remove: z.boolean().optional() });

/** POST /api/work-orders/M-2026-0001/files — add (or remove) one uploaded file. The file itself
 * goes up first (…/work-orders/upload), straight to storage; this only notes it on the order. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canUseWorkOrders(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { code } = await params;
  const o = await prisma.workOrder.findUnique({ where: { code } });
  if (!o) return NextResponse.json({ success: false, message: "找不到这张工单" }, { status: 404 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const { kind, url, remove } = parsed.data;
  if (o.status === "CANCELLED") return NextResponse.json({ success: false, message: "这张工单已经取消了" }, { status: 409 });
  if (o.status === "CLOSED" && kind !== "receipt") return NextResponse.json({ success: false, message: "已经结案了" }, { status: 409 });
  if (!isOurFile(url)) return NextResponse.json({ success: false, message: "文件要先上传" }, { status: 400 });

  const { field, zh } = KINDS[kind];
  const list = o[field];
  // An approval counts for the quotes it saw — removing a quote after approval is refused.
  if (remove && kind === "quote" && (o.approvals as unknown[]).length && ["PENDING_PERMIT", "DISPATCHED", "PENDING_CHECK", "REWORK"].includes(o.status)) {
    return NextResponse.json({ success: false, message: "已经批准了，不能删报价" }, { status: 409 });
  }
  if (!remove && list.length >= MAX_FILES) return NextResponse.json({ success: false, message: `最多 ${MAX_FILES} 个` }, { status: 400 });
  const next = remove ? list.filter((u) => u !== url) : list.includes(url) ? list : [...list, url];
  const history: HistoryEntry[] = [...((o.history as unknown as HistoryEntry[]) ?? []), historyEntry(user, `${remove ? "删除" : "上传"}${zh}`)];

  // Taking a video away while checking undoes the ticks that relied on it.
  const checklist = { ...((o.checklist as Record<string, boolean>) ?? {}) };
  if (remove && (kind === "before" || kind === "after") && next.length === 0) checklist.videos = false;
  if (remove && kind === "receipt" && next.length === 0) checklist.receipt = false;

  await prisma.workOrder.update({ where: { code }, data: { [field]: next, history: history as object[], checklist } });
  return NextResponse.json({ success: true, message: `✅ ${zh}已${remove ? "删除" : "上传"}` });
}

export const POST = withActivity(handlePOST);
