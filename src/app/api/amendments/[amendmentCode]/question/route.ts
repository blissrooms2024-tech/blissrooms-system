import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { fmtDateTimeMY } from "@/lib/format";
import { OPEN_AMENDMENT } from "@/lib/amendments";
import { notifyAdminsAmendmentQuestion } from "@/lib/mail";

const schema = z.object({ question: z.string().trim().min(1).max(1000) });

/** POST /api/amendments/[amendmentCode]/question — the tenant asks about it instead of signing;
 * every question is kept with its time, and Admins get an email. They can still sign later. */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ amendmentCode: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const { amendmentCode } = await params;
  const a = await prisma.contractAmendment.findUnique({ where: { amendmentCode }, include: { contract: { include: { room: { select: { roomCode: true } } } } } });
  if (!a) return NextResponse.json({ success: false, message: "找不到这份合同修改" }, { status: 404 });
  if (a.contract.tenantId !== user.sub) return NextResponse.json({ success: false, message: "只有这张合同的租客可以问" }, { status: 403 });
  if (!OPEN_AMENDMENT.includes(a.status)) return NextResponse.json({ success: false, message: "这份合同修改已经签了或取消了" }, { status: 409 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "请写你的问题 / Please type your question" }, { status: 400 });

  const now = new Date();
  const line = `[${fmtDateTimeMY(now)}] ${parsed.data.question}`;
  await prisma.contractAmendment.update({
    where: { id: a.id },
    data: { status: "QUESTION", question: a.question ? `${a.question}\n${line}` : line, questionAt: now },
  });
  const c = a.contract;
  await notifyAdminsAmendmentQuestion(
    { amendmentCode: a.amendmentCode, contractCode: c.contractCode, roomCode: c.room.roomCode, tenantName: c.tenantName, title: a.title, details: a.details },
    parsed.data.question,
    user.name
  );
  return NextResponse.json({ success: true, message: "✅ 已经送出，公司会联络你。 / Sent — we'll get back to you." });
}

export const POST = withActivity(handlePOST);
