import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { newId } from "@/lib/id";
import { serialize } from "@/lib/serialize";
import { contractFormSchema } from "@/lib/schemas/contract";
import { RULES, COMPANY } from "@/lib/config";
import { notifyTenantBillCreated } from "@/lib/mail";
import { withActivity } from "@/lib/activity";
import { roomRefFor } from "@/lib/codeCheckServer";
import { isAgentHiddenUnit, isTestUnit } from "@/lib/unitStatus";
import { uploadDataUrl } from "@/lib/storage";
import { allocateLumpSum, allocationMessage } from "@/lib/allocatePayment";
import { loadContractMoney } from "@/lib/contractMoney";
import { isAgentUser } from "@/lib/agents";
import { prorataAllowed } from "@/lib/contractDefaults";
import { myDay } from "@/lib/tenure";
import { ensureTenantRole } from "@/lib/tenantRole";
import { occupantsError } from "@/lib/occupants";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, message: "请重新登录" }, { status: 401 });
  if (!["BOSS", "ADMIN", "AGENT"].includes(user.role)) {
    return NextResponse.json({ success: false, message: "没有权限" }, { status: 403 });
  }

  const where = user.role === "AGENT" ? { agentId: user.sub } : {};
  const contracts = await prisma.contract.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: { room: { select: { roomCode: true, isCarpark: true } } },
  });
  // 已收 / 还欠 the same way as every other page (lib/contractMoney.ts) — never the move-in
  // snapshot in Contract.totalOutstanding.
  const money = await loadContractMoney(contracts);

  const list = contracts.map((c) => {
    const m = money.get(c.id)!;
    return serialize({ ...c, _paid: m.totalPaid, _outstanding: m.totalOutstanding });
  });

  return NextResponse.json({ success: true, contracts: list });
}

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "AGENT" && user.role !== "ADMIN")) {
    return NextResponse.json({ success: false, message: "只有 Agent 或 Admin 可建合同" }, { status: 403 });
  }

  const parsed = contractFormSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "房间和租客姓名一定要填" }, { status: 400 });
  }
  const d = parsed.data;
  if (d.prorataAmount > 0 && !d.prorataDueDate) {
    return NextResponse.json({ success: false, message: "填了 Pro-rata 租金就一定要选到期日" }, { status: 400 });
  }
  // docs/RULES.md 第 3 条: Pro-rata only for days before the first full month.
  if (d.prorataAmount > 0 && !prorataAllowed(myDay(d.commencementDate), myDay(d.moveInDate))) {
    return NextResponse.json({ success: false, message: "入住日在第一个完整的月里面（例如 1 号开始、2 号入住），那个月已经是预付租金，不用 Pro-rata" }, { status: 400 });
  }

  // No booking receipt, no contract: the Agent must show the tenant has actually paid the
  // booking before a contract can be generated.
  if (!/^data:(image\/[a-z0-9.+-]+|application\/pdf);base64,/i.test(d.bookingReceipt)) {
    return NextResponse.json(
      { success: false, message: "请先上传租客的 Booking 收据 (Receipt)，才能建立合同" },
      { status: 400 }
    );
  }
  if (!(d.bookingAmount > 0)) {
    return NextResponse.json({ success: false, message: "请填 Booking 收据上的金额" }, { status: 400 });
  }

  const room = await prisma.room.findUnique({ where: { roomCode: d.roomCode }, include: { property: true } });
  // 几个人住 — every room contract says how many live there (RULES 第 22 条); 只租车位 has none.
  const occErr = room && !room.isCarpark ? occupantsError(d.occupants) : null;
  if (occErr) return NextResponse.json({ success: false, message: occErr }, { status: 400 });
  if (!room || (user.role === "AGENT" && isAgentHiddenUnit(room.property))) return NextResponse.json({ success: false, message: "找不到这间房" }, { status: 404 });
  if (room.status !== "VACANT") {
    return NextResponse.json(
      { success: false, message: `这间房不是空房 (${room.status}), 不能开合同` },
      { status: 409 }
    );
  }
  // No Room code, no contract (docs/RULES.md §10) — every contract, 报销 and 维修 names the room by it.
  if (!isTestUnit(room.property) && !(await roomRefFor(room.propertyId, room.roomCode, room.isCarpark))) {
    return NextResponse.json(
      {
        success: false,
        message: "这间房还没有 Room code（楼盘代号或单位号码还没设），不能开合同。请 Admin 先到「楼盘 → 代号检查」设好。",
      },
      { status: 400 }
    );
  }

  // 只租车位: the contract's room is the carpark itself. A carpark-only contract owes 车位租金,
  // 押金, Admin Fee and 门卡押 (CARPARK_ONLY_ITEMS in lib/billBreakdown.ts), so the rent goes in
  // carparkRental and room rent / 水电押 / Pro-rata / 水电 are cleared — kept, they'd print on the
  // agreement but never be collected.
  if (room.isCarpark) {
    if (d.carparkRoomCode) {
      return NextResponse.json({ success: false, message: "只租车位的合同不能再加另一个车位" }, { status: 400 });
    }
    d.carparkRental = d.carparkRental > 0 ? d.carparkRental : d.roomRental;
    d.roomRental = 0;
    d.utilitiesDeposit = 0;
    d.prorataAmount = 0;
    d.prorataDueDate = undefined;
    d.utilElectric = false;
    d.utilAircond = false;
    d.utilDryer = false;
    if (!(d.carparkRental > 0)) {
      return NextResponse.json({ success: false, message: "请填车位租金" }, { status: 400 });
    }
  } else if (!(d.roomRental > 0)) {
    return NextResponse.json({ success: false, message: "请填房租" }, { status: 400 });
  }

  const tenant = await prisma.user.findUnique({ where: { userCode: d.tenantCode } });
  // Anyone's account can be the tenant (an Agent renting a room too); they get the 租客 identity.
  if (!tenant || tenant.status === "PENDING") {
    return NextResponse.json({ success: false, message: "找不到这个租客资料，请先建租客资料再选" }, { status: 404 });
  }

  if (d.carparkRoomCode && d.carparkRoomCode === d.roomCode) {
    return NextResponse.json({ success: false, message: "车位不能跟主房间是同一间" }, { status: 400 });
  }
  const carparkRoom = d.carparkRoomCode
    ? await prisma.room.findUnique({ where: { roomCode: d.carparkRoomCode } })
    : null;
  if (d.carparkRoomCode) {
    if (!carparkRoom || !carparkRoom.isCarpark) {
      return NextResponse.json({ success: false, message: "找不到这个车位" }, { status: 404 });
    }
    if (carparkRoom.status !== "VACANT") {
      return NextResponse.json(
        { success: false, message: `这个车位不是空的 (${carparkRoom.status}), 不能分配` },
        { status: 409 }
      );
    }
  }

  // Admin opening a contract directly (no real external Agent picked) isn't entitled to a
  // commission — the "Agent" on the contract is the company itself, not Admin personally, so
  // it doesn't carry Admin's own name. A real Agent creating their own contract is unaffected
  // (agentId/agentName stay theirs, since they're an actual party who gets commission and has
  // to sign).
  let agentId = user.sub;
  let agentName = user.name;
  if (user.role === "ADMIN") {
    const a = d.agentId ? await prisma.user.findUnique({ where: { userCode: d.agentId } }) : null;
    // Only an account with the Agent identity (docs/RULES.md 第 16 条) can be the 负责 Agent.
    if (a && !isAgentUser(a)) {
      return NextResponse.json({ success: false, message: `${a.name} 不是 Agent，不能当负责 Agent` }, { status: 400 });
    }
    if (a) {
      agentId = a.id;
      agentName = a.name;
    } else {
      agentName = COMPANY.NAME;
    }
  }

  const total =
    d.roomRental +
    d.securityDeposit +
    d.utilitiesDeposit +
    d.accessCardDeposit +
    d.adminFee +
    d.carparkRental +
    d.prorataAmount;

  let bookingReceiptLink: string;
  try {
    bookingReceiptLink = await uploadDataUrl(d.bookingReceipt, `BOOKING_${room.roomCode}_${Date.now()}.png`);
  } catch (e) {
    return NextResponse.json(
      { success: false, message: "收据上传失败: " + (e instanceof Error ? e.message : String(e)) },
      { status: 500 }
    );
  }

  const now = new Date();
  const autoDeleteAt = new Date(now.getTime() + RULES.DRAFT_AUTO_DELETE_DAYS * 24 * 60 * 60 * 1000);

  await ensureTenantRole(tenant.id);
  const contract = await prisma.contract.create({
    data: {
      contractCode: await newId("CT"),
      roomId: room.id,
      carparkRoomId: carparkRoom?.id,
      // Property's actual street address — falls back to the property name only if no
      // address was ever entered for it, so contracts never print the unit name as if it
      // were an address.
      propertyAddress: room.property?.address || room.propertyName,
      tenantId: tenant.id,
      tenantName: tenant.name,
      tenantIc: tenant.ic,
      agentId,
      agentName,
      moveInDate: d.moveInDate,
      commencementDate: d.commencementDate,
      expiredDate: d.expiredDate,
      tenureMonths: d.tenureMonths,
      roomRental: d.roomRental,
      carparkRental: d.carparkRental,
      securityDeposit: d.securityDeposit,
      utilitiesDeposit: d.utilitiesDeposit,
      // The booking holds the first month: the room's rent, or the carpark's on 只租车位.
      earnestDeposit: room.isCarpark ? d.carparkRental : d.roomRental,
      accessCardDeposit: d.accessCardDeposit,
      adminFee: d.adminFee,
      prorataAmount: d.prorataAmount,
      totalOutstanding: total,
      status: "DRAFT",
      commStatus: "Pending",
      createdBy: user.name,
      autoDeleteAt,
      remarks: d.remarks,
      nationality: d.nationality,
      contactNumber: d.contactNumber,
      email: d.email,
      occupation: d.occupation,
      company: d.company,
      carPlate: d.carPlate,
      emergencyName: d.emergencyName,
      emergencyContact: d.emergencyContact,
      emergencyRelationship: d.emergencyRelationship,
      utilDryer: d.utilDryer,
      utilAircond: d.utilAircond,
      utilElectric: d.utilElectric,
      // A brand-new tenant's booking fee (earnestDeposit, above) covers their first full
      // calendar month's rent — the monthly-rent cron consumes this flag on that first bill.
      waiveFirstMonthRent: true,
      bookingReceiptLink,
      ...(room.isCarpark ? {} : { occupants: Number(d.occupants), occupantsConfirmedAt: now, occupantsConfirmedBy: user.name }),
    },
  });

  await prisma.room.update({
    where: { roomCode: d.roomCode },
    data: { status: "RESERVED", currentContractId: contract.contractCode },
  });
  if (carparkRoom) {
    await prisma.room.update({
      where: { id: carparkRoom.id },
      data: { status: "RESERVED", currentContractId: contract.contractCode },
    });
  }

  let prorataMsg = "";
  if (d.prorataAmount > 0 && d.prorataDueDate) {
    const paymentCode = await newId("PY");
    await prisma.payment.create({
      data: {
        paymentCode,
        contractId: contract.id,
        roomCode: room.roomCode,
        tenantId: tenant.id,
        tenantName: tenant.name,
        type: "RENTAL",
        amountDue: d.prorataAmount,
        amountPaid: 0,
        dueDate: d.prorataDueDate,
        status: "PENDING",
        recordedBy: user.name,
        notes: "Pro-rata 租金 (提前入住)",
      },
    });
    await notifyTenantBillCreated(
      tenant,
      {
        paymentCode,
        contractCode: contract.contractCode,
        roomCode: room.roomCode,
        type: "RENTAL",
        amountDue: d.prorataAmount,
        amountPaid: 0,
        dueDate: d.prorataDueDate.toISOString(),
      },
      user.name
    );
    prorataMsg = ` | Pro-rata 租金账单已开: RM${d.prorataAmount.toFixed(2)}`;
  }

  // The booking receipt is the tenant's first payment: record it straight away (same as the
  // 合并收款 / lump-sum form — deposit first, then utilities, admin fee…) with the receipt as its
  // slip, so 已收 / 还欠 on the contract match what the tenant has actually paid.
  let bookingMsg = "";
  try {
    const full = await prisma.contract.findUnique({ where: { id: contract.id }, include: { room: true } });
    if (full) {
      const paid = d.bookingPaidDate ? new Date(d.bookingPaidDate) : new Date();
      const result = await allocateLumpSum({
        contract: full,
        amount: d.bookingAmount,
        paidDateValue: isNaN(paid.getTime()) ? new Date() : paid,
        method: d.bookingMethod || "Bank Transfer",
        receiptUrl: bookingReceiptLink,
        recordedByName: user.name,
        reviewerName: user.name,
        adHocNotesSingle: "Booking 收款 (开合同时上传收据)",
        adHocNotesMultiple: "Booking 收款 (开合同时上传收据)",
        creditNotes: "Booking 多收 (预收余额)",
      });
      bookingMsg = ` | Booking RM${d.bookingAmount.toFixed(2)}: ${allocationMessage(result).replace(/^✅\s*/, "")}`;
    }
  } catch (e) {
    console.error("booking payment allocation failed", e);
    bookingMsg = " | ⚠️ Booking 收款没记到，请在「收款」手动记录";
  }

  const utils = [d.utilElectric && "Electric", d.utilAircond && "Aircond", d.utilDryer && "Dryer"].filter(Boolean);
  const utilMsg = utils.length ? ` | 水电: ${utils.join(", ")}` : " | 水电: 无勾选";

  return NextResponse.json({
    success: true,
    message: `✅ 合同已建: ${contract.contractCode} (草稿) | 租客账号: ${tenant.email}${utilMsg}${prorataMsg}${bookingMsg}`,
    id: contract.contractCode,
  });
}

export const POST = withActivity(handlePOST);
