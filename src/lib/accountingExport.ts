import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import { inIncomeRange, incomeWhere } from "@/lib/incomeMonth";
import { computePnl } from "@/lib/pnl";
import { roomRef, unitRef } from "@/lib/roomRef";
import { myDay } from "@/lib/tenure";
import { CONTRACT_STATUS_LABELS, EXPENSE_CATEGORY_LABELS, paymentTypeLabel } from "@/lib/config";
import {
  DEPOSIT_STATE_LABELS,
  DEPOSIT_TYPES,
  RECEIPT_CLASS_LABELS,
  WHT_107D_THRESHOLD,
  depositOwed,
  depositState,
  needsWht107D,
  rangeBounds,
  receiptClass,
  totalsBy,
} from "@/lib/accounting";

/**
 * 会计导出 — docs/RULES.md 第 20 条. One Excel for the period with everything the accountant needs
 * to do the books and the tax return:
 *   汇总 · 收款明细 · 支出明细 · 押金负债 · Agent 佣金 (CP58) · 维修工钱
 * Same month boundaries as the P&L, so its 收入 / 支出 match the P&L page for the same period.
 */

const day = (d: Date | null | undefined) => (d ? (myDay(d) ?? "") : "");
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const MONEY = "#,##0.00";

function sheet(wb: ExcelJS.Workbook, name: string, title: string, header: string[], widths: number[], moneyCols: number[]) {
  const ws = wb.addWorksheet(name);
  ws.addRow([title]).font = { bold: true, size: 13 };
  const h = ws.addRow(header);
  h.font = { bold: true };
  h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3EFFD" } };
  ws.views = [{ state: "frozen", ySplit: 2 }];
  ws.columns.forEach((c, i) => {
    c.width = widths[i] ?? 14;
    if (moneyCols.includes(i)) c.numFmt = MONEY;
  });
  return ws;
}

export async function buildAccountingWorkbook(from: string, to: string, label: string): Promise<ArrayBuffer> {
  const { start, end } = rangeBounds(from, to);

  const [rooms, fetchedPayments, expenses, depositRows, commissions, jobs, pnl] = await Promise.all([
    prisma.room.findMany({
      select: {
        roomCode: true,
        isCarpark: true,
        property: { select: { propertyCode: true, name: true, building: { select: { code: true } }, info: { select: { unitNo: true } } } },
      },
    }),
    // 房租、车位 by the bill's month, the rest by the day paid (lib/incomeMonth) — same as P&L.
    prisma.payment.findMany({
      where: incomeWhere(from, to),
      select: {
        paymentCode: true,
        type: true,
        customLabel: true,
        periodMonth: true,
        amountPaid: true,
        paidDate: true,
        method: true,
        roomCode: true,
        tenantName: true,
        contract: { select: { contractCode: true } },
      },
      orderBy: { paidDate: "asc" },
    }),
    prisma.expense.findMany({
      where: { periodMonth: { gte: from, lte: to } },
      select: {
        expenseCode: true,
        category: true,
        customLabel: true,
        amount: true,
        periodMonth: true,
        expenseDate: true,
        notes: true,
        recordedBy: true,
        property: { select: { propertyCode: true, name: true, building: { select: { code: true } }, info: { select: { unitNo: true } } } },
        room: { select: { roomCode: true } },
        claim: { select: { claimCode: true, submittedByName: true, merchant: true, receiptNo: true, receipts: true } },
      },
      orderBy: [{ periodMonth: "asc" }, { expenseDate: "asc" }],
    }),
    // Deposits as they stand at the end of the period: everything paid in up to then.
    prisma.payment.findMany({
      where: { status: "Paid", type: { in: [...DEPOSIT_TYPES] }, paidDate: { lt: end } },
      select: {
        type: true,
        amountPaid: true,
        contract: { select: { contractCode: true, status: true, bookingForfeitedAt: true, tenantName: true, tenantIc: true, expiredDate: true, room: { select: { roomCode: true } } } },
      },
    }),
    prisma.contract.findMany({
      where: { commStatus: "Paid", commAmount: { not: null }, commPaidAt: { gte: start, lt: end } },
      select: {
        contractCode: true,
        commAmount: true,
        commPaidAt: true,
        agentName: true,
        tenantName: true,
        room: { select: { roomCode: true } },
        agent: { select: { userCode: true, name: true, ic: true, bankName: true, bankAccountNumber: true } },
      },
      orderBy: { commPaidAt: "asc" },
    }),
    prisma.maintenanceRequest.findMany({
      where: { cost: { not: null }, costPaidAt: { gte: start, lt: end } },
      select: { requestCode: true, roomCode: true, title: true, cost: true, costPaidAt: true, workerType: true, assignedTo: true, assignedWorkerId: true, invoiceUrl: true },
      orderBy: { costPaidAt: "asc" },
    }),
    computePnl(from, to),
  ]);
  const payments = fetchedPayments.filter((p) => inIncomeRange(p, from, to));

  const refOf = new Map(
    rooms.map((r) => [
      r.roomCode,
      r.property
        ? roomRef({ roomCode: r.roomCode, propertyCode: r.property.propertyCode, buildingCode: r.property.building?.code, unitNo: r.property.info?.unitNo, unitName: r.property.name, isCarpark: r.isCarpark })
        : null,
    ])
  );
  const roomText = (code: string | null | undefined) => (code ? (refOf.get(code) ?? code) : "");

  const workerIds = [...new Set(jobs.map((j) => j.assignedWorkerId).filter((x): x is string => !!x))];
  const workers = new Map(
    (await prisma.user.findMany({ where: { id: { in: workerIds } }, select: { id: true, name: true, ic: true } })).map((u) => [u.id, u])
  );

  const wb = new ExcelJS.Workbook();
  wb.creator = "Bliss Rooms";
  // 汇总 first in the file; filled in at the end, once the other sheets' totals are known.
  const sm = wb.addWorksheet("汇总 Summary");

  // ── 收款明细 ─────────────────────────────────────────────────────────────────
  const rc = sheet(
    wb,
    "收款明细 Receipts",
    `收款明细 ${label}（已确认的收款；房租、车位按账单月份，其他按收款日期）`,
    ["收款日期 Date", "编号 Ref", "合同 Contract", "Room code", "租客 Tenant", "项目 Item", "月份 Period", "分类 Class", "方式 Method", "金额 Amount"],
    [13, 14, 12, 14, 24, 16, 10, 20, 18, 13],
    [9]
  );
  for (const p of payments) {
    rc.addRow([
      day(p.paidDate),
      p.paymentCode,
      p.contract.contractCode,
      roomText(p.roomCode),
      p.tenantName ?? "",
      paymentTypeLabel(p.type, p.customLabel),
      p.periodMonth ?? "",
      RECEIPT_CLASS_LABELS[receiptClass(p.type)],
      p.method ?? "",
      n(p.amountPaid),
    ]);
  }
  const byClass = totalsBy(payments, (p) => receiptClass(p.type), (p) => n(p.amountPaid));
  const byType = totalsBy(
    payments.filter((p) => receiptClass(p.type) === "REVENUE"),
    (p) => paymentTypeLabel(p.type, p.type === "OTHER" ? "其他 Other" : null),
    (p) => n(p.amountPaid)
  );

  // ── 支出明细 ─────────────────────────────────────────────────────────────────
  const ex = sheet(
    wb,
    "支出明细 Expenses",
    `支出明细 ${label}（按 P&L 月份；屋主租金、旧记录看 P&L 导出）`,
    ["单据日期 Date", "P&L 月份", "编号 Ref", "单位 Unit", "Room code", "类别 Category", "名称 Label", "金额 Amount", "报销 Claim", "报销人 By", "店名 Merchant", "单据号 Receipt no.", "单据 Receipt", "备注 Notes"],
    [13, 10, 13, 12, 13, 14, 20, 13, 11, 18, 18, 14, 40, 40],
    [7]
  );
  for (const e of expenses) {
    const unit = e.property
      ? (unitRef({ buildingCode: e.property.building?.code, unitNo: e.property.info?.unitNo, unitName: e.property.name }) ?? e.property.propertyCode)
      : "公司 Company";
    ex.addRow([
      day(e.expenseDate),
      e.periodMonth,
      e.expenseCode,
      unit,
      roomText(e.room?.roomCode),
      EXPENSE_CATEGORY_LABELS[e.category] ?? e.category,
      e.customLabel ?? "",
      n(e.amount),
      e.claim?.claimCode ?? "",
      e.claim?.submittedByName ?? "",
      e.claim?.merchant ?? "",
      e.claim?.receiptNo ?? "",
      e.claim?.receipts?.join("\n") ?? "",
      e.notes ?? "",
    ]);
  }
  const expenseByCat = totalsBy(expenses, (e) => EXPENSE_CATEGORY_LABELS[e.category] ?? e.category, (e) => n(e.amount));

  // ── 押金负债 ─────────────────────────────────────────────────────────────────
  type Dep = { contractCode: string; tenant: string; ic: string; room: string; status: string; expiry: string; state: ReturnType<typeof depositState>; byType: Record<string, number> };
  const deps = new Map<string, Dep>();
  for (const p of depositRows) {
    const c = p.contract;
    let d = deps.get(c.contractCode);
    if (!d) {
      d = {
        contractCode: c.contractCode,
        tenant: c.tenantName,
        ic: c.tenantIc ?? "",
        room: roomText(c.room.roomCode),
        status: CONTRACT_STATUS_LABELS[c.status] ?? c.status,
        expiry: day(c.expiredDate),
        state: depositState(c),
        byType: {},
      };
      deps.set(c.contractCode, d);
    }
    d.byType[p.type] = (d.byType[p.type] ?? 0) + n(p.amountPaid);
  }
  const dp = sheet(
    wb,
    "押金负债 Deposits",
    `押金负债 截至 ${new Date(end.getTime() - 86_400_000).toISOString().slice(0, 10)}（押金是欠租客的钱，不是收入）`,
    ["合同 Contract", "租客 Tenant", "IC", "Room code", "合同状态 Status", "到期 Expiry", "押金 Deposit", "水电押金 Utility dep.", "门卡押金 Card dep.", "合计 Total", "要退吗 Refund?"],
    [12, 24, 16, 14, 12, 12, 13, 13, 13, 13, 28],
    [6, 7, 8, 9]
  );
  const depList = [...deps.values()].sort((a, b) => a.contractCode.localeCompare(b.contractCode));
  let owedTotal = 0;
  let forfeitedTotal = 0;
  for (const d of depList) {
    const total = DEPOSIT_TYPES.reduce((s, t) => s + (d.byType[t] ?? 0), 0);
    if (Math.abs(total) < 0.005) continue;
    if (depositOwed(d.state)) owedTotal += total;
    if (d.state === "FORFEITED") forfeitedTotal += total;
    dp.addRow([d.contractCode, d.tenant, d.ic, d.room, d.status, d.expiry, d.byType.DEPOSIT ?? 0, d.byType.UTILITIES ?? 0, d.byType.ACCESS_CARD ?? 0, total, DEPOSIT_STATE_LABELS[d.state]]);
  }
  dp.addRow([]);
  dp.addRow(["欠租客的押金合计 Deposits owed", "", "", "", "", "", "", "", "", owedTotal]).font = { bold: true };

  // ── Agent 佣金 (CP58) ────────────────────────────────────────────────────────
  type Ag = { name: string; ic: string; code: string; bank: string; total: number; count: number };
  const agents = new Map<string, Ag>();
  for (const c of commissions) {
    const key = c.agent?.userCode ?? c.agentName;
    let a = agents.get(key);
    if (!a) {
      a = { name: c.agent?.name ?? c.agentName, ic: c.agent?.ic ?? "", code: c.agent?.userCode ?? "", bank: [c.agent?.bankName, c.agent?.bankAccountNumber].filter(Boolean).join(" "), total: 0, count: 0 };
      agents.set(key, a);
    }
    a.total += n(c.commAmount);
    a.count += 1;
  }
  const cp = sheet(
    wb,
    "Agent 佣金 CP58",
    `Agent 佣金 ${label}（CP58：每个 Agent 一张，3 月 31 日前给；全年超过 RM${WHT_107D_THRESHOLD.toLocaleString()} → 明年起扣 2%，107D）`,
    ["Agent", "IC", "用户编号 User", "银行 Bank", "几张合同 Contracts", "佣金合计 Total", "107D 2% 预扣"],
    [24, 16, 12, 28, 12, 14, 34],
    [5]
  );
  const agentList = [...agents.values()].sort((a, b) => b.total - a.total);
  for (const a of agentList) {
    cp.addRow([a.name, a.ic || "（没有 IC，请补）", a.code, a.bank, a.count, a.total, needsWht107D(a.total) ? "超过 RM100,000：明年付他的佣金要扣 2%" : ""]);
  }
  cp.addRow([]);
  cp.addRow(["明细 Detail"]).font = { bold: true };
  cp.addRow(["Agent", "发放日期 Paid", "合同 Contract", "Room code", "租客 Tenant", "佣金 Amount"]).font = { bold: true };
  for (const c of commissions) {
    const r = cp.addRow([c.agent?.name ?? c.agentName, day(c.commPaidAt), c.contractCode, roomText(c.room.roomCode), c.tenantName, n(c.commAmount)]);
    r.getCell(6).numFmt = MONEY;
  }

  // ── 维修工钱 ─────────────────────────────────────────────────────────────────
  const wk = sheet(
    wb,
    "维修工钱 Repairs pay",
    `维修工钱 ${label}（按付款日期；自己的师傅 + 外包）`,
    ["付款日期 Paid", "报修单 Job", "Room code", "工作 Job", "谁做 Worker", "IC", "自己 / 外包", "单据 Invoice", "金额 Amount"],
    [13, 13, 14, 30, 20, 16, 12, 40, 13],
    [8]
  );
  for (const j of jobs) {
    const w = j.assignedWorkerId ? workers.get(j.assignedWorkerId) : undefined;
    wk.addRow([
      day(j.costPaidAt),
      j.requestCode,
      roomText(j.roomCode),
      j.title,
      w?.name ?? j.assignedTo ?? "",
      w?.ic ?? "",
      j.workerType === "IN_HOUSE" ? "自己 In-house" : j.workerType === "OUTSOURCED" ? "外包 Outsourced" : "",
      j.invoiceUrl ?? "",
      n(j.cost),
    ]);
  }
  const workerTotals = totalsBy(jobs, (j) => (j.assignedWorkerId ? workers.get(j.assignedWorkerId)?.name : null) ?? j.assignedTo ?? "-", (j) => n(j.cost));
  wk.addRow([]);
  wk.addRow(["每人合计 Per person"]).font = { bold: true };
  for (const [who, total] of workerTotals) wk.addRow([who, "", "", "", "", "", "", "", total]);

  // ── 汇总 (first sheet) ───────────────────────────────────────────────────────
  sm.columns = [{ width: 46 }, { width: 16 }, { width: 60 }];
  const title = sm.addRow([`Bliss Rooms — 会计导出 ${label}`]);
  title.font = { bold: true, size: 14 };
  sm.addRow([`期间 ${from} 至 ${to}（Enterprise 报税用 Form B / P，按公历年）`]);
  const line = (a: string, v?: number, note = "", bold = false) => {
    const r = sm.addRow([a, v ?? "", note]);
    if (v !== undefined) r.getCell(2).numFmt = MONEY;
    if (bold) r.font = { bold: true };
  };
  const total = pnl.unitsTotal;
  sm.addRow([]);
  line("收入 Revenue（P&L）", undefined, "", true);
  for (const [k, v] of byType) line(`  ${k}`, v);
  line("收入合计 Total revenue", total.revenueTotal, "跟 P&L 一样（押金、预收不算收入）", true);
  sm.addRow([]);
  line("成本 Costs（P&L）", undefined, "", true);
  line("  屋主租金 Owner rent", total.ownerRent, "包租单位，按月算");
  line("  屋主分成 Landlord share", total.landlordShare, "代管单位");
  for (const [k, v] of expenseByCat) line(`  ${k}`, v, "看「支出明细」");
  if (total.legacyMaintenance) line("  维修（旧记录）", total.legacyMaintenance);
  if (total.legacyCommission) line("  Agent 佣金（旧记录）", total.legacyCommission);
  line("成本合计 Total costs", total.costTotal + pnl.overhead.costTotal, "", true);
  sm.addRow([]);
  line("净利润 Net profit", pnl.companyNet, "跟 P&L 页一样", true);
  sm.addRow([]);
  line("其他（不是收入）Not income", undefined, "", true);
  line("  收到的押金 Deposits received", byClass.get("DEPOSIT") ?? 0, "负债，要退给租客");
  line("  预收 Advance / credit", byClass.get("ADVANCE") ?? 0, "多付的钱，之后抵账单");
  line("  期末欠租客的押金 Deposits owed at end", owedTotal, "看「押金负债」", true);
  if (forfeitedTotal) line("  没收的押金 Forfeited deposits", forfeitedTotal, "⚠️ 不用退，要算收入；P&L 还没算进去，报税时请加进收入");
  sm.addRow([]);
  line("Agent 佣金 Commission paid", agentList.reduce((s, a) => s + a.total, 0), `${agentList.length} 个 Agent，每人一张 CP58（看「Agent 佣金 CP58」）`, true);
  const over = agentList.filter((a) => needsWht107D(a.total));
  if (over.length) line(`  超过 RM${WHT_107D_THRESHOLD.toLocaleString()} 的 Agent`, undefined, `${over.map((a) => a.name).join("、")}：明年付佣金要扣 2%（107D）`);
  line("维修工钱 Repairs paid", jobs.reduce((s, j) => s + n(j.cost), 0), "看「维修工钱」", true);
  sm.addRow([]);
  sm.addRow(["SST：住宅出租不用收服务税。e-Invoice：年营业额 RM300 万以下不强制（2026 年 9 月 1 日起）。最后以 LHDN 为准。"]).font = { italic: true, color: { argb: "FF888888" } };

  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
