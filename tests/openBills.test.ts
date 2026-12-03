/**
 * 规则锁 — 未清账单（docs/RULES.md 第 5 条）：管理层首页、未清账单页、楼盘概况都用 openBillsOf，
 * 跟合同自己的还欠一定对得上。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openBillsOf, sumOpen } from "@/lib/openBills";
import { computeBillBreakdown } from "@/lib/billBreakdown";
import { holdsDeposit, isNewCash } from "@/lib/cashRows";

const contract = { securityDeposit: 1500, utilitiesDeposit: 375, adminFee: 200, accessCardDeposit: 100, carparkRental: 0, roomRental: 750, bookingForfeitedAt: null };
let seq = 0;
const row = (type: string, amountDue: number, amountPaid: number, status: string, dueDate: string | null = null) => ({
  paymentCode: `PY-${String(++seq).padStart(4, "0")}`,
  type,
  amountDue,
  amountPaid,
  status,
  dueDate,
});
const paidAll = () => [
  row("DEPOSIT", 1500, 1500, "Paid"),
  row("UTILITIES", 375, 375, "Paid"),
  row("ADMIN_FEE", 200, 200, "Paid"),
  row("ACCESS_CARD", 100, 100, "Paid"),
  row("RENTAL", 750, 750, "Paid"),
];

test("未清账单：被拒绝的一次付清交易单（不是账单）不算欠", () => {
  const rows = [...paidAll(), row("RENTAL", 750, 750, "REJECTED")];
  assert.deepEqual(openBillsOf(contract, rows, false), []);
});

test("未清账单：账单的钱已经用别的收款记了 → 不算欠，跟合同还欠一样", () => {
  const moveIn = paidAll();
  const feb = row("RENTAL", 750, 0, "PENDING", "2027-02-05");
  const rows = [...moveIn, feb, row("RENTAL", 750, 750, "Paid")]; // Agent 收款没选那张单
  assert.equal(computeBillBreakdown(contract, rows, false).totalOutstanding, 0);
  assert.deepEqual(openBillsOf(contract, rows, false), []);
  // 还没收 → 欠 750
  const owed = openBillsOf(contract, [...moveIn, feb], false);
  assert.deepEqual(sumOpen(owed), { count: 1, amount: 750 });
});

test("未清账单：电费这类账单 = 账单金额 − 已付", () => {
  const elec = row("ELECTRIC", 82.5, 0, "PENDING", "2027-01-05");
  const owed = openBillsOf(contract, [...paidAll(), elec], false);
  assert.deepEqual(sumOpen(owed), { count: 1, amount: 82.5 });
});

test("续约带过来的押金、预付租金抵扣：不是新收的钱；押金只算一次", () => {
  assert.equal(isNewCash({ method: "续约带过来 Carried Over" }), false);
  assert.equal(isNewCash({ method: "Booking Fee 抵扣" }), false);
  assert.equal(isNewCash({ method: null }), true);
  assert.equal(isNewCash({ method: "Bank Transfer" }), true);
  const carry = { method: "续约带过来 Carried Over" };
  // 新合同还没签：押金还在旧合同
  assert.equal(holdsDeposit({ ...carry, contract: { status: "PENDING_SIGN" } }), false);
  assert.equal(holdsDeposit({ method: null, contract: { status: "ACTIVE" } }), true);
  // 签了：旧合同 RENEWED 不算，新合同算
  assert.equal(holdsDeposit({ method: null, contract: { status: "RENEWED" } }), false);
  assert.equal(holdsDeposit({ ...carry, contract: { status: "ACTIVE" } }), true);
});
