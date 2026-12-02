import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { withActivity } from "@/lib/activity";
import { uploadDataUrl } from "@/lib/storage";
import { AMENDABLE_CONTRACT, OPEN_AMENDMENT } from "@/lib/amendments";
import { applyAmendment } from "@/lib/amendmentServer";
import { notifyAdminsAmendmentSigned, notifyTenantBillCreated } from "@/lib/mail";

const schema = z.object({ signature: z.string().optional() });

/**
 * POST /api/amendments/[amendmentCode]/sign — the tenant agrees and signs (docs/RULES.md 第 14 条):
 * with their saved signature from the agreement, or one drawn now. Time, device and IP are kept.
 * Then whatever the amendment lists is applied (lib/amendmentServer applyAmendment) and Admins
 * are told what changed and what's left for them.
 */
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ amendmentCode: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  const { amendmentCode } = await params;
  const a = await prisma.contractAmendment.findUnique({
    where: { amendmentCode },
    include: { contract: { include: { room: { select: { roomCode: true } }, tenant: { select: { name: true, email: true } } } } },
  });
  if (!a) return NextResponse.json({ success: false, message: "找不到这份合同修改" }, { status: 404 });
  const c = a.contract;
  if (c.tenantId !== user.sub) return NextResponse.json({ success: false, message: "只有这张合同的租客可以签" }, { status: 403 });
  if (!OPEN_AMENDMENT.includes(a.status)) return NextResponse.json({ success: false, message: a.status === "SIGNED" ? "已经签了" : "这份合同修改已经取消了" }, { status: 409 });
  if (!AMENDABLE_CONTRACT.includes(c.status)) return NextResponse.json({ success: false, message: "这张合同已经结束，不能再签修改" }, { status: 409 });

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ success: false, message: "资料格式不对" }, { status: 400 });
  let signature = c.tenantSignature;
  if (parsed.data.signature) {
    try {
      signature = await uploadDataUrl(parsed.data.signature, `${a.amendmentCode}_sign_tenant_${Date.now()}.png`);
    } catch (e) {
      return NextResponse.json({ success: false, message: "签名上传失败: " + (e instanceof Error ? e.message : String(e)) }, { status: 500 });
    }
  }
  if (!signature) return NextResponse.json({ success: false, message: "请先签名", needSignature: true }, { status: 400 });

  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    // Claim it first, so two taps can't apply it twice.
    const claimed = await tx.contractAmendment.updateMany({
      where: { id: a.id, status: { in: OPEN_AMENDMENT } },
      data: {
        status: "SIGNED",
        signedAt: now,
        tenantSignature: signature,
        signedIp: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
        signedUserAgent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
      },
    });
    if (!claimed.count) return null;
    const signed = await tx.contractAmendment.findMany({ where: { contractId: c.id, status: "SIGNED" }, select: { status: true, signedAt: true, changes: true } });
    const applied = await applyAmendment(tx, c, a, signed, `合同修改 ${a.amendmentCode}`);
    const note = [...applied.done, ...applied.check.map((x) => `⚠️ ${x}`)].join("\n") || null;
    await tx.contractAmendment.update({ where: { id: a.id }, data: { appliedNote: note } });
    return applied;
  });
  if (!result) return NextResponse.json({ success: false, message: "已经签了" }, { status: 409 });

  const info = { amendmentCode: a.amendmentCode, contractCode: c.contractCode, roomCode: c.room.roomCode, tenantName: c.tenantName, title: a.title, details: a.details };
  await notifyAdminsAmendmentSigned(info, now, result.done, result.check, user.name);
  if (c.tenant) {
    for (const b of result.opened) {
      await notifyTenantBillCreated(
        c.tenant,
        {
          paymentCode: b.paymentCode,
          contractCode: c.contractCode,
          roomCode: c.room.roomCode,
          type: b.type,
          amountDue: b.amount,
          amountPaid: 0,
          dueDate: b.dueDate.toISOString(),
          periodMonth: b.periodMonth,
          label: b.type === "OTHER" ? b.label.replace(/[「」]/g, "") : null,
        },
        user.name
      );
    }
  }
  return NextResponse.json({ success: true, message: "✅ 已签。谢谢！ / Signed — thank you!" });
}

export const POST = withActivity(handlePOST);
