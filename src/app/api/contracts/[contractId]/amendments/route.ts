import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, type SessionPayload } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { newId } from "@/lib/id";
import { myDay, todayMY } from "@/lib/tenure";
import { firstFullPeriod } from "@/lib/rentSchedule";
import { AMENDABLE_CONTRACT, amendmentError, describeChanges, feesForPeriod, hasChanges, parseChanges, rentForPeriod } from "@/lib/amendments";
import { notifyTenantAmendmentSent } from "@/lib/mail";

function canView(user: SessionPayload, c: { agentId: string; tenantId: string | null }) {
  if (user.role === "BOSS" || user.role === "ADMIN") return true;
  if (user.role === "AGENT" && c.agentId === user.sub) return true;
  return c.tenantId === user.sub;
}

async function load(contractCode: string) {
  return prisma.contract.findUnique({
    where: { contractCode },
    include: {
      room: { select: { roomCode: true } },
      tenant: { select: { id: true, name: true, email: true } },
      amendments: { orderBy: { createdAt: "desc" } },
    },
  });
}

/**
 * GET /api/contracts/[contractId]/amendments — a contract's 合同修改 (docs/RULES.md 第 14 条),
 * newest first, each with its lines in Chinese and English, plus what's in force this month.
 * Staff, the contract's Agent and its tenant.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const { contractId } = await params;
  const c = await load(contractId);
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (!canView(user, c)) return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });

  const period = todayMY().slice(0, 7);
  const now = rentForPeriod(c, c.amendments, period);
  return NextResponse.json({
    success: true,
    canCreate: user.role === "ADMIN" && AMENDABLE_CONTRACT.includes(c.status) && !!c.tenantId,
    why: !AMENDABLE_CONTRACT.includes(c.status) ? "合同要生效中才能修改" : !c.tenantId ? "这张合同没有租客账号，租客没办法签" : null,
    contract: {
      contractCode: c.contractCode,
      status: c.status,
      roomRental: Number(c.roomRental),
      carparkRental: Number(c.carparkRental),
      commencementDate: myDay(c.commencementDate),
      expiredDate: myDay(c.expiredDate),
      firstFullMonth: firstFullPeriod(c.commencementDate) || null,
      period,
    },
    now: { room: now.room, carpark: now.carpark, fees: feesForPeriod(c.amendments, period) },
    amendments: c.amendments
      .filter((a) => user.role !== "TENANT" || a.status !== "CANCELLED")
      .map((a) => {
        const ch = parseChanges(a.changes);
        const was = ch.was ?? { room: Number(c.roomRental), carpark: Number(c.carparkRental), expiry: myDay(c.expiredDate) };
        return {
          amendmentCode: a.amendmentCode,
          title: a.title,
          details: a.details,
          status: a.status,
          linesZh: describeChanges(ch, was, "zh"),
          linesEn: describeChanges(ch, was, "en"),
          createdByName: a.createdByName,
          createdAt: a.createdAt,
          signedAt: a.signedAt,
          tenantSignature: a.tenantSignature,
          question: a.question,
          questionAt: a.questionAt,
          appliedNote: user.role === "TENANT" ? null : a.appliedNote,
          cancelledAt: a.cancelledAt,
          cancelledByName: a.cancelledByName,
        };
      }),
  });
}

const money = z.union([z.number(), z.string().trim()]).transform((v) => (v === "" ? null : Number(v)));
const schema = z.object({
  title: z.string().trim().max(80),
  details: z.string().trim().max(2000),
  rent: z.object({ room: money.optional(), carpark: money.optional(), from: z.string().trim() }).nullish(),
  expiry: z.string().trim().nullish(),
  fees: z.array(z.object({ label: z.string().trim().max(40), amount: z.union([z.number(), z.string()]).transform(Number), from: z.string().trim() })).max(10).nullish(),
});

/**
 * POST /api/contracts/[contractId]/amendments — Admin writes an amendment; it goes to the tenant
 * (email + 我的租约) to sign. Nothing changes until they sign.
 */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ contractId: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ success: false, message: "只有 Admin 可以修改合同" }, { status: 403 });
  const { contractId } = await params;
  const c = await load(contractId);
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (!AMENDABLE_CONTRACT.includes(c.status)) return NextResponse.json({ success: false, message: "合同要生效中才能修改；还没签好的合同请用「编辑合同」" }, { status: 409 });
  if (!c.tenant) return NextResponse.json({ success: false, message: "这张合同没有租客账号，租客没办法签" }, { status: 409 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  const d = parsed.data;
  const changes = parseChanges({
    rent: d.rent ? { room: d.rent.room, carpark: d.rent.carpark, from: d.rent.from } : undefined,
    expiry: d.expiry || undefined,
    fees: d.fees ?? undefined,
  });
  // parseChanges quietly drops bad pieces — anything typed that didn't survive is an error here.
  if (d.rent && (d.rent.room ?? null) === null && (d.rent.carpark ?? null) === null)
    return NextResponse.json({ success: false, message: "新月租：请填新的房租或车位租金" }, { status: 400 });
  if (d.rent && !changes.rent) return NextResponse.json({ success: false, message: "新月租：请选从哪个月开始，金额要对" }, { status: 400 });
  if (d.expiry && !changes.expiry) return NextResponse.json({ success: false, message: "新到期日不对" }, { status: 400 });
  if ((d.fees?.length ?? 0) !== (changes.fees?.length ?? 0)) return NextResponse.json({ success: false, message: "每月固定费用：名字、金额、月份都要填对" }, { status: 400 });

  const start = myDay(c.commencementDate);
  const err = amendmentError({ title: d.title, details: d.details, changes }, { commencementDate: start, firstFullMonth: firstFullPeriod(c.commencementDate) || null });
  if (err) return NextResponse.json({ success: false, message: err }, { status: 400 });

  // "原本" as it is now — what the tenant compares against when they sign.
  const signed = c.amendments.filter((a) => a.status === "SIGNED");
  const was = rentForPeriod(c, signed, changes.rent?.from ?? todayMY().slice(0, 7));
  const stored = hasChanges(changes) ? { ...changes, was: { room: was.room, carpark: was.carpark, expiry: myDay(c.expiredDate) } } : {};

  const amendmentCode = await newId("AM");
  await prisma.contractAmendment.create({
    data: {
      amendmentCode,
      contractId: c.id,
      title: d.title,
      details: d.details,
      changes: stored,
      createdById: user.sub,
      createdByName: user.name,
    },
  });

  const lines = describeChanges(changes, { ...was, expiry: myDay(c.expiredDate) }, "en");
  const mail = await notifyTenantAmendmentSent(
    c.tenant,
    { amendmentCode, contractCode: c.contractCode, roomCode: c.room.roomCode, tenantName: c.tenantName, title: d.title, details: d.details },
    lines,
    user.name
  );
  return NextResponse.json({
    success: true,
    amendmentCode,
    message: `✅ 合同修改 ${amendmentCode} 已经送给租客签${mail === "sent" ? "（已经 email 通知）" : ""}。租客签了才会生效。`,
  });
}

export const POST = withActivity(handlePOST);
