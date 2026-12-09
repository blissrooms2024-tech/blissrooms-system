import { NextRequest, NextResponse } from "next/server";
import { roomRefsFor } from "@/lib/roomRefServer";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, type SessionPayload } from "@/lib/auth/session";
import { serialize } from "@/lib/serialize";

function canView(user: SessionPayload, contract: { agentId: string; tenantId: string | null }) {
  if (user.role === "BOSS" || user.role === "ADMIN" || user.role === "ACCOUNTANT") return true;
  if (user.role === "AGENT" && contract.agentId === user.sub) return true;
  // Not gated on role === "TENANT": an Agent can also be the tenant on their own contract.
  if (contract.tenantId === user.sub) return true;
  return false;
}

/** Single formal receipt, for the printable /receipt/[paymentCode] page — proof of a payment
 * that's actually been confirmed, not just uploaded/pending review. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ paymentCode: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });

  const { paymentCode } = await params;
  const payment = await prisma.payment.findUnique({
    where: { paymentCode },
    include: {
      contract: {
        include: {
          room: { select: { roomCode: true, isCarpark: true, carparkLotNumber: true } },
          carparkRoom: { select: { roomCode: true, carparkLotNumber: true } },
        },
      },
    },
  });
  if (!payment) return NextResponse.json({ success: false, message: "找不到这笔账单" }, { status: 404 });
  if (!canView(user, payment.contract)) {
    return NextResponse.json({ success: false, message: "没有权限查看这笔账单" }, { status: 403 });
  }
  if (payment.status !== "Paid") {
    return NextResponse.json({ success: false, message: "这笔账单还没确认收款，还不能开收据" }, { status: 409 });
  }

  // 一起付 / one transfer covering several items: every confirmed payment on this contract that
  // shares the same uploaded slip goes on ONE receipt, line by line, with the total.
  const siblings = payment.receiptLink
    ? await prisma.payment.findMany({
        where: { contractId: payment.contractId, receiptLink: payment.receiptLink, status: "Paid" },
        orderBy: [{ periodMonth: "asc" }, { dueDate: "asc" }, { paymentCode: "asc" }],
        select: { paymentCode: true, type: true, customLabel: true, periodMonth: true, amountPaid: true, method: true },
      })
    : [];
  const items = siblings.length > 1 ? siblings : null;

  const { room, carparkRoom } = payment.contract;
  // Either the main room itself IS the carpark, or there's a separate linked carpark add-on.
  const carparkLotNumber = room.isCarpark ? room.carparkLotNumber : (carparkRoom?.carparkLotNumber ?? null);
  // Printed with the Room codes (PXC-2503-05), as everywhere else — docs/RULES.md 第 10 条.
  const printed = await roomRefsFor([room.roomCode, carparkRoom?.roomCode]);

  return NextResponse.json({
    success: true,
    receipt: serialize({
      // A combined receipt has one number whichever of its lines it was opened from.
      paymentCode: items ? items[0].paymentCode : payment.paymentCode,
      type: payment.type,
      customLabel: payment.customLabel,
      periodMonth: payment.periodMonth,
      amountPaid: items ? items.reduce((sum, i) => sum + Number(i.amountPaid), 0) : payment.amountPaid,
      items,
      method: payment.method,
      paidDate: payment.paidDate,
      recordedBy: payment.recordedBy,
      contractCode: payment.contract.contractCode,
      roomCode: printed.get(room.roomCode) ?? room.roomCode,
      isCarpark: room.isCarpark,
      carparkRoomCode: room.isCarpark || !carparkRoom ? null : (printed.get(carparkRoom.roomCode) ?? carparkRoom.roomCode),
      carparkLotNumber,
      tenantName: payment.contract.tenantName,
      tenantIc: payment.contract.tenantIc,
      propertyAddress: payment.contract.propertyAddress,
    }),
  });
}
