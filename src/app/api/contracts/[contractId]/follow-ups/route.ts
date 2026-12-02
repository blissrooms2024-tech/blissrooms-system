import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import { dayToDate } from "@/lib/todos";
import { todayMY } from "@/lib/todoText";
import { FOLLOW_UP_LABEL, followUpDue, followUpError, renewalState, type FollowUpStatus } from "@/lib/renewalFollowUp";
import { canFollowUp, FOLLOW_UP_SELECT, followUpSchema, followUpStaff, followUpView, nextOnFor, renewalOpenedFor } from "@/lib/renewalFollowUpServer";

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * GET /api/contracts/[contractId]/follow-ups — 续约跟进 (docs/RULES.md 第 18 条): every
 * follow-up on this contract (newest first), where it stands, and who can be 负责人.
 * Boss / Admin only — the notes are the team's, never the tenant's or the Agent's.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  if (!canFollowUp(user)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  const { contractId } = await params;
  const c = await prisma.contract.findUnique({
    where: { contractCode: contractId },
    select: { id: true, contractCode: true, status: true, expiredDate: true, renewalRequestedAt: true, moveOutNoticeDate: true },
  });
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });

  const [rows, staff, opened] = await Promise.all([
    prisma.renewalFollowUp.findMany({
      where: { contractId: c.id },
      orderBy: [{ createdAt: "desc" }, { followUpCode: "desc" }],
      select: FOLLOW_UP_SELECT,
    }),
    followUpStaff(),
    renewalOpenedFor([c]),
  ]);
  const followUps = rows.map(followUpView);
  const latest = followUps[0] ?? null;
  const today = todayMY();
  return NextResponse.json({
    success: true,
    today,
    me: user.sub,
    contract: { contractCode: c.contractCode, status: c.status, expiredDate: day(c.expiredDate) },
    state: renewalState({ ...c, renewalOpened: opened.has(c.id) }, latest),
    due: followUpDue(latest, today),
    followUps,
    staff,
  });
}

/** POST — record one follow-up (what the tenant said, how, when to follow up next, 负责人). */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  if (!canFollowUp(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以记续约跟进" }, { status: 403 });
  const { contractId } = await params;
  const c = await prisma.contract.findUnique({ where: { contractCode: contractId }, select: { id: true, contractCode: true, status: true } });
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (!["ACTIVE", "EXPIRING"].includes(c.status)) {
    return NextResponse.json({ success: false, message: "只有生效中的合同可以记续约跟进" }, { status: 400 });
  }

  const parsed = followUpSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  const today = todayMY();
  const err = followUpError({ ...d, method: d.method ?? null }, today);
  if (err) return NextResponse.json({ success: false, message: err.zh }, { status: 400 });
  if (d.method === "SYSTEM") return NextResponse.json({ success: false, message: "联系方式不对" }, { status: 400 });

  const staff = await followUpStaff();
  const owner = staff.find((s) => s.id === (d.ownerId || user.sub)) ?? null;
  if (d.ownerId && !owner) return NextResponse.json({ success: false, message: "负责人要是 Boss 或 Admin" }, { status: 400 });

  const status = d.status as FollowUpStatus;
  const row = await prisma.renewalFollowUp.create({
    data: {
      followUpCode: await newId("RF"),
      contractId: c.id,
      status,
      method: d.method || null,
      contactedOn: d.contactedOn ? dayToDate(d.contactedOn) : null,
      nextOn: nextOnFor(status, d.nextOn),
      months: status === "RENEWING" ? (d.months ?? null) : null,
      note: d.note || null,
      ownerId: owner?.id ?? null,
      ownerName: owner?.name ?? null,
      createdById: user.sub,
      createdByName: user.name,
    },
  });
  const next = row.nextOn ? `，${row.nextOn.toISOString().slice(0, 10)} 提醒 ${row.ownerName ?? ""}` : "";
  return NextResponse.json({ success: true, message: `✅ 已记下：${c.contractCode} ${FOLLOW_UP_LABEL[status].zh}${next}`, followUpCode: row.followUpCode });
}

export const POST = withActivity(handlePOST);
