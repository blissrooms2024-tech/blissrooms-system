/**
 * 规则锁 — docs/RULES.md 里的每一条规则，在这里都有例子。
 * 改了规则、这里的例子不对了，`npm run test:rules` 会报错（GitHub 上每个 PR 也会自动跑）。
 * 规则真的要改：先问 Chloe，再三个一起改 —— 规则的那个函数、docs/RULES.md、这个文件。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contractExpiry, firstFullMonth, monthsBetween, myDay, renewalDates, parseDay, isoDay } from "@/lib/tenure";
import { computeContractDefaults, prorataFor, CONTRACT_DEFAULT_RULES, DEPOSIT_PLANS, depositPlanOf } from "@/lib/contractDefaults";
import { computeQuote, QUOTE_DEFAULTS, quoteDefaultsFor, type QuoteInput } from "@/lib/quote";
import { autoCommission, tenureOf, autoCommissionApplies, COMMISSION_DEPOSIT_TYPES, commissionView, forfeitCommission } from "@/lib/commission";
import { forfeitPlan } from "@/lib/forfeit";
import { computeBillBreakdown, depositsOwed, DEPOSIT_ITEMS } from "@/lib/billBreakdown";
import { RULES, FEES } from "@/lib/config";
import { fmtDate } from "@/lib/format";
import { roomRef, unitRef } from "@/lib/roomRef";

test("到期日：开始日 + 租期，推到月尾", () => {
  assert.equal(contractExpiry("2026-10-15", 12), "2027-10-31");
  assert.equal(contractExpiry("2026-12-01", 12), "2027-11-30");
  assert.equal(contractExpiry("2026-12-02", 12), "2027-12-31");
  assert.equal(contractExpiry("2026-12-02", 6), "2027-06-30");
  assert.equal(contractExpiry("2027-01-31", 1), "2027-02-28");
  assert.equal(contractExpiry("2028-01-31", 1), "2028-02-29");
  assert.equal(contractExpiry("", 12), "");
});

test("月数：开始日是 1 号那个月算，不是 1 号那个月是 Pro-rata", () => {
  assert.equal(monthsBetween("2026-12-01", "2027-11-30"), 12);
  assert.equal(monthsBetween("2027-01-01", "2027-12-31"), 12);
  assert.equal(monthsBetween("2026-12-02", "2027-12-31"), 12);
  assert.equal(monthsBetween("2026-12-02", "2027-12-01"), 12);
  assert.equal(monthsBetween("2027-01-15", "2027-07-14"), 6);
  assert.equal(monthsBetween("2026-12-02", "2027-11-30"), 11);
  assert.equal(monthsBetween("2027-03-01", "2027-05-31"), 3);
  assert.equal(monthsBetween("2027-12-31", "2027-01-01"), 0);
});

test("月数和到期日两个方向一定对得上（每一天、1 到 36 个月）", () => {
  const from = parseDay("2026-01-01")!;
  const to = parseDay("2028-12-31")!;
  for (let t = from; t <= to; t += 86_400_000) {
    const start = isoDay(t);
    for (let n = 1; n <= 36; n++) {
      assert.equal(monthsBetween(start, contractExpiry(start, n)), n, `${start} + ${n}`);
    }
  }
});

test("续约：旧到期日的第二天开始，同样推到月尾", () => {
  assert.deepEqual(renewalDates("2026-12-31", 12), { start: "2027-01-01", end: "2027-12-31" });
  // Stored at Malaysian midnight (16:00 UTC the day before) = 28 Feb 2027 in Malaysia.
  assert.deepEqual(renewalDates("2027-02-27T16:00:00.000Z", 12), { start: "2027-03-01", end: "2028-02-29" });
  assert.deepEqual(renewalDates("2027-06-30T00:00:00.000Z", 6), { start: "2027-07-01", end: "2027-12-31" });
});

test("日期一律按马来西亚日期", () => {
  assert.equal(myDay("2026-12-01T16:00:00.000Z"), "2026-12-02");
  assert.equal(myDay("2026-12-02T00:00:00.000Z"), "2026-12-02");
  assert.equal(myDay("2026-12-02"), "2026-12-02");
  assert.equal(fmtDate("2026-12-01T16:00:00.000Z"), "02/12/2026");
  assert.equal(fmtDate("2026-12-02T00:00:00.000Z"), "02/12/2026");
  assert.equal(fmtDate("2026-12-02"), "02/12/2026");
});

test("Pro-rata：入住日算到那个月尾 × (月租 ÷ 那个月的天数)", () => {
  assert.deepEqual(prorataFor("2026-10-15", 3100), { days: 17, monthDays: 31, end: "2026-10-31", amount: 1700 });
  assert.deepEqual(prorataFor("2026-12-02", 750), { days: 30, monthDays: 31, end: "2026-12-31", amount: 725.81 });
  assert.equal(firstFullMonth("2026-12-02"), "2027-01-01");
  assert.equal(firstFullMonth("2027-01-01"), "2027-01-01");
});

test("押金规则跟楼盘走：标准、Pixel/Nikka、Midah Ria/1 World", () => {
  const plan = (k: string | null) => {
    const p = depositPlanOf(k);
    return [p.securityMonths, p.utilitiesMonths, p.advanceMonths, p.accessCardSets * p.accessCardPerSet, p.adminFee];
  };
  //                        押金 水电押 预付 门卡 Admin Fee
  assert.deepEqual(plan(null), [1, 0.5, 1, 100, 200]);
  assert.deepEqual(plan("STANDARD"), [1, 0.5, 1, 100, 200]);
  assert.deepEqual(plan("TWO_MONTHS"), [2, 0.5, 1, 100, 250]);
  assert.deepEqual(plan("TWO_MONTHS_NO_UTILITIES"), [2, 0, 1, 100, 200]);
  assert.deepEqual(plan("whatever"), [1, 0.5, 1, 100, 200]);
  assert.equal(Object.keys(DEPOSIT_PLANS).length, 3);
  assert.equal(CONTRACT_DEFAULT_RULES.tenureMonths, 12);
  assert.equal(FEES.RENEWAL, 200);

  const at = (depositPlan: string | null) =>
    computeContractDefaults({ roomRental: 750, carparkRental: 150, moveInDate: "2026-12-02", commencementDate: "2026-12-02", tenureMonths: 12, prorata: true, depositPlan });
  // Pixel / Nikka: carpark not counted in the deposits.
  const px = at("TWO_MONTHS");
  assert.deepEqual([px.securityDeposit, px.utilitiesDeposit, px.accessCardDeposit, px.adminFee], [1500, 375, 100, 250]);
  const mr = at("TWO_MONTHS_NO_UTILITIES");
  assert.deepEqual([mr.securityDeposit, mr.utilitiesDeposit, mr.accessCardDeposit, mr.adminFee], [1500, 0, 100, 200]);
  const std = at(null);
  assert.deepEqual([std.securityDeposit, std.utilitiesDeposit, std.accessCardDeposit, std.adminFee], [750, 375, 100, 200]);
  assert.equal(px.expiredDate, "2027-12-31");
  assert.equal(px.prorataDays, 30);
  assert.equal(px.prorataAmount, 870.97);
  // No start date picked yet → no expiry (never guessed from move-in).
  assert.equal(computeContractDefaults({ roomRental: 750, carparkRental: 0, moveInDate: "2026-12-02", commencementDate: "", tenureMonths: 12 }).expiredDate, "");
});

test("报价跟开新合同算出来一样（每一套押金规则）", () => {
  for (const plan of [null, "TWO_MONTHS", "TWO_MONTHS_NO_UTILITIES"]) {
    const qd = quoteDefaultsFor(plan);
    const q: QuoteInput = {
      roomCode: "PXC-05",
      propertyName: "Pixel City",
      roomRent: 750,
      carparkRent: 150,
      carparkLabel: null,
      depositIncludesCarpark: qd.depositIncludesCarpark,
      securityMonths: qd.securityMonths,
      utilitiesMonths: qd.utilitiesMonths,
      advanceMonths: qd.advanceMonths,
      accessCardSets: qd.accessCardSets,
      accessCardPerSet: qd.accessCardPerSet,
      adminFee: qd.adminFee,
      moveInDate: "2026-12-02",
      commencementDate: "2026-12-02",
      chargeProrata: true,
      tenureMonths: 12,
      payBy: null,
    };
    const r = computeQuote(q);
    const d = computeContractDefaults({ roomRental: 750, carparkRental: 150, moveInDate: "2026-12-02", commencementDate: "2026-12-02", tenureMonths: 12, prorata: true, depositPlan: plan });
    const line = (k: string) => r.lines.find((l) => l.key === k)?.amount ?? 0;
    assert.equal(r.ok, true);
    assert.equal(line("security"), d.securityDeposit, `security ${plan}`);
    assert.equal(line("utilities"), d.utilitiesDeposit, `utilities ${plan}`);
    assert.equal(line("prorata"), d.prorataAmount);
    assert.equal(line("accessCard"), d.accessCardDeposit);
    assert.equal(line("adminFee"), d.adminFee, `admin fee ${plan}`);
    assert.equal(r.tenancyEnd, d.expiredDate);
    assert.equal(r.advanceFrom, "2027-01-01");
    assert.equal(r.advanceTo, "2027-01-31");
  }
  assert.deepEqual(QUOTE_DEFAULTS, quoteDefaultsFor(null));
  // The start date is picked by hand, never guessed.
  const base = quoteDefaultsFor(null);
  const q0: QuoteInput = { roomCode: "X", propertyName: "", roomRent: 750, carparkRent: 0, carparkLabel: null, ...base, moveInDate: "2026-12-02", commencementDate: "", chargeProrata: true, payBy: null };
  assert.equal(computeQuote(q0).error, "NO_START");
});

test("Agent 佣金：合约月数 ÷ 12 × 月租（房租 + 车位）", () => {
  assert.equal(autoCommission({ roomRental: 750, tenureMonths: 12 }).amount, 750);
  // 车位也算（Chloe 2/12/2026）：RM750 + RM150，12 个月 → RM900；6 个月 → RM450
  assert.equal(autoCommission({ roomRental: 750, carparkRental: 150, tenureMonths: 12 }).amount, 900);
  assert.equal(autoCommission({ roomRental: 750, carparkRental: 150, tenureMonths: 6 }).amount, 450);
  assert.equal(autoCommission({ roomRental: 750, tenureMonths: 6 }).amount, 375);
  assert.equal(autoCommission({ roomRental: 750, tenureMonths: 8 }).amount, 500);
  assert.equal(autoCommission({ roomRental: 750, tenureMonths: 3 }).amount, 187.5);
  // No 租期 filled in → months from the dates, by the same rule (2/12/2026–31/12/2027 = 12).
  assert.equal(tenureOf({ tenureMonths: null, commencementDate: "2026-12-02", expiredDate: "2027-12-31" }), 12);
  assert.equal(autoCommission({ roomRental: 750, tenureMonths: null, commencementDate: "2026-12-02", expiredDate: "2027-12-31" }).amount, 750);
  const base = { agentName: "Barry", status: "ACTIVE", agentSignature: "x", roomRental: 750 };
  assert.equal(autoCommissionApplies({ ...base, moveInDate: "2026-12-02" }), true);
  assert.equal(autoCommissionApplies({ ...base, moveInDate: "2026-11-30" }), false);
  assert.equal(autoCommissionApplies({ ...base, moveInDate: "2026-12-02", renewedFromContractId: "CT0001" }), false);
});

test("押金 = 押金 + 水电押金 + 门卡押金（入住、Agent、佣金都一样）", () => {
  assert.deepEqual([...DEPOSIT_ITEMS], ["DEPOSIT", "UTILITIES", "ACCESS_CARD"]);
  assert.deepEqual([...COMMISSION_DEPOSIT_TYPES], [...DEPOSIT_ITEMS]);
  const contract = { securityDeposit: 1500, utilitiesDeposit: 375, adminFee: 200, accessCardDeposit: 100, carparkRental: 0, roomRental: 750, bookingForfeitedAt: null };
  const b = computeBillBreakdown(contract, [{ type: "DEPOSIT", amountDue: 1500, amountPaid: 1500, status: "Paid", dueDate: null, paymentCode: "PY-0001" }], false);
  assert.equal(depositsOwed(b), 475);
});

test("快到期 = 60 天内（每个页面都一样）", () => {
  assert.equal(RULES.EXPIRING_SOON_DAYS, 60);
  assert.equal("NOTICE_MONTHS" in RULES, false);
});

test("Room code = 楼盘代号 + 单位号码 + 房间号；单位代号 = 楼盘代号 + 单位号码", () => {
  const unit = { buildingCode: "PXC", unitNo: "25-03", unitName: "Pixel City", propertyCode: "PXC" };
  assert.equal(roomRef({ ...unit, roomCode: "PXC-05" }), "PXC250305");
  assert.equal(roomRef({ ...unit, roomCode: "PXC-CP1", isCarpark: true }), "PXC2503CP1");
  assert.equal(unitRef(unit), "PXC2503");
  assert.equal(unitRef({ buildingCode: "PC", unitNo: "A-09-07" }), "PCA0907");
  assert.equal(unitRef({ buildingCode: null, unitNo: "25-03" }), null);
});

test("租客取消 + 没收 Booking：Agent 拿半个月租金（房租 + 车位），马上待发；这张合同还欠 = 0", () => {
  // 半个月租金 = (房租 + 车位) ÷ 2，没有上限
  assert.equal(forfeitCommission({ roomRental: 750 }), 375);
  assert.equal(forfeitCommission({ roomRental: 750, carparkRental: 150 }), 450);
  assert.equal(forfeitCommission({ roomRental: 801, carparkRental: 0 }), 400.5);

  const base = { agentName: "Barry", status: "TERMINATED", agentSignature: null, tenantSignature: null, roomRental: 750, moveInDate: "2026-11-20", commAmount: null, commStatus: null };
  // 不管哪天订的都算（这张入住日在 1/12/2026 之前）；没取消就没有
  assert.equal(autoCommissionApplies({ ...base, bookingForfeitedAt: "2026-12-02" }), true);
  assert.equal(autoCommissionApplies(base), false);
  // 公司开的、续约的没有
  assert.equal(autoCommissionApplies({ ...base, agentName: "BLISS ROOMS ENTERPRISE", bookingForfeitedAt: "2026-12-02" }), false);
  assert.equal(autoCommissionApplies({ ...base, renewedFromContractId: "CT0001", bookingForfeitedAt: "2026-12-02" }), false);
  // 马上「待发」：不用等入住、押金
  const v = commissionView({ ...base, bookingForfeitedAt: "2026-12-02" }, true, { movedIn: false, depositsOwed: 1500 });
  assert.equal(v?.amount, 375);
  assert.equal(v?.state, "READY");
  assert.equal(v?.forfeited, true);
  // 「改金额」还是可以改
  assert.equal(commissionView({ ...base, bookingForfeitedAt: "2026-12-02", commAmount: 300 }, true, { movedIn: false, depositsOwed: 0 })?.amount, 300);

  // 还欠 = 0：收到的 Booking 没收（总款 = 已收），剩下的不用再付
  const contract = { securityDeposit: 1500, utilitiesDeposit: 375, adminFee: 200, accessCardDeposit: 100, carparkRental: 0, roomRental: 750, bookingForfeitedAt: "2026-12-02" };
  const booking = [{ type: "DEPOSIT", amountDue: 750, amountPaid: 750, status: "Paid", dueDate: null, paymentCode: "PY-0001" }];
  const b = computeBillBreakdown(contract, booking, false);
  assert.deepEqual([b.totalDue, b.totalPaid, b.totalOutstanding], [750, 750, 0]);
  assert.equal(computeBillBreakdown({ ...contract, bookingForfeitedAt: null }, booking, false).totalOutstanding, 2175);

  // 按之前先看：收了多少、取消几张账单、佣金多少；不能取消的说原因
  const ok = forfeitPlan(
    { ...base, status: "PENDING_SIGN" },
    [{ status: "Paid", amountDue: 750, amountPaid: 750 }, { status: "PENDING", amountDue: 750, amountPaid: 0 }],
    false
  );
  assert.deepEqual([ok.ok, ok.received, ok.cancel.count, ok.cancel.amount, ok.commission?.amount], [true, 750, 1, 750, 375]);
  const got = [{ status: "Paid", amountDue: 750, amountPaid: 750 }];
  assert.match(forfeitPlan({ ...base, status: "ACTIVE", agentSignature: "x" }, got, true).why ?? "", /入住/);
  assert.match(forfeitPlan({ ...base, status: "PENDING_SIGN" }, [], false).why ?? "", /还没有收到 Booking/);
  assert.match(forfeitPlan({ ...base, status: "PENDING_SIGN" }, [...got, { status: "PENDING_REVIEW", amountDue: 0, amountPaid: 500 }], false).why ?? "", /等审核/);
  assert.match(forfeitPlan({ ...base, status: "MOVED_OUT", agentSignature: "x" }, got, false).why ?? "", /结束/);
  assert.match(forfeitPlan({ ...base, status: "ACTIVE" }, got, false).why ?? "", /旧合同/);
});
