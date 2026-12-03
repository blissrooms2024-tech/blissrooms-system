/**
 * 规则锁 — 总款 / 已收 / 还欠（docs/RULES.md 第 5 条）。
 * 3 个 session（Agent、租客、管理层）看到的还欠都从 computeBillBreakdown 来；这里锁住它的例子。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeBillBreakdown, billsStillOwed, planBillTidy, depositsOwed, type PaymentFieldsForBreakdown } from "@/lib/billBreakdown";

// Pixel City room: RM800/month, deposit 2 months, utilities half a month, access card, admin fee RM250.
const contract = { securityDeposit: 1600, utilitiesDeposit: 400, adminFee: 250, accessCardDeposit: 100, carparkRental: 0, roomRental: 800, bookingForfeitedAt: null };

type Row = PaymentFieldsForBreakdown & { notes?: string };
let seq = 0;
const row = (type: string, amountDue: number, amountPaid: number, status: string, dueDate: string | null = null): Row => ({
  paymentCode: `PY-${String(++seq).padStart(4, "0")}`,
  type,
  amountDue,
  amountPaid,
  status,
  dueDate,
});
const paid = (type: string, amount: number) => row(type, amount, amount, "Paid");
const bill = (type: string, amount: number, dueDate = "2026-12-05") => row(type, amount, 0, "PENDING", dueDate);
const owing = (rows: Row[]) => computeBillBreakdown(contract, rows, false).totalOutstanding;
const item = (rows: Row[], it: string) => computeBillBreakdown(contract, rows, false).breakdown.find((b) => b.item === it)!;

/** The rule before this fix: every row's amountDue was a charge. Only the items the rows touch. */
function oldOwing(rows: Row[]) {
  const ref: Record<string, number> = { DEPOSIT: 1600, UTILITIES: 400, ADMIN_FEE: 250, ACCESS_CARD: 100, CARPARK: 0, RENTAL: 800 };
  let total = 0;
  for (const it of new Set(rows.map((p) => p.type))) {
    const r = rows.filter((p) => p.type === it);
    const due = Math.max(ref[it], r.reduce((s, p) => s + Number(p.amountDue), 0));
    const pd = r.filter((p) => p.status === "Paid").reduce((s, p) => s + Number(p.amountPaid), 0);
    total += Math.max(due - pd, 0);
  }
  return Math.round(total * 100) / 100;
}

/** Booking RM800 recorded when the contract is opened (deposit first). */
const booking = () => [paid("DEPOSIT", 800)];
/** The balance, item by item, as 收款 records it. */
const balance = () => [paid("DEPOSIT", 800), paid("UTILITIES", 400), paid("ADMIN_FEE", 250), paid("ACCESS_CARD", 100), paid("RENTAL", 800)];

test("还欠：booking + balance 都记了 = 付清", () => {
  assert.equal(owing([...booking()]), 2350);
  assert.equal(owing([...booking(), ...balance()]), 0);
});

test("CT0091：租客自己上传了 balance（等审核），Agent 也记了同一笔 → 不再显示还欠", () => {
  const tenantSlip = [
    row("DEPOSIT", 800, 800, "PENDING_REVIEW"),
    row("UTILITIES", 400, 400, "PENDING_REVIEW"),
    row("ADMIN_FEE", 250, 250, "PENDING_REVIEW"),
    row("ACCESS_CARD", 100, 100, "PENDING_REVIEW"),
    row("RENTAL", 800, 800, "PENDING_REVIEW"),
  ];
  const rows = [...booking(), ...tenantSlip, ...balance()];
  assert.equal(oldOwing(rows), 2350); // 以前：等审核的那笔被当成新账单
  assert.equal(owing(rows), 0);
  assert.equal(item(rows, "DEPOSIT").reviewing, 800);
  // 等审核的不算已收，也不算总款
  assert.equal(owing([...booking(), ...tenantSlip]), 2350);
  // 被拒绝的也一样
  assert.equal(owing([...booking(), ...tenantSlip.map((p) => ({ ...p, status: "REJECTED" })), ...balance()]), 0);
});

test("租客分 2 次付（自己上传，都批准了）→ 付清", () => {
  const rows = [...booking(), row("DEPOSIT", 800, 500, "Paid"), row("DEPOSIT", 300, 300, "Paid")];
  assert.equal(oldOwing(rows) > 0, true); // 以前会卡住
  assert.equal(item(rows, "DEPOSIT").outstanding, 0);
});

test("押金账单只是「请付」：开了全额账单，再收 balance，不会多算", () => {
  const rows = [...booking(), bill("DEPOSIT", 1600), paid("DEPOSIT", 800)];
  assert.equal(item(rows, "DEPOSIT").due, 1600);
  assert.equal(item(rows, "DEPOSIT").outstanding, 0);
  // 那张账单已经付清了（钱记在别的收款）
  const owed = billsStillOwed(contract, rows, false);
  assert.equal(owed.get(rows[1].paymentCode), 0);
  // 账单加起来比合同多，才以账单为准
  assert.equal(item([bill("ACCESS_CARD", 200)], "ACCESS_CARD").due, 200);
});

test("续约 Admin Fee 账单分 2 次付 → 付清", () => {
  const rows = [bill("ADMIN_FEE", 250), paid("ADMIN_FEE", 100), paid("ADMIN_FEE", 150)];
  assert.equal(item(rows, "ADMIN_FEE").outstanding, 0);
  assert.equal(oldOwing(rows) > 0, true);
});

test("房租：合同月租 = 预付的那个月，每月账单加上去；只付一部分会正确扣掉", () => {
  const prorata = bill("RENTAL", 774.19, "2026-12-02");
  // 收 balance 时 Pro-rata 账单付清了，剩下的记在预付
  const atMoveIn = [{ ...prorata, status: "Paid", amountPaid: 774.19 }, paid("RENTAL", 25.81)];
  assert.equal(item(atMoveIn, "RENTAL").outstanding, 0);
  const waivedJan = { ...row("RENTAL", 0, 0, "Paid", "2027-01-05"), method: "Booking Fee 抵扣" };
  const feb = bill("RENTAL", 800, "2027-02-05");
  const rows = [...atMoveIn, waivedJan, feb];
  assert.equal(item(rows, "RENTAL").outstanding, 800);
  assert.equal(oldOwing(rows), 800); // 跟以前一样
  const part = paid("RENTAL", 500);
  assert.equal(item([...rows, part], "RENTAL").outstanding, 300);
  assert.equal(oldOwing([...rows, part]), 800); // 以前：付了 500 还是欠 800
  assert.equal(billsStillOwed(contract, [...rows, part], false).get(feb.paymentCode), 30000);
});

test("预付租金抵扣那一行是 RM0 记号：不多算总款 / 已收，没付的预付租金照样显示还欠", () => {
  const marker = { ...row("RENTAL", 0, 0, "Paid", "2027-01-05"), method: "Booking Fee 抵扣" };
  // 预付租金收了：总款 800、已收 800（以前那一行记 800，变成总款 1600、已收 1600）
  const paidAdvance = [paid("RENTAL", 800), marker];
  assert.equal(item(paidAdvance, "RENTAL").due, 800);
  assert.equal(item(paidAdvance, "RENTAL").paid, 800);
  assert.equal(item(paidAdvance, "RENTAL").outstanding, 0);
  // 预付租金还没收：还欠 800（以前那一行记 800 已付，把它盖掉了）
  assert.equal(item([marker], "RENTAL").outstanding, 800);
});

test("Pro-rata 账单没办法一次付清（分 2 次收）→ 付清，账单可以整理掉", () => {
  const prorata = bill("RENTAL", 774.19, "2026-12-02");
  const rows = [prorata, paid("RENTAL", 450), paid("RENTAL", 350)];
  assert.equal(oldOwing(rows), 774.19); // 以前：钱收齐了还欠 774.19
  assert.equal(item(rows, "RENTAL").outstanding, 0);
  assert.equal(billsStillOwed(contract, rows, false).get(prorata.paymentCode), 0);

  const steps = planBillTidy(contract, rows, false);
  assert.deepEqual(
    steps.map((s) => s.kind),
    ["split", "attach", "deleteBill"]
  );
});

test("整理账单不会改变总款 / 已收 / 还欠", () => {
  const cases: Row[][] = [
    [bill("RENTAL", 774.19, "2026-12-02"), paid("RENTAL", 450), paid("RENTAL", 350)],
    [...booking(), bill("DEPOSIT", 1600), paid("DEPOSIT", 800)],
    [bill("ADMIN_FEE", 250), paid("ADMIN_FEE", 100), paid("ADMIN_FEE", 150)],
    [paid("RENTAL", 800), bill("RENTAL", 800, "2027-02-05"), paid("RENTAL", 500), bill("RENTAL", 800, "2027-03-05"), paid("RENTAL", 800)],
  ];
  for (const rows of cases) {
    const before = computeBillBreakdown(contract, rows, false);
    const after = applyTidy(rows);
    assert.deepEqual(computeBillBreakdown(contract, after, false), before);
    // 整理后没有「其实已经付清」的账单
    for (const [, c] of billsStillOwed(contract, after, false)) assert.equal(c > 0, true);
  }
});

test("押金还欠只看押金、水电押金、门卡押金", () => {
  const rows = [...booking(), paid("DEPOSIT", 800), paid("UTILITIES", 400)];
  assert.equal(depositsOwed(computeBillBreakdown(contract, rows, false)), 100);
});

/** Applies planBillTidy the way the database step does. */
function applyTidy(rows: Row[]): Row[] {
  let out = rows.map((p) => ({ ...p }));
  const find = (p: Row) => out.find((x) => x.paymentCode === p.paymentCode)!;
  let next = 9000;
  for (const s of planBillTidy(contract, rows, false)) {
    if (s.kind === "attach") find(s.row).dueDate = s.bill.dueDate;
    if (s.kind === "split") {
      const r = find(s.row);
      r.amountPaid = Math.round((Number(r.amountPaid) - s.amount) * 100) / 100;
      r.amountDue = Math.max(Math.round((Number(r.amountDue) - s.amount) * 100) / 100, Number(r.amountPaid));
      out.push({ ...r, paymentCode: `PY-${next++}`, amountDue: s.amount, amountPaid: s.amount, dueDate: s.bill.dueDate, status: "Paid" });
    }
    if (s.kind === "shrinkBill") find(s.bill).amountDue = s.amountDue;
    if (s.kind === "deleteBill") out = out.filter((x) => x.paymentCode !== s.bill.paymentCode);
  }
  return out;
}

test("正常的合同：还欠跟以前一样", () => {
  const settled = (p: Row) => ({ ...p, status: "Paid", amountPaid: p.amountDue });
  const flows: Row[][] = [
    // 新合同：booking + balance + 每月房租
    [...booking(), ...balance(), settled(bill("RENTAL", 800, "2027-01-05")), bill("RENTAL", 800, "2027-02-05")],
    // 旧合同导入：入住时全部已收，之后每月账单
    [paid("DEPOSIT", 1600), paid("UTILITIES", 400), paid("ADMIN_FEE", 250), paid("ACCESS_CARD", 100), paid("RENTAL", 800), settled(bill("RENTAL", 800, "2026-11-05")), bill("RENTAL", 800, "2026-12-05")],
    // 续约：押金带过来，续约费账单付了，每月账单
    [paid("DEPOSIT", 1600), paid("UTILITIES", 400), paid("ACCESS_CARD", 100), settled(bill("ADMIN_FEE", 250)), bill("RENTAL", 800, "2027-01-05")],
    // Pro-rata 账单 + 预付 + 首月抵扣 + 下个月
    [settled(bill("RENTAL", 774.19, "2026-12-02")), paid("RENTAL", 25.81), settled(bill("RENTAL", 800, "2027-01-05")), bill("RENTAL", 800, "2027-02-05")],
    // 租客上传交易单，Admin 批准
    [...booking(), row("DEPOSIT", 800, 800, "Paid"), row("UTILITIES", 400, 400, "Paid")],
    // 什么都还没付
    [bill("RENTAL", 774.19, "2026-12-02")],
  ];
  const touched = (rows: Row[]) =>
    computeBillBreakdown(contract, rows, false).breakdown.filter((b) => rows.some((p) => p.type === b.item)).reduce((s, b) => s + b.outstanding, 0);
  for (const rows of flows) assert.equal(Math.round(touched(rows) * 100) / 100, oldOwing(rows));
});

test("每月房租单：第一个完整的月用预付租金，之前的月是 Pro-rata，不开单", async () => {
  const { monthlyRentAction, firstFullPeriod } = await import("@/lib/rentSchedule");
  // 开始 2/12/2026（数据库存的是马来西亚日期的前一天 16:00Z）
  const start = "2026-12-01T16:00:00.000Z";
  assert.equal(firstFullPeriod(start), "2027-01");
  assert.equal(monthlyRentAction({ commencementDate: start, periodMonth: "2026-12", advanceUnused: true }), "skip");
  assert.equal(monthlyRentAction({ commencementDate: start, periodMonth: "2027-01", advanceUnused: true }), "advance");
  assert.equal(monthlyRentAction({ commencementDate: start, periodMonth: "2027-02", advanceUnused: false }), "bill");
  // 开始 1/12：12 月就是第一个完整的月
  assert.equal(monthlyRentAction({ commencementDate: "2026-11-30T16:00:00.000Z", periodMonth: "2026-12", advanceUnused: true }), "advance");
  // 续约、旧合同（没有预付）：照常开单
  assert.equal(monthlyRentAction({ commencementDate: "2026-12-31T16:00:00.000Z", periodMonth: "2027-01", advanceUnused: false }), "bill");
  // 没有开始日：跟以前一样，第一张单用预付
  assert.equal(monthlyRentAction({ commencementDate: null, periodMonth: "2027-01", advanceUnused: true }), "advance");
});
