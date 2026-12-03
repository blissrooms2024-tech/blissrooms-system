import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { uploadDataUrl } from "@/lib/storage";
import { newId } from "@/lib/id";
import { notifyAdminsSlipUploaded } from "@/lib/mail";
import { fmtMoney } from "@/lib/format";
import { withActivity } from "@/lib/activity";
import { computeBillBreakdown, cents, rm } from "@/lib/billBreakdown";
import { paymentTypeLabel } from "@/lib/config";
import { openBillsOf } from "@/lib/openBills";

const schema = z.object({
  amount: z.coerce.number().positive(),
  dataUrl: z.string().min(1),
  paidDate: z.string().trim().optional(),
  method: z.string().trim().optional().default(""),
});

/** One lump-sum payment applied across every still-open move-in-package item at once, instead
 * of the tenant uploading a separate slip per item — most tenants send one bank transfer that
 * covers several items together, not one transfer each. A single uploaded slip is attached to
 * every Payment row this creates. If the amount doesn't cover everything, it's allocated in
 * priority order (deposit, then utilities, admin fee, access card, carpark, rental) and
 * whichever item it runs out on is left partially paid — an "installment" on that one item,
 * still outstanding for the difference until the tenant tops it up (or pays it off) next time. */
async function handlePOST(
  req: NextRequest,
  { params }: { params: Promise<{ contractId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });

  const { contractId } = await params;
  const c = await prisma.contract.findUnique({ where: { contractCode: contractId }, include: { room: true } });
  if (!c) return NextResponse.json({ success: false, message: "找不到合同" }, { status: 404 });
  if (c.tenantId !== user.sub) {
    return NextResponse.json({ success: false, message: "只有这张合同的租客本人可以付款" }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "请填金额并选图片" }, { status: 400 });
  }
  const { amount, dataUrl, paidDate, method } = parsed.data;

  const allPayments = await prisma.payment.findMany({ where: { contractId: c.id } });
  // Only block an item that already has an Admin-opened bill (PENDING) or a rejected one
  // (REJECTED) — those have their own single-item upload widget on the 待处理账单 list, so
  // routing them here too would create a confusing duplicate record. An item with a slip still
  // under review stays payable for the rest of what it owes (what's under review is taken off),
  // so tenants can still top up while the earlier slip is being checked — but can't send the
  // same money twice. Only a bill still owed blocks (lib/openBills.ts): a rejected 一次付清 slip
  // isn't a bill, and used to block its items for good.
  const blockedTypes = new Set(
    openBillsOf(c, allPayments, c.room.isCarpark)
      .filter((b) => b.payment.status !== "PENDING_REVIEW")
      .map((b) => b.payment.type)
  );
  // Same 还欠 as every other page (docs/RULES.md 第 5 条) — this route used to keep its own copy.
  const { breakdown } = computeBillBreakdown(c, allPayments, c.room.isCarpark);
  const payable = (b: (typeof breakdown)[number]) => Math.max(cents(b.outstanding) - cents(b.reviewing), 0);

  const eligible = breakdown
    .filter((b) => !blockedTypes.has(b.item))
    .map((b) => ({ item: b.item, outstanding: rm(payable(b)) }))
    .filter((row) => row.outstanding > 0);

  if (eligible.length === 0) {
    // The tenant's page can be left open from before Admin opened a formal bill on an item (or
    // before the monthly-rent cron did) — by submit time it's no longer "unbilled", so this
    // isn't really "nothing owing", it's "nothing payable through this particular shortcut
    // anymore". Telling them where it moved to beats a bare "nothing to pay" that reads like
    // their own form was wrong.
    const stillOwingButBilled = breakdown.some((b) => blockedTypes.has(b.item) && b.outstanding > 0);
    return NextResponse.json(
      {
        success: false,
        message: stillOwingButBilled
          ? "这些项目现在已经有正式账单了，请到下面「待处理账单」那里直接上传付款证明"
          : "没有可以付款的项目",
      },
      { status: 400 }
    );
  }
  const totalOutstanding = rm(eligible.reduce((s, r) => s + cents(r.outstanding), 0));
  if (cents(amount) > cents(totalOutstanding)) {
    return NextResponse.json(
      { success: false, message: `金额超过还欠总额 (${fmtMoney(totalOutstanding)})，请填不超过这个数` },
      { status: 400 }
    );
  }

  try {
    const paidDateValue = paidDate ? new Date(paidDate) : new Date();
    const url = await uploadDataUrl(dataUrl, `${contractId}_BREAKDOWN_ALL_${Date.now()}.png`);

    let remainingC = cents(amount);
    const created: { item: string; amount: number; full: boolean }[] = [];
    for (const row of eligible) {
      if (remainingC <= 0) break;
      const alloc = rm(Math.min(cents(row.outstanding), remainingC));
      remainingC -= cents(alloc);
      const paymentCode = await newId("PY");
      await prisma.payment.create({
        data: {
          paymentCode,
          contractId: c.id,
          roomCode: c.room.roomCode,
          tenantId: c.tenantId,
          tenantName: c.tenantName,
          type: row.item,
          // A payment the tenant reports, not a bill: what it asks Admin to confirm is what was paid.
          amountDue: alloc,
          amountPaid: alloc,
          paidDate: paidDateValue,
          method: method || null,
          status: "PENDING_REVIEW",
          receiptLink: url,
          notes: eligible.length > 1 ? "合并付款 (一笔转账涵盖多个项目)" : null,
          recordedBy: user.name,
        },
      });
      created.push({ item: row.item, amount: alloc, full: alloc >= row.outstanding });
      await notifyAdminsSlipUploaded(
        { paymentCode, contractCode: contractId, roomCode: c.room.roomCode, type: row.item, amountDue: row.outstanding, amountPaid: alloc },
        c.tenantName,
        user.name
      );
    }

    const partial = created.find((x) => !x.full);
    const message = partial
      ? `✅ 交易单已上传，等 Admin 审核 (${created.length} 个项目，其中${paymentTypeLabel(partial.item)}只付了部分)`
      : `✅ 交易单已上传，等 Admin 审核 (${created.length} 个项目)`;
    return NextResponse.json({ success: true, message });
  } catch (e) {
    return NextResponse.json(
      { success: false, message: "上传失败: " + (e instanceof Error ? e.message : String(e)) },
      { status: 500 }
    );
  }
}

export const POST = withActivity(handlePOST);
