import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { dayToDate } from "@/lib/todos";
import { todayMY } from "@/lib/todoText";
import { FOLLOW_UP_LABEL, followUpError, type FollowUpStatus } from "@/lib/renewalFollowUp";
import { canFollowUp, followUpSchema, followUpStaff, nextOnFor } from "@/lib/renewalFollowUpServer";

async function load(code: string) {
  return prisma.renewalFollowUp.findUnique({
    where: { followUpCode: code },
    select: { id: true, followUpCode: true, method: true, contactedOn: true, contract: { select: { contractCode: true } } },
  });
}

/** The tenant's own answer in the system is their word, kept as it was: to correct it, record a
 * new follow-up — the newest one decides (docs/RULES.md 第 18 条). */
const TENANT_OWN = "这是租客自己在系统登记的，不能改或删；要更正就再记一条新的跟进";

/** PATCH /api/follow-ups/[followUpCode] — fix a follow-up written wrongly. */
async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ followUpCode: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  if (!canFollowUp(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以改" }, { status: 403 });
  const { followUpCode } = await params;
  const row = await load(followUpCode);
  if (!row) return NextResponse.json({ success: false, message: "找不到这条跟进" }, { status: 404 });
  if (row.method === "SYSTEM") return NextResponse.json({ success: false, message: TENANT_OWN }, { status: 400 });

  const parsed = followUpSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  // A follow-up written days ago keeps its contact date; only a new next follow-up has to be today or later.
  const keptContact = row.contactedOn ? row.contactedOn.toISOString().slice(0, 10) : null;
  const err = followUpError({ ...d, contactedOn: d.contactedOn === keptContact ? null : d.contactedOn }, todayMY());
  if (err) return NextResponse.json({ success: false, message: err.zh }, { status: 400 });
  if (d.method === "SYSTEM") return NextResponse.json({ success: false, message: "联系方式不对" }, { status: 400 });

  const staff = await followUpStaff();
  const owner = d.ownerId ? staff.find((s) => s.id === d.ownerId) : null;
  if (d.ownerId && !owner) return NextResponse.json({ success: false, message: "负责人要是 Boss 或 Admin" }, { status: 400 });

  const status = d.status as FollowUpStatus;
  await prisma.renewalFollowUp.update({
    where: { id: row.id },
    data: {
      status,
      method: d.method || null,
      contactedOn: d.contactedOn ? dayToDate(d.contactedOn) : null,
      nextOn: nextOnFor(status, d.nextOn),
      months: status === "RENEWING" ? (d.months ?? null) : null,
      note: d.note || null,
      // Not sent = keep the 负责人 as it is.
      ...(d.ownerId === undefined ? {} : { ownerId: owner?.id ?? null, ownerName: owner?.name ?? null }),
    },
  });
  return NextResponse.json({ success: true, message: `✅ 已改好：${row.contract.contractCode} ${FOLLOW_UP_LABEL[status].zh}` });
}

/** DELETE — a follow-up recorded by mistake (撤回 for 10 seconds, 恢复 from the activity log). */
async function handleDELETE(_req: NextRequest, { params }: { params: Promise<{ followUpCode: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  if (!canFollowUp(user)) return NextResponse.json({ success: false, message: "只有 Boss / Admin 可以删" }, { status: 403 });
  const { followUpCode } = await params;
  const row = await load(followUpCode);
  if (!row) return NextResponse.json({ success: false, message: "找不到这条跟进" }, { status: 404 });
  if (row.method === "SYSTEM") return NextResponse.json({ success: false, message: TENANT_OWN }, { status: 400 });
  await prisma.renewalFollowUp.delete({ where: { id: row.id } });
  return NextResponse.json({ success: true, message: `已删除 ${row.contract.contractCode} 的一条跟进` });
}

export const PATCH = withActivity(handlePATCH);
export const DELETE = withActivity(handleDELETE);
