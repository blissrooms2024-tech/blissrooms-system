/**
 * 规则锁 — docs/RULES.md 里的每一条规则，在这里都有例子。
 * 改了规则、这里的例子不对了，`npm run test:rules` 会报错（GitHub 上每个 PR 也会自动跑）。
 * 规则真的要改：先问 Chloe，再三个一起改 —— 规则的那个函数、docs/RULES.md、这个文件。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contractExpiry, firstFullMonth, monthsBetween, myDay, renewalDates, parseDay, isoDay } from "@/lib/tenure";
import { computeContractDefaults, prorataAllowed, prorataFor, CONTRACT_DEFAULT_RULES, DEPOSIT_PLANS, depositPlanOf } from "@/lib/contractDefaults";
import { computeQuote, QUOTE_DEFAULTS, quoteDefaultsFor, type QuoteInput } from "@/lib/quote";
import { autoCommission, tenureOf, autoCommissionApplies, COMMISSION_DEPOSIT_TYPES, commissionView, forfeitCommission } from "@/lib/commission";
import { forfeitPlan } from "@/lib/forfeit";
import { billsStillOwed, computeBillBreakdown, depositsOwed, DEPOSIT_ITEMS } from "@/lib/billBreakdown";
import { RULES, FEES } from "@/lib/config";
import { fmtDate } from "@/lib/format";
import { agreementRoomCode, codeHit, codeKey, roomNo, roomRef, unitRef } from "@/lib/roomRef";
import { FINE_PER_DAY, billsToFine, fineBillPlan, daysOverdue, overdueActionFor, overdueJobApplies, remindToday, dueReminderFor, DUE_SOON_DAYS } from "@/lib/lateFees";
import { staleDraftAction } from "@/lib/draftRules";
import { amendmentError, describeChanges, feesForPeriod, parseChanges, rentForPeriod } from "@/lib/amendments";
import { contractUtilDefaults, CONTRACT_UTIL_FLAG } from "@/lib/utilityDefaults";
import { checkCodes, newClashes, suggestBuildingCode, buildingCodeError, unitCodeFixed, type CodeUnit } from "@/lib/codeCheck";
import { agentSeesExpiring, followUpDue, followUpError, followUpWarning, renewalState, showOnRenewalList, staffSeesExpiring, NEXT_FOLLOW_UP_DAYS, defaultNextOn } from "@/lib/renewalFollowUp";
import { digestOf } from "@/lib/todoText";
import { autoLetterStageFor, letterDeadline, overdueRentLetter } from "@/lib/warningLetters";
import { splitSlipMoney } from "@/lib/slipApproval";
import { isCompressibleImage, isOversized, isPdf, MAX_PDF_BYTES, MAX_UPLOAD_BYTES } from "@/lib/imageUpload";
import { incomeMonth, inIncomeRange } from "@/lib/incomeMonth";
import { ADVANCE_METHOD } from "@/lib/rentSchedule";
import { assigneeLabel, canManageTechnicians, cleanCarPlate, cleanCarPlates, cleanScope, missingInfo, waNumber } from "@/lib/technicians";
import { OUTSOURCED_PHOTOS_REQUIRED, completionGaps, gapsText, overQuote, payBlock, payeeOf, paidDayError, receiptsOf, uploadLinkOpen, uploadSlotsFor, voucherCode, voucherPrefix, wageFromFiles, wagesTotal, canPayWages, canSeeWages } from "@/lib/repairWages";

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
  // 租约 1/12 开始、提早几天入住也算（Chloe 10/12/2026，CT-0091 入住 28/11）
  assert.equal(autoCommissionApplies({ ...base, moveInDate: "2026-11-28", commencementDate: "2026-12-01" }), true);
  assert.equal(autoCommissionApplies({ ...base, moveInDate: "2026-11-28", commencementDate: "2026-11-28" }), false);
  assert.equal(autoCommissionApplies({ ...base, moveInDate: null, commencementDate: "2026-12-01" }), true);
});

test("押金 = 押金 + 水电押金 + 门卡押金（入住、Agent、佣金都一样）", () => {
  assert.deepEqual([...DEPOSIT_ITEMS], ["DEPOSIT", "UTILITIES", "ACCESS_CARD"]);
  assert.deepEqual([...COMMISSION_DEPOSIT_TYPES], [...DEPOSIT_ITEMS]);
  const contract = { securityDeposit: 1500, utilitiesDeposit: 375, adminFee: 200, accessCardDeposit: 100, carparkRental: 0, roomRental: 750, prorataAmount: 0, bookingForfeitedAt: null };
  const b = computeBillBreakdown(contract, [{ type: "DEPOSIT", amountDue: 1500, amountPaid: 1500, status: "Paid", dueDate: null, paymentCode: "PY-0001" }], false);
  assert.equal(depositsOwed(b), 475);
});

test("预收余额拿去抵还欠，不另外放一格；记在某一项的钱就是那一项的收费（CT-0022）", () => {
  // 房租 RM1,500：押金 3000、水电押 750、Admin Fee 250、门卡 100 都付了；后来又收了续约行政费 RM200
  // （记成 Admin Fee），预收余额 RM100；12 月房租单 RM1,500 还没付（租客上传了交易单，等审核）
  const contract = { securityDeposit: 3000, utilitiesDeposit: 750, adminFee: 250, accessCardDeposit: 100, carparkRental: 0, roomRental: 1500, prorataAmount: 0, bookingForfeitedAt: null };
  const paid = (code: string, type: string, amt: number) => ({ type, amountDue: amt, amountPaid: amt, status: "Paid", dueDate: null, paymentCode: code });
  const payments = [
    paid("PY-0001", "DEPOSIT", 3000),
    paid("PY-0002", "UTILITIES", 750),
    paid("PY-0003", "ADMIN_FEE", 250),
    paid("PY-0004", "ACCESS_CARD", 100),
    paid("PY-0005", "RENTAL", 1500),
    paid("PY-0006", "ADMIN_FEE", 200),
    paid("PY-0007", "CREDIT", 100),
    { type: "RENTAL", amountDue: 1500, amountPaid: 1500, status: "PENDING_REVIEW", dueDate: "2026-12-05T00:00:00Z", paymentCode: "PY-0008" },
  ];
  const b = computeBillBreakdown(contract, payments, false);
  const admin = b.breakdown.find((r) => r.item === "ADMIN_FEE")!;
  assert.equal(admin.due, 450); // 续约行政费不是多付
  assert.equal(admin.outstanding, 0);
  assert.equal(b.totalDue, 7300);
  assert.equal(b.totalPaid, 5900); // 预收余额也是已收
  assert.equal(b.totalOutstanding, 1400);
  assert.equal(b.totalDue - b.totalPaid, b.totalOutstanding);
  assert.equal(b.breakdown.find((r) => r.item === "RENTAL")!.offset, 100);
  assert.equal(b.overpaid, 0);
  // 12 月房租单真正还欠 RM1,400（罚款、提醒信、租客页都用这个数）
  assert.equal(billsStillOwed(contract, payments, false).get("PY-0008"), 140000);
  // 批准了那张 RM1,500 的交易单 → 全部付清，预收余额剩 RM100 = 多付
  const approved = payments.map((p) => (p.paymentCode === "PY-0008" ? { ...p, status: "Paid" } : p));
  const a = computeBillBreakdown(contract, approved, false);
  assert.equal(a.totalOutstanding, 0);
  assert.equal(a.overpaid, 100);
});

test("续约行政费跟 Admin Fee 分开：合同上没有金额，开了账单多少就是应收多少", () => {
  const contract = { securityDeposit: 3000, utilitiesDeposit: 750, adminFee: 250, accessCardDeposit: 100, carparkRental: 0, roomRental: 1500, prorataAmount: 0, bookingForfeitedAt: null };
  const paid = (code: string, type: string, amt: number) => ({ type, amountDue: amt, amountPaid: amt, status: "Paid", dueDate: null, paymentCode: code });
  const base = [paid("PY-0001", "DEPOSIT", 3000), paid("PY-0002", "UTILITIES", 750), paid("PY-0003", "ADMIN_FEE", 250), paid("PY-0004", "ACCESS_CARD", 100), paid("PY-0005", "RENTAL", 1500)];
  // 没开续约行政费 → 不欠
  const none = computeBillBreakdown(contract, base, false);
  assert.equal(none.breakdown.find((r) => r.item === "RENEWAL_FEE"), undefined); // 没开就不列
  assert.equal(none.totalOutstanding, 0);
  // 开了 RM200 续约行政费单（还没付）→ 还欠 RM200，Admin Fee 还是 RM250
  const bill = { type: "RENEWAL_FEE", amountDue: 200, amountPaid: 0, status: "PENDING", dueDate: "2026-12-13T00:00:00Z", paymentCode: "PY-0006" };
  const b = computeBillBreakdown(contract, [...base, bill], false);
  assert.equal(b.breakdown.find((r) => r.item === "ADMIN_FEE")!.due, 250);
  assert.equal(b.breakdown.find((r) => r.item === "RENEWAL_FEE")!.due, 200);
  assert.equal(b.totalOutstanding, 200);
  assert.equal(billsStillOwed(contract, [...base, bill], false).get("PY-0006"), 20000);
  // CT-0022 那笔 RM200 改成续约行政费：Admin Fee RM250、续约行政费 RM200，总款一样 RM7,300
  const ct22 = [...base, paid("PY-0006", "RENEWAL_FEE", 200), paid("PY-0007", "CREDIT", 100)];
  const c = computeBillBreakdown(contract, ct22, false);
  assert.equal(c.breakdown.find((r) => r.item === "ADMIN_FEE")!.due, 250);
  assert.equal(c.breakdown.find((r) => r.item === "RENEWAL_FEE")!.paid, 200);
  assert.equal(c.totalDue, 5800);
  assert.equal(c.overpaid, 100);
  // 只罚房租、车位：续约行政费逾期只提醒
  assert.equal(billsToFine([{ ...bill, type: "RENEWAL_FEE" }] as never).length, 0);
});

test("迟交罚款、电费这些账单也算进总款 / 还欠", () => {
  const contract = { securityDeposit: 1500, utilitiesDeposit: 375, adminFee: 200, accessCardDeposit: 100, carparkRental: 0, roomRental: 750, prorataAmount: 0, bookingForfeitedAt: null };
  const paid = (code: string, type: string, amt: number) => ({ type, amountDue: amt, amountPaid: amt, status: "Paid", dueDate: null, paymentCode: code });
  const base = [paid("PY-0001", "DEPOSIT", 1500), paid("PY-0002", "UTILITIES", 375), paid("PY-0003", "ADMIN_FEE", 200), paid("PY-0004", "ACCESS_CARD", 100), paid("PY-0005", "RENTAL", 750)];
  const bill = (code: string, type: string, amt: number) => ({ type, amountDue: amt, amountPaid: 0, status: "PENDING", dueDate: "2026-12-05T00:00:00Z", paymentCode: code });
  const rent = bill("PY-0006", "RENTAL", 750);
  const fine = bill("PY-0007", "LATE_FEE", 30);
  const elec = bill("PY-0008", "ELECTRIC", 45.5);
  const b = computeBillBreakdown(contract, [...base, rent, fine, elec], false);
  assert.equal(b.breakdown.find((r) => r.item === "LATE_FEE")!.outstanding, 30);
  assert.equal(b.breakdown.find((r) => r.item === "ELECTRIC")!.outstanding, 45.5);
  assert.equal(b.totalOutstanding, 825.5); // 房租 750 + 罚款 30 + 电费 45.50
  assert.equal(b.totalDue - b.totalPaid, b.totalOutstanding);
  assert.equal(billsStillOwed(contract, [...base, rent, fine, elec], false).get("PY-0007"), 3000);
  // 罚款付了 → 还欠少 30；没有罚款、电费的合同不多出 RM0 的行
  const finePaid = { ...fine, amountPaid: 30, status: "Paid" };
  assert.equal(computeBillBreakdown(contract, [...base, rent, finePaid, elec], false).totalOutstanding, 795.5);
  assert.deepEqual(computeBillBreakdown(contract, base, false).breakdown.map((r) => r.item), ["DEPOSIT", "UTILITIES", "ADMIN_FEE", "ACCESS_CARD", "CARPARK", "RENTAL"]);
});

test("只租车位：收车位租金、押金、Admin Fee、门卡押；没有水电押、房租", () => {
  // 车位 RM130，押金 RM130、Admin Fee 0（可以填 0），门卡 RM100；水电押、房租就算有数字也不算
  const contract = { securityDeposit: 130, utilitiesDeposit: 65, adminFee: 0, accessCardDeposit: 100, carparkRental: 130, roomRental: 0, prorataAmount: 0, bookingForfeitedAt: null };
  const b = computeBillBreakdown(contract, [], true);
  assert.deepEqual([...b.items], ["DEPOSIT", "ADMIN_FEE", "RENEWAL_FEE", "ACCESS_CARD", "CARPARK", "OTHER", "LATE_FEE"]);
  assert.equal(b.totalDue, 360);
  assert.equal(depositsOwed(b), 230);
  // 车位合同上的房租单（以前开错的 RM0 单）不算欠：不罚、不提醒、不发警告信
  const rent0 = { type: "RENTAL", amountDue: 0, amountPaid: 0, status: "PENDING", dueDate: "2026-12-05T00:00:00Z", paymentCode: "PY-0009" };
  assert.equal(billsStillOwed(contract, [rent0], true).get("PY-0009"), 0);
  assert.equal(computeBillBreakdown(contract, [rent0], true).totalDue, 360);
});

test("快到期 = 60 天内（每个页面都一样）", () => {
  assert.equal(RULES.EXPIRING_SOON_DAYS, 60);
  assert.equal("NOTICE_MONTHS" in RULES, false);
});

test("Room code = 楼盘代号-单位号码-房间号；单位代号 = 楼盘代号-单位号码（Chloe 9/12/2026）", () => {
  const unit = { buildingCode: "PXC", unitNo: "25-03", unitName: "Pixel City", propertyCode: "PXC" };
  assert.equal(roomRef({ ...unit, roomCode: "PXC-05" }), "PXC-2503-05");
  assert.equal(roomRef({ ...unit, roomCode: "PXC-3" }), "PXC-2503-03");
  assert.equal(roomRef({ ...unit, roomCode: "PXC-CP1", isCarpark: true }), "PXC-2503-CP1");
  // 楼盘页的房间格子 show the Room code's last part (roomNo): 05, CP1; an old code keeps only its own number.
  assert.equal(roomNo("PXC-5", "PXC"), "05");
  assert.equal(roomNo("PXC-CP1", "PXC", true), "CP1");
  assert.equal(roomNo("PXC-1", "PXC", true), "CP01");
  assert.equal(roomNo("AMS-R1", "PCA0907"), "R1");
  assert.equal(unitRef(unit), "PXC-2503");
  assert.equal(unitRef({ buildingCode: "PC", unitNo: "A-09-07" }), "PC-A0907");
  assert.equal(roomRef({ buildingCode: "PC", unitNo: "A-09-07", propertyCode: "PCA0907", roomCode: "PCA0907-02" }), "PC-A0907-02");
  assert.equal(unitRef({ buildingCode: null, unitNo: "25-03" }), null);
  // 新开的单位：系统编号就是单位代号，房间的系统编号就是 Room code
  assert.equal(roomRef({ buildingCode: "PXC", unitNo: "25-03", propertyCode: "PXC-2503", roomCode: "PXC-2503-01" }), "PXC-2503-01");
  // 搜索：有没有横线都找得到
  assert.equal(codeKey("PXC-2503-05"), "PXC250305");
  assert.equal(codeHit("PXC-2503-05", "pxc250305"), true);
  assert.equal(codeHit("PXC-2503-05", "PXC-2503"), true);
  assert.equal(codeHit("PXC-2503-05", "2503 05"), true);
  assert.equal(codeHit("PXC-2503-05", "PXC-2504"), false);
});

test("合约上的房号：9/12/2026 以前签好的照旧（系统编号），之后签的、还没签的印 Room code", () => {
  assert.equal(agreementRoomCode("2026-12-08", "PXC-05", "PXC-2503-05"), "PXC-05");
  assert.equal(agreementRoomCode("2026-12-09", "PXC-05", "PXC-2503-05"), "PXC-2503-05");
  assert.equal(agreementRoomCode(null, "PXC-05", "PXC-2503-05"), "PXC-2503-05");
  // 还没有 Room code 的房间：照样印系统编号
  assert.equal(agreementRoomCode("2026-12-20", "PX2-03", null), "PX2-03");
});

test("罚款只罚房租、车位：每份合同每天 RM30，不管几张单逾期", () => {
  assert.equal(FINE_PER_DAY, 30);
  assert.equal(overdueActionFor("RENTAL"), "FINE");
  assert.equal(overdueActionFor("CARPARK"), "FINE");
  for (const t of ["DEPOSIT", "UTILITIES", "ACCESS_CARD", "ADMIN_FEE", "ELECTRIC", "DRYER", "AC", "OTHER"]) assert.equal(overdueActionFor(t), "REMIND", t);
  assert.equal(overdueActionFor("LATE_FEE"), "NONE"); // 罚款不会再被罚
  const bill = (paymentCode: string, contractId: string, type: string, dueDate: string) => ({ paymentCode, contractId, type, dueDate });
  const fines = billsToFine([
    bill("PY0099", "A", "CARPARK", "2026-11-05T00:00:00Z"),
    bill("PY0101", "A", "RENTAL", "2026-12-05T00:00:00Z"),
    bill("PY0100", "A", "RENTAL", "2026-11-05T00:00:00Z"),
    bill("PY0200", "A", "DEPOSIT", "2026-10-01T00:00:00Z"),
    bill("PY0300", "B", "CARPARK", "2026-12-05T00:00:00Z"),
    bill("PY0301", "B", "CARPARK", "2026-11-04T16:00:00Z"),
  ]);
  // 合同 A：房租 + 车位都逾期 → 一天只罚一次，挂在最旧那张（同一天先房租）；押金单不罚
  // 合同 B：只有车位逾期 → 也是一天 RM30，挂在最旧那张
  assert.deepEqual(fines.map((b) => b.paymentCode).sort(), ["PY0100", "PY0301"]);
});

test("其他逾期的单：第 1 天提醒，之后每 3 天一次；天数按马来西亚日期", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 10].map(remindToday), [false, true, false, false, true, false, false, true, true]);
  assert.equal(daysOverdue("2026-12-05T00:00:00Z", "2026-12-05"), 0); // 到期那天不算迟
  assert.equal(daysOverdue("2026-12-04T16:00:00Z", "2026-12-06"), 1); // 马来西亚 5/12 到期 → 6/12 迟 1 天
  assert.equal(daysOverdue("2026-12-05T00:00:00Z", "2026-12-07"), 2); // 7 号：警告信那天
  assert.equal(daysOverdue(null, "2026-12-07"), null);
});

test("合约结束了、租客账号停用了：不罚、不发信", () => {
  const on = { status: "ACTIVE" };
  for (const s of ["PENDING_SIGN", "ACTIVE", "EXPIRING"]) assert.equal(overdueJobApplies({ status: s }, on), true, s);
  for (const s of ["DRAFT", "PENDING_APPROVE", "EXPIRED", "MOVED_OUT", "TERMINATED", "RENEWED"]) assert.equal(overdueJobApplies({ status: s }, on), false, s);
  assert.equal(overdueJobApplies({ status: "ACTIVE" }, { status: "DISABLED" }), false);
  assert.equal(overdueJobApplies({ status: "ACTIVE" }, null), false);
});

test("草稿 3 天：没收钱的删掉放房；收了 Booking 的留着、房间不放", () => {
  assert.equal(RULES.DRAFT_AUTO_DELETE_DAYS, 3);
  assert.equal(staleDraftAction({ paymentCount: 0 }), "DELETE");
  assert.equal(staleDraftAction({ paymentCount: 2 }), "KEEP_AND_REMIND");
});

test("到期、搬走、退押金的天数", () => {
  assert.equal(RULES.LEASE_EXPIRY_GRACE_DAYS, 5); // 第 6 天停用租客账号
  assert.equal(RULES.MOVE_OUT_WINDOW_DAYS, 14);
  assert.equal(RULES.RENEWAL_LIST_HIDE_AFTER_DAYS, 10);
  assert.equal(RULES.DEPOSIT_REFUND_DAYS, 30);
});

test("谁可以当负责 Agent：账号有 Agent 身份的人（不管现在用哪个身份）", async () => {
  const { isAgentUser, AGENT_USERS_WHERE } = await import("@/lib/agents");
  assert.equal(isAgentUser({ role: "AGENT" }), true);
  assert.equal(isAgentUser({ role: "ADMIN", roles: ["ADMIN", "AGENT"] }), true);
  assert.equal(isAgentUser({ role: "ADMIN", roles: ["ADMIN"] }), false);
  assert.equal(isAgentUser({ role: "TENANT", roles: ["TENANT"] }), false);
  assert.deepEqual(AGENT_USERS_WHERE, { roles: { has: "AGENT" } });
});

test("身份：一个账号可以有几个身份；登入后选一个，只能做那个身份的事", async () => {
  const { isBossUser, BOSS_USERS_WHERE, roleNames, rolesOf, hasRole, normaliseRoles } = await import("@/lib/roles");
  // 现在用哪个身份 = session 的 role：用 Admin 身份时没有 Boss 的权力，要切换到 Boss
  assert.equal(isBossUser({ role: "BOSS" }), true);
  assert.equal(isBossUser({ role: "ADMIN" }), false);
  // 账号有哪些身份
  const lai = { role: "ADMIN", roles: ["ADMIN", "BOSS", "AGENT"] };
  assert.deepEqual(rolesOf(lai), ["BOSS", "ADMIN", "AGENT"]);
  assert.equal(hasRole(lai, "BOSS"), true);
  assert.equal(hasRole(lai, "WORKER"), false);
  assert.deepEqual(rolesOf({ role: "TENANT" }), ["TENANT"]); // 旧账号只有 role
  assert.deepEqual(BOSS_USERS_WHERE, { roles: { has: "BOSS" } });
  assert.deepEqual(roleNames(lai, { ADMIN: "Admin", BOSS: "Boss", AGENT: "Agent" }), ["Boss", "Admin", "Agent"]);
  // 存的时候：主要身份排第一，不认识的不要，空的不行
  assert.deepEqual(normaliseRoles(["AGENT", "ADMIN", "X"], "ADMIN"), { role: "ADMIN", roles: ["ADMIN", "AGENT"] });
  assert.deepEqual(normaliseRoles(["WORKER", "TENANT"]), { role: "TENANT", roles: ["TENANT", "WORKER"] });
  assert.equal(normaliseRoles([]), null);
});

test("身份：登入时只有一个身份直接进；几个身份先选；被拿掉的身份退回去重选", async () => {
  process.env.AUTH_SECRET ??= "test-secret";
  const { signInRole, withAccountRoles } = await import("@/lib/auth/session");
  assert.deepEqual(signInRole({ role: "AGENT", roles: ["AGENT"] }), { role: "AGENT", roles: ["AGENT"], pickRole: false });
  assert.deepEqual(signInRole({ role: "ADMIN", roles: ["ADMIN", "WORKER"] }), { role: "ADMIN", roles: ["ADMIN", "WORKER"], pickRole: true });
  const s = { sub: "u1", userCode: "U1", name: "A", email: "a@x", verified: true };
  // 用 Worker 身份中，账号还有 Worker → 照用
  assert.deepEqual(withAccountRoles({ ...s, role: "WORKER" }, { role: "ADMIN", roles: ["ADMIN", "WORKER"] }), { ...s, role: "WORKER", roles: ["ADMIN", "WORKER"], pickRole: false });
  // Admin 把 Worker 拿掉了 → 只剩一个就用它
  assert.equal(withAccountRoles({ ...s, role: "WORKER" }, { role: "ADMIN", roles: ["ADMIN"] }).role, "ADMIN");
  // 还剩几个 → 重新选
  assert.equal(withAccountRoles({ ...s, role: "WORKER" }, { role: "ADMIN", roles: ["ADMIN", "AGENT"] }).pickRole, true);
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
  const contract = { securityDeposit: 1500, utilitiesDeposit: 375, adminFee: 200, accessCardDeposit: 100, carparkRental: 0, roomRental: 750, prorataAmount: 0, bookingForfeitedAt: "2026-12-02" };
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

test("合同修改：签了才生效；新月租从那个月起，预付的那个月照原本", () => {
  const base = { roomRental: 750, carparkRental: 150 };
  const a = (changes: object, signedAt: string | null, status = "SIGNED") => ({ status, signedAt, changes });
  const up = a({ rent: { room: 800, from: "2027-03" } }, "2027-01-10T00:00:00Z");
  // 还没签（或取消）的不算
  assert.deepEqual(rentForPeriod(base, [a({ rent: { room: 800, from: "2027-03" } }, null, "SENT")], "2027-04"), { room: 750, carpark: 150 });
  assert.deepEqual(rentForPeriod(base, [up], "2027-02"), { room: 750, carpark: 150 });
  assert.deepEqual(rentForPeriod(base, [up], "2027-03"), { room: 800, carpark: 150 });
  // 车位 0 = 不再收；房租不变
  assert.deepEqual(rentForPeriod(base, [up, a({ rent: { carpark: 0, from: "2027-05" } }, "2027-02-01T00:00:00Z")], "2027-06"), { room: 800, carpark: 0 });
  // 两份都改：先看哪个月开始，同一个月看谁后签
  const later = a({ rent: { room: 820, from: "2027-01" } }, "2027-02-01T00:00:00Z");
  assert.equal(rentForPeriod(base, [up, later], "2027-02").room, 820);
  assert.equal(rentForPeriod(base, [up, later], "2027-04").room, 800);
});

test("合同修改：每月固定费用，金额 0 = 从那个月起停", () => {
  const add = { status: "SIGNED", signedAt: "2027-01-01T00:00:00Z", changes: { fees: [{ label: "清洁费", amount: 50, from: "2027-02" }] } };
  const stop = { status: "SIGNED", signedAt: "2027-03-01T00:00:00Z", changes: { fees: [{ label: "清洁费", amount: 0, from: "2027-05" }] } };
  assert.deepEqual(feesForPeriod([add], "2027-01"), []);
  assert.deepEqual(feesForPeriod([add], "2027-02"), [{ label: "清洁费", amount: 50 }]);
  assert.deepEqual(feesForPeriod([add, stop], "2027-04"), [{ label: "清洁费", amount: 50 }]);
  assert.deepEqual(feesForPeriod([add, stop], "2027-05"), []);
});

test("合同修改：检查和租客看到的说明", () => {
  const contract = { commencementDate: "2026-12-02", firstFullMonth: "2027-01" };
  const ok = { title: "调整月租", details: "从三月起房租调到 RM800", changes: parseChanges({ rent: { room: 800, from: "2027-03" } }) };
  assert.equal(amendmentError(ok, contract), null);
  assert.equal(amendmentError({ ...ok, title: " " }, contract), "请写标题（例如：调整月租）");
  // 预付的那个月（1/2027）照原本的，最早从下个月改
  assert.match(amendmentError({ ...ok, changes: parseChanges({ rent: { room: 800, from: "2027-01" } }) }, contract) ?? "", /最早从 2\/2027/);
  assert.equal(amendmentError({ ...ok, changes: parseChanges({ rent: { room: 800, from: "2027-02" } }) }, contract), null);
  assert.match(amendmentError({ ...ok, changes: parseChanges({ expiry: "2026-11-30" }) }, contract) ?? "", /开始日之后/);
  assert.deepEqual(describeChanges(parseChanges({ rent: { room: 800, from: "2027-03" }, expiry: "2027-12-31" }), { room: 750, carpark: 0, expiry: "2027-11-30" }, "zh"), [
    "从 3/2027 起每月：房租 RM800.00（原本 RM750.00）",
    "到期日改成 31/12/2027（原本 30/11/2027）",
  ]);
  // 坏的资料不会出错，直接丢掉
  assert.deepEqual(parseChanges({ rent: { room: "x", from: "2027-3" }, expiry: "2027-02-30", fees: [{ label: "", amount: 5, from: "2027-01" }] }), {});
});

test("代号检查：每个楼盘都要有代号、每个单位都要有单位号码，每间房才有 Room code", () => {
  const pixel = { id: "b1", name: "Pixel City Sentral", code: "PXC" };
  const cemara = { id: "b2", name: "Pangsapuri Cemara", code: null };
  const units: CodeUnit[] = [
    { propertyCode: "U1", name: "09-06, Residensi Piksel Permaisuri", building: pixel, unitNo: "09-06", rooms: [{ roomCode: "U1-05" }] },
    { propertyCode: "U2", name: "Cemara A-09-07", building: cemara, unitNo: "A-09-07", rooms: [{ roomCode: "U2-01" }] },
    // 单位号码没存：Room code 暂时从名字认出来，但还是要存好才固定
    { propertyCode: "U3", name: "27-01 Pixel", building: pixel, unitNo: null, rooms: [{ roomCode: "U3-01" }] },
    // 还没放进楼盘（楼盘名字 = 单位自己的名字）
    { propertyCode: "U4", name: "New unit", building: { id: "b3", name: "New unit", code: null }, unitNo: null, rooms: [{ roomCode: "U4-01" }] },
    // 测试单位、停用的单位不用代号
    { propertyCode: "T1", name: "Testing01", status: "Testing", building: null, unitNo: null, rooms: [{ roomCode: "T1-01" }] },
    { propertyCode: "X1", name: "Old unit", status: "Inactive", building: null, unitNo: null, rooms: [{ roomCode: "X1-01" }] },
  ];
  const c = checkCodes(units);
  assert.equal(c.ok, false);
  assert.deepEqual(c.buildingsWithoutCode.map((b) => [b.name, b.suggested]), [["Pangsapuri Cemara", "PC"]]);
  assert.deepEqual(c.unitsNotPlaced.map((u) => u.propertyCode), ["U4"]);
  assert.deepEqual(c.unitsWithoutUnitNo.map((u) => [u.propertyCode, u.guess]), [["U3", "27-01"], ["U4", null]]);
  assert.deepEqual(c.roomsWithoutCode.map((r) => [r.propertyCode, r.reason]), [["U2", "NO_BUILDING_CODE"], ["U4", "NO_BUILDING"]]);
  assert.deepEqual(c.testUnits, ["T1"]);
  assert.deepEqual(c.counts, { buildings: 2, units: 4, rooms: 4, roomsWithCode: 2 });

  const done = checkCodes([
    { propertyCode: "U1", name: "09-06", building: pixel, unitNo: "09-06", rooms: [{ roomCode: "U1-05" }, { roomCode: "U1-CP1", isCarpark: true }] },
  ]);
  assert.equal(done.ok, true);
  assert.deepEqual(done.counts, { buildings: 1, units: 1, rooms: 2, roomsWithCode: 2 });
});

test("代号不能重复：同一个楼盘的单位号码、全部房间的 Room code", () => {
  const pixel = { id: "b1", name: "Pixel City Sentral", code: "PXC" };
  const cemara = { id: "b2", name: "Pangsapuri Cemara", code: "PC" };
  const other = { id: "b3", name: "Other Condo", code: "PCA" };
  const c = checkCodes([
    { propertyCode: "U1", name: "09-06", building: pixel, unitNo: "09-06", rooms: [{ roomCode: "U1-01" }] },
    { propertyCode: "U2", name: "9-6", building: pixel, unitNo: "9-6", rooms: [{ roomCode: "U2-02" }] },
    // PC + A-09-07 跟 PCA + 09-07：PC-A0907 / PCA-0907 只差横线的位置，搜索时一样 → 算重复
    { propertyCode: "U3", name: "A-09-07", building: cemara, unitNo: "A-09-07", rooms: [{ roomCode: "U3-01" }] },
    { propertyCode: "U4", name: "09-07", building: other, unitNo: "09-07", rooms: [{ roomCode: "U4-01" }] },
    // 同一个单位，房号 6 和 06 是同一个 Room code
    { propertyCode: "U5", name: "10-01", building: pixel, unitNo: "10-01", rooms: [{ roomCode: "U5-6" }, { roomCode: "U5-06" }] },
  ]);
  // 9-6 跟 09-06 是同一个单位号码（写法不同）：算重复，也要改成统一写法
  assert.deepEqual(c.sameUnitNo, [{ building: "Pixel City Sentral", unitNo: "09-06", units: ["U1", "U2"] }]);
  assert.deepEqual(c.untidyUnitNo, [{ propertyCode: "U2", name: "9-6", unitNo: "9-6", tidy: "09-06" }]);
  assert.deepEqual(c.sameRoomCode.map((g) => g.ref).sort(), ["PC-A0907-01 / PCA-0907-01", "PXC-1001-06"]);
  assert.equal(c.ok, false);
});

test("代号固定：改代号前先检查会不会重复；设好楼盘代号 + 单位号码的单位，改要先确认", () => {
  const cemara = { id: "b2", name: "Pangsapuri Cemara", code: "PC" };
  const before: CodeUnit[] = [
    { propertyCode: "U3", name: "A-09-07", building: cemara, unitNo: "A-09-07", rooms: [{ roomCode: "U3-01" }] },
    { propertyCode: "U4", name: "09-07", building: { id: "b3", name: "Other Condo", code: null }, unitNo: "09-07", rooms: [{ roomCode: "U4-01" }] },
  ];
  const after = before.map((u) => (u.propertyCode === "U4" ? { ...u, building: { ...u.building!, code: "PCA" } } : u));
  assert.deepEqual(newClashes(before, after), ["Room code PC-A0907-01 / PCA-0907-01 会重复（U3-01、U4-01）"]);
  assert.deepEqual(newClashes(before, before), []);
  assert.equal(unitCodeFixed(before[0]), true);
  assert.equal(unitCodeFixed(before[1]), false); // 楼盘还没代号 → 还没固定，可以直接改
  assert.equal(unitCodeFixed({ building: cemara, unitNo: null }), false);
});

test("楼盘代号：2 到 6 个英文字母或数字；建议用 Chloe 给的代号", () => {
  assert.equal(buildingCodeError("P"), "楼盘代号要 2 到 6 个英文字母或数字");
  assert.equal(buildingCodeError("pxc"), null);
  assert.equal(buildingCodeError("1W"), null);
  assert.equal(suggestBuildingCode("Residensi Piksel Permaisuri"), "PXC");
  assert.equal(suggestBuildingCode("Pixel City Sentral"), "PXC");
  assert.equal(suggestBuildingCode("Nikka City Sentral"), "NCS");
  assert.equal(suggestBuildingCode("Majestic Maxim"), "MM");
  assert.equal(suggestBuildingCode("Pangsapuri Cemara"), "PC");
  assert.equal(suggestBuildingCode("Midah Ria Condominium"), "MR");
  assert.equal(suggestBuildingCode("Laman Midah"), "LMA"); // 不是 Midah Ria（Chloe 2/12 给 LMA）
  assert.equal(suggestBuildingCode("1 World"), "1W");
  assert.equal(suggestBuildingCode("Golden Triangle 1"), "GT1");
});

test("Pro-rata：入住日在第一个完整的月里面就没有 Pro-rata（那个月是预付租金）", () => {
  assert.equal(prorataAllowed("2026-12-01", "2026-12-02"), false); // 1 号开始、2 号入住（CT-0096）
  assert.equal(prorataAllowed("2026-12-01", "2026-12-01"), false);
  assert.equal(prorataAllowed("2026-12-01", "2026-11-25"), true); // 前一个月就入住：25–30/11
  assert.equal(prorataAllowed("2026-12-02", "2026-12-02"), true); // 不是 1 号开始：2–31/12
  assert.equal(prorataAllowed("", "2026-12-02"), true); // 还没选开始日：先不挡
  // 开合同的默认值：打了勾也不算
  const input = { roomRental: 750, carparkRental: 0, moveInDate: "2026-12-02", tenureMonths: 12, prorata: true };
  assert.equal(computeContractDefaults({ ...input, commencementDate: "2026-12-01" }).prorataAmount, 0);
  assert.equal(computeContractDefaults({ ...input, commencementDate: "2026-12-02" }).prorataAmount, 725.81);
  assert.equal(computeContractDefaults({ ...input, moveInDate: "2026-11-25", commencementDate: "2026-12-01" }).prorataAmount, 150); // 6 天 × 750/30
  // 报价也一样，而且会说明为什么没有
  const base = quoteDefaultsFor(null);
  const q: QuoteInput = { roomCode: "X", propertyName: "", roomRent: 750, carparkRent: 0, carparkLabel: null, ...base, moveInDate: "2026-12-02", commencementDate: "2026-12-01", chargeProrata: true, payBy: null };
  const r = computeQuote(q);
  assert.equal(r.lines.some((l) => l.key === "prorata"), false);
  assert.equal(r.prorataNotNeeded, true);
  assert.equal(computeQuote({ ...q, commencementDate: "2026-12-02" }).prorataNotNeeded, false);
});

test("Pro-rata 另外加，不算在预付的那个月里面：总款 = 合约（CT-0101）", () => {
  // 房租 750 + 车位 130，开始 15/12/2026：Pro-rata 15–31/12 = 17 天 × 880/31 = RM482.58
  const contract = { securityDeposit: 750, utilitiesDeposit: 375, adminFee: 200, accessCardDeposit: 200, carparkRental: 130, roomRental: 750, prorataAmount: 482.58, bookingForfeitedAt: null };
  let n = 0;
  const r = (type: string, amountDue: number, amountPaid: number, status: string, dueDate: string | null = null) =>
    ({ type, amountDue, amountPaid, status, dueDate, paymentCode: `PY-${String(++n).padStart(4, "0")}` });
  const prorataBill = r("RENTAL", 482.58, 0, "PENDING", "2026-12-15"); // 开合同时开的 Pro-rata 单
  const booking = r("DEPOSIT", 650, 650, "Paid"); // Booking 先抵押金

  // 合约 Total Outstanding RM2,887.58；收了 Booking RM650 → 还欠 RM2,237.58（以前少了 Pro-rata：2,405 / 1,755）
  const now = computeBillBreakdown(contract, [prorataBill, booking], false);
  assert.deepEqual([now.totalDue, now.totalPaid, now.totalOutstanding], [2887.58, 650, 2237.58]);
  assert.equal(now.breakdown.find((b) => b.item === "RENTAL")?.due, 1232.58); // 预付 750 + Pro-rata 482.58
  assert.equal(billsStillOwed(contract, [prorataBill, booking], false).get(prorataBill.paymentCode), 48258); // Pro-rata 单全部还欠

  // 只照以前的还欠收 RM1,755（Pro-rata 单 + 预付的一部分）→ Pro-rata 还是欠着
  const short = [{ ...prorataBill, amountPaid: 482.58, status: "Paid" }, booking,
    r("DEPOSIT", 100, 100, "Paid"), r("UTILITIES", 375, 375, "Paid"), r("ADMIN_FEE", 200, 200, "Paid"),
    r("ACCESS_CARD", 200, 200, "Paid"), r("CARPARK", 130, 130, "Paid"), r("RENTAL", 267.42, 267.42, "Paid")];
  assert.equal(computeBillBreakdown(contract, short, false).totalOutstanding, 482.58);

  // 照合约收齐 RM2,237.58 → 还欠 0、没有「多付」
  const full = [{ ...prorataBill, amountPaid: 482.58, status: "Paid" }, booking,
    r("DEPOSIT", 100, 100, "Paid"), r("UTILITIES", 375, 375, "Paid"), r("ADMIN_FEE", 200, 200, "Paid"),
    r("ACCESS_CARD", 200, 200, "Paid"), r("CARPARK", 130, 130, "Paid"), r("RENTAL", 750, 750, "Paid")];
  const paid = computeBillBreakdown(contract, full, false);
  assert.deepEqual([paid.totalDue, paid.totalPaid, paid.totalOutstanding, paid.overpaid], [2887.58, 2887.58, 0, 0]);

  // 23/12 系统记 1 月「预付租金抵扣」（房租 + 车位）→ 还是 0，不多不少
  const jan = [...full, { ...r("RENTAL", 750, 750, "Paid", "2027-01-05") }, { ...r("CARPARK", 130, 130, "Paid", "2027-01-05") }];
  const after = computeBillBreakdown(contract, jan, false);
  assert.deepEqual([after.totalOutstanding, after.overpaid], [0, 0]);

  // 没有 Pro-rata 的合同照旧
  assert.equal(computeBillBreakdown({ ...contract, prorataAmount: 0 }, [booking], false).totalDue, 2405);
});


test("水电默认要付跟楼盘走，个别单位例外", () => {
  const none = { electric: false, aircond: false, dryer: false };
  assert.deepEqual(contractUtilDefaults("PXC", "27-01"), { ...none, dryer: true }); // Pixel City 收洗衣烘干
  assert.deepEqual(contractUtilDefaults("PXC", "9-6"), none); // 09-06 例外
  assert.deepEqual(contractUtilDefaults("MR", "A-1-1"), { ...none, dryer: true }); // Midah Ria
  assert.deepEqual(contractUtilDefaults("PC", "A-09-07"), { ...none, electric: true }); // Cemara 收电费
  assert.deepEqual(contractUtilDefaults("TLA", null), { ...none, electric: true });
  assert.deepEqual(contractUtilDefaults("PL", "1-1"), { ...none, electric: true });
  assert.deepEqual(contractUtilDefaults("NCS", "1-1"), none); // 没列的楼盘：都不勾
  assert.deepEqual(contractUtilDefaults(null, null), none);
  assert.equal(CONTRACT_UTIL_FLAG.LAUNDRY, "utilDryer");
});

test("续约跟进：最新的那一条就是现在的状况", () => {
  assert.equal(renewalState({}, null), "UNDECIDED");
  // 以前租客在系统按的（还没有跟进记录）照旧算
  assert.equal(renewalState({ renewalRequestedAt: "2026-11-20" }, null), "RENEW_REQUESTED");
  assert.equal(renewalState({ moveOutNoticeDate: "2027-01-31" }, null), "MOVING_OUT");
  // 有记录就看最新那一条：租客按了「我要续约」，后来 Admin 记「公司不续」→ 要搬走
  assert.equal(renewalState({ renewalRequestedAt: "2026-11-20" }, { status: "COMPANY_NOT_RENEWING" }), "MOVING_OUT");
  assert.equal(renewalState({}, { status: "NOT_RENEWING" }), "MOVING_OUT");
  for (const s of ["WAITING", "CONSIDERING", "UNREACHABLE"]) assert.equal(renewalState({}, { status: s }), "FOLLOWING_UP", s);
  assert.equal(renewalState({}, { status: "RENEWING" }), "RENEW_REQUESTED");
  // 已经开了续约合同 = 要续约
  assert.equal(renewalState({ renewalOpened: true }, { status: "WAITING" }), "RENEW_REQUESTED");
});

test("续约跟进：还在等的一定要有下次跟进日期；日期不能乱填", () => {
  const today = "2026-12-02";
  assert.equal(NEXT_FOLLOW_UP_DAYS, 3);
  assert.equal(defaultNextOn(today), "2026-12-05");
  assert.equal(followUpError({ status: "WAITING", nextOn: "2026-12-05" }, today), null);
  assert.equal(followUpError({ status: "RENEWING", months: 12 }, today), null);
  assert.equal(followUpError({ status: "NOT_RENEWING" }, today), null); // 有结果就不用下次跟进
  assert.match(followUpError({ status: "CONSIDERING" }, today)?.zh ?? "", /几号回复/);
  assert.match(followUpError({ status: "UNREACHABLE", nextOn: "2026-12-01" }, today)?.zh ?? "", /过去/);
  assert.match(followUpError({ status: "WAITING", nextOn: "2026-12-05", contactedOn: "2026-12-03" }, today)?.zh ?? "", /还没到/);
  assert.match(followUpError({ status: "RENEWING", months: 0 }, today)?.zh ?? "", /1 到 60/);
  assert.match(followUpError({ status: "MAYBE" }, today)?.zh ?? "", /请选/);
  // 下次跟进在到期之后：可以存，但提醒
  assert.ok(followUpWarning({ status: "CONSIDERING", nextOn: "2027-01-05" }, "2026-12-31"));
  assert.equal(followUpWarning({ status: "CONSIDERING", nextOn: "2026-12-20" }, "2026-12-31"), null);
});

test("续约跟进：跟进日到了才提醒，只看最新那一条、还在等的", () => {
  const today = "2026-12-05";
  assert.deepEqual(followUpDue({ status: "WAITING", nextOn: "2026-12-05" }, today), { daysLate: 0 });
  assert.deepEqual(followUpDue({ status: "CONSIDERING", nextOn: "2026-12-03" }, today), { daysLate: 2 });
  assert.equal(followUpDue({ status: "WAITING", nextOn: "2026-12-06" }, today), null);
  assert.equal(followUpDue({ status: "RENEWING", nextOn: null }, today), null);
  assert.equal(followUpDue(null, today), null);
  // 负责人早上的 email 也列出来（算进总数）
  const d = digestOf([], [], today, [{ code: "CT-0001", title: "PXC2503-01 Ali", dueDate: "2026-12-03", statusLabel: "考虑中" }]);
  assert.equal(d.total, 1);
  assert.equal(d.renewals[0].daysLate, 2);
});

test("续约管理：60 天内 + 有跟进的；过期 10 天后还在等的留到有结果", () => {
  const today = "2026-12-02";
  assert.equal(showOnRenewalList({ expiredDate: "2027-01-31" }, "UNDECIDED", false, today), true); // 60 天
  assert.equal(showOnRenewalList({ expiredDate: "2027-02-01" }, "UNDECIDED", false, today), false); // 61 天
  assert.equal(showOnRenewalList({ expiredDate: "2027-02-01" }, "FOLLOWING_UP", true, today), true); // 早问了也列出来
  assert.equal(showOnRenewalList({ expiredDate: "2026-11-22" }, "UNDECIDED", false, today), true); // 过期 10 天
  assert.equal(showOnRenewalList({ expiredDate: "2026-11-21" }, "UNDECIDED", false, today), false); // 过期 11 天
  assert.equal(showOnRenewalList({ expiredDate: "2026-11-21" }, "FOLLOWING_UP", true, today), true);
  assert.equal(showOnRenewalList({ expiredDate: "2026-11-21" }, "RENEW_REQUESTED", true, today), true); // 还没开新合同
  assert.equal(showOnRenewalList({ expiredDate: "2026-11-21" }, "MOVING_OUT", true, today), false); // 有结果了
});

test("Agent 空房的「快到期」：租客要续约的不显示；不续约的提早显示", () => {
  const today = "2026-12-02";
  assert.equal(agentSeesExpiring("2026-12-31", "UNDECIDED", today), true);
  assert.equal(agentSeesExpiring("2026-12-31", "FOLLOWING_UP", today), true);
  assert.equal(agentSeesExpiring("2026-12-31", "RENEW_REQUESTED", today), false);
  assert.equal(agentSeesExpiring("2027-03-31", "MOVING_OUT", today), true); // 不到 60 天也显示
  assert.equal(agentSeesExpiring("2027-03-31", "UNDECIDED", today), false);
  assert.equal(agentSeesExpiring("2026-12-01", "MOVING_OUT", today), false); // 过了到期日：房间已经放回空房
});

test("楼盘页的「快到期」小点（管理层）：60 天内到期、还没开续约合同（第 7 条）", () => {
  const today = "2026-12-09";
  assert.equal(staffSeesExpiring("2026-12-31", false, today), true);
  assert.equal(staffSeesExpiring("2027-02-07", false, today), true); // 第 60 天
  assert.equal(staffSeesExpiring("2027-02-08", false, today), false); // 第 61 天
  assert.equal(staffSeesExpiring("2026-12-09", false, today), true); // 今天到期
  assert.equal(staffSeesExpiring("2026-12-08", false, today), false); // 过了到期日：房间已经放回空房
  assert.equal(staffSeesExpiring("2026-12-31", true, today), false); // 续约合同已经开了
});

test("报销：谁报、谁批、谁付（第 17 条）", async () => {
  const c = await import("@/lib/claims");
  const boss = { sub: "u1", role: "BOSS" };
  // 股东（账号有 Boss 身份）用 Boss 或 Admin 身份都可以批（Admin 身份 Chloe 12/12/2026 加）；只有 Admin 身份的账号不行
  const yx = { sub: "u2", role: "BOSS", roles: ["BOSS", "ADMIN", "AGENT"] };
  const yxAsAdmin = { sub: "u2", role: "ADMIN", roles: ["BOSS", "ADMIN", "AGENT"] };
  const yxAsAgent = { sub: "u2", role: "AGENT", roles: ["BOSS", "ADMIN", "AGENT"] };
  const admin = { sub: "u3", role: "ADMIN", roles: ["ADMIN"] };
  const agent = { sub: "u4", role: "AGENT" };
  assert.equal(c.canSubmitClaims(agent), true);
  assert.equal(c.canSubmitClaims({ role: "WORKER" }), true);
  assert.equal(c.canSubmitClaims({ role: "TENANT" }), false);
  assert.equal(c.canClaimForOthers(admin), true);
  assert.equal(c.canClaimForOthers(agent), false);
  // 股东批，自己的也可以（Chloe 2/12/2026）
  assert.equal(c.canApproveClaim(yx, { submittedById: "u4" }), true);
  assert.equal(c.canApproveClaim(yx, { submittedById: "u2" }), true);
  assert.equal(c.canApproveClaim(boss, { submittedById: "u2" }), true);
  assert.equal(c.canApproveClaim(admin, { submittedById: "u4" }), false);
  assert.equal(c.canApproveClaim(yxAsAdmin, { submittedById: "u4" }), true);
  assert.equal(c.canApproveClaim(yxAsAdmin, { submittedById: "u2" }), true);
  assert.equal(c.canApproveClaim(yxAsAgent, { submittedById: "u4" }), false);
  assert.equal(c.canApproveClaims({ role: "ADMIN" }), false); // 旧账号没有 roles：只算 Admin
  // 付款：股东都可以（Boss 或 Admin 身份），包括自己的
  assert.equal(c.canPayClaim(yx), true);
  assert.equal(c.canPayClaim(yxAsAdmin), true);
  assert.equal(c.canPayClaim(admin), false);
});

test("报销：状态和修改（第 17 条）", async () => {
  const c = await import("@/lib/claims");
  assert.equal(c.submitterCanEdit("PENDING"), true);
  assert.equal(c.submitterCanEdit("RETURNED"), true);
  assert.equal(c.submitterCanEdit("APPROVED"), false);
  assert.equal(c.bossEditNeedsReason("APPROVED"), true);
  assert.equal(c.bossEditNeedsReason("PAID"), true);
  assert.equal(c.bossEditNeedsReason("PENDING"), false);
  assert.equal(c.statusAfterEdit("RETURNED", false), "PENDING");
  assert.equal(c.statusAfterEdit("APPROVED", true), "PENDING");
  assert.equal(c.statusAfterEdit("APPROVED", false), "APPROVED");
  assert.equal(c.statusAfterEdit("PAID", true), "PAID");
  assert.equal(c.canWithdraw("REJECTED"), true);
  assert.equal(c.canWithdraw("APPROVED"), false);
  assert.equal(c.canWithdraw("PAID"), false);
  assert.deepEqual(c.changedFields({ amount: "20.00", notes: "a" }, { amount: "25.00", notes: "a" }), { amount: "20.00" });
});

test("报销：P&L 月份、一起处理、重复（第 17 条）", async () => {
  const c = await import("@/lib/claims");
  assert.equal(c.claimPeriodMonth("2026-11-30"), "2026-11");
  assert.equal(c.oneSubmitter([{ submittedById: "a" }, { submittedById: "a" }]), true);
  assert.equal(c.oneSubmitter([{ submittedById: "a" }, { submittedById: "b" }]), false);
  assert.equal(c.oneSubmitter([]), false);
  assert.equal(c.claimsTotal([{ amount: 0.1 }, { amount: 0.2 }, { amount: "252" }]), 252.3);
  const a = { submittedById: "u2", amount: 252, date: "2026-11-30" };
  assert.equal(c.sameDaySameAmount(a, { ...a }), true);
  assert.equal(c.sameDaySameAmount(a, { ...a, submittedById: "u3" }), false);
  assert.equal(c.sameDaySameAmount(a, { ...a, date: "2026-12-01" }), false);
  assert.deepEqual([...c.CLAIM_CATEGORIES], ["MAINTENANCE", "CLEANING", "WATER", "ELECTRIC", "WIFI", "ENTERTAINMENT", "STAFF_MEAL", "TRANSPORT", "OFFICE", "OTHER"]);
});

// ── 第 20 条：会计 ────────────────────────────────────────────────────────────
test("会计：只能看和导出，自己可以报销，看得到全部报销但不能代报", async () => {
  const c = await import("@/lib/claims");
  const { rolesOf, normaliseRoles } = await import("@/lib/roles");
  const acc = { sub: "acc", role: "ACCOUNTANT" };
  assert.equal(c.canSubmitClaims(acc), true);
  assert.equal(c.canSeeAllClaims(acc), true);
  assert.equal(c.canClaimForOthers(acc), false);
  assert.equal(c.canApproveClaims(acc), false);
  assert.equal(c.canApproveClaims({ role: "ACCOUNTANT", roles: ["ACCOUNTANT", "BOSS"] }), false); // 用会计身份不能批
  assert.deepEqual(rolesOf({ role: "ACCOUNTANT", roles: ["ACCOUNTANT", "BOSS"] }), ["BOSS", "ACCOUNTANT"]);
  assert.deepEqual(normaliseRoles(["WORKER", "ACCOUNTANT"], "ACCOUNTANT"), { role: "ACCOUNTANT", roles: ["ACCOUNTANT", "WORKER"] });
  const { ROLE_HOME } = await import("@/lib/roleHome");
  assert.equal(ROLE_HOME.ACCOUNTANT, "/finance");
});

test("会计导出：收款分类、押金负债、107D、期间", async () => {
  const a = await import("@/lib/accounting");
  assert.equal(a.receiptClass("RENTAL"), "REVENUE");
  assert.equal(a.receiptClass("ADMIN_FEE"), "REVENUE");
  assert.equal(a.receiptClass("LATE_FEE"), "REVENUE");
  assert.equal(a.receiptClass("DEPOSIT"), "DEPOSIT");
  assert.equal(a.receiptClass("UTILITIES"), "DEPOSIT");
  assert.equal(a.receiptClass("ACCESS_CARD"), "DEPOSIT");
  assert.equal(a.receiptClass("CREDIT"), "ADVANCE");

  assert.equal(a.depositState({ status: "ACTIVE" }), "HELD");
  assert.equal(a.depositState({ status: "MOVED_OUT" }), "CHECK_REFUND");
  assert.equal(a.depositState({ status: "RENEWED" }), "CARRIED_OVER");
  assert.equal(a.depositState({ status: "TERMINATED", bookingForfeitedAt: new Date() }), "FORFEITED");
  assert.equal(a.depositOwed("HELD"), true);
  assert.equal(a.depositOwed("CHECK_REFUND"), true);
  assert.equal(a.depositOwed("CARRIED_OVER"), false); // 新合同那边算，不重复
  assert.equal(a.depositOwed("FORFEITED"), false);

  assert.equal(a.needsWht107D(100_000), false);
  assert.equal(a.needsWht107D(100_000.01), true);

  assert.deepEqual(a.accountingRange({ year: "2026" }), { from: "2026-01", to: "2026-12", label: "2026" });
  assert.deepEqual(a.accountingRange({ month: "2026-11" }), { from: "2026-11", to: "2026-11", label: "2026-11" });
  assert.ok("error" in a.accountingRange({ month: "2026-13" }));
  const b = a.rangeBounds("2026-01", "2026-12");
  assert.equal(b.start.toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(b.end.toISOString(), "2027-01-01T00:00:00.000Z");
});

// ── 第 21 条：报修在哪里 ──────────────────────────────────────────────────────
test("报修：空房、整个单位、公共区域", async () => {
  const m = await import("@/lib/maintenanceArea");
  assert.deepEqual(m.maintenanceTarget(""), { area: "UNIT" });
  assert.deepEqual(m.maintenanceTarget(null), { area: "UNIT" });
  assert.deepEqual(m.maintenanceTarget(m.COMMON_AREA_CHOICE), { area: "COMMON" });
  assert.deepEqual(m.maintenanceTarget("PXC-0807-01"), { roomCode: "PXC-0807-01" });
  const t = (zh: string) => zh;
  assert.equal(m.maintenanceAreaLabel("COMMON", t), "公共区域");
  assert.equal(m.maintenanceAreaLabel("UNIT", t), "整个单位");
  assert.equal(m.maintenanceAreaLabel(null, t), null);
});

// ── 第 22 条：共用电表怎么分 ──────────────────────────────────────────────────
test("共用电表：一间房一份；同一间房换了租客只算一份，算住得久的", async () => {
  const u = await import("@/lib/utilitySplit");
  const tn = (id: string, roomId: string, days?: number, occupants = 1) => ({
    contractId: id, contractCode: id, roomId, roomCode: roomId, tenantName: id, occupants, days,
    pays: { ELECTRIC: true, LAUNDRY: true, AC: true }, exempt: {},
  });
  const laundry = { meterId: "L", kind: "LAUNDRY" as const, roomId: null, roomCode: null, label: null, usage: 127.89, rate: 0.5 };
  // 6 间房，06 号房 11 月换了租客：旧的住 10 天、新的住 21 天 → 6 份，不是 7 份
  const ts = [...["01", "02", "03", "04", "05"].map((r) => tn(r, r)), tn("06-old", "06", 10), tn("06-new", "06", 21)];
  const r = u.splitUsage([laundry], ts, "ROOM");
  assert.equal(r.rooms, 6);
  assert.equal(r.meters[0].shareTotal, 6);
  const amt = (id: string) => r.tenants.find((b) => b.tenancy.contractId === id)!.total;
  assert.equal(amt("01"), 10.66);
  assert.equal(amt("06-new"), 10.66);
  assert.equal(amt("06-old"), 0);
  assert.equal(r.sharedPayer["06-old"].contractId, "06-new");
  // 住一样久 → 算后面搬进来的那位
  assert.equal(u.sharedPayers([tn("a", "06", 15), tn("b", "06", 15)])[0].contractId, "b");
  // 旧的住比较久 → 算旧的
  assert.equal(u.sharedPayers([tn("a", "06", 20), tn("b", "06", 11)])[0].contractId, "a");
  // 按人数分电费也一样：那间房只算一位租客的人数
  const elec = { ...laundry, meterId: "E", kind: "ELECTRIC" as const };
  const p = u.splitUsage([elec], [tn("x", "01", 30, 2), tn("y", "02", 5, 1), tn("z", "02", 26, 3)], "PEOPLE");
  assert.equal(p.meters[0].shareTotal, 5);
  // 房间自己的冷气电表：两位都住过，照旧平分
  const ac = { meterId: "A", kind: "AC" as const, roomId: "02", roomCode: "02", label: null, usage: 100, rate: 0.75 };
  const q = u.splitUsage([ac], [tn("y", "02", 5), tn("z", "02", 26)], "ROOM");
  assert.equal(q.tenants.find((b) => b.tenancy.contractId === "y")!.total, 37.5);
});

// ── 第 8 条：到期提醒 ─────────────────────────────────────────────────────────
test("到期提醒：前 3 天早上、当天早上 10 点、当天晚上 10 点最后提醒", () => {
  assert.equal(DUE_SOON_DAYS, 3);
  // 5/12 到期：2/12 早上提醒
  assert.equal(dueReminderFor(daysOverdue("2026-12-05", "2026-12-02"), "MORNING"), "SOON");
  assert.equal(dueReminderFor(daysOverdue("2026-12-05", "2026-12-02"), "NIGHT"), null);
  assert.equal(dueReminderFor(daysOverdue("2026-12-05", "2026-12-03"), "MORNING"), null);
  // 5/12 当天：早上 + 晚上最后提醒
  assert.equal(dueReminderFor(daysOverdue("2026-12-05", "2026-12-05"), "MORNING"), "TODAY");
  assert.equal(dueReminderFor(daysOverdue("2026-12-05", "2026-12-05"), "NIGHT"), "FINAL");
  // 6/12 开始罚，不再发到期提醒（逾期的由罚款那边处理）
  assert.equal(dueReminderFor(daysOverdue("2026-12-05", "2026-12-06"), "MORNING"), null);
  assert.equal(dueReminderFor(null, "MORNING"), null);
});

// ── 第 23 条：新单位进度（装修部）────────────────────────────────────────────
test("新单位进度：固定步骤、开放出租要全部做完、单位状态跟着走", async () => {
  const s = await import("@/lib/unitSetup");
  const { AGENT_VISIBLE_UNIT, isAgentHiddenUnit } = await import("@/lib/unitStatus");
  assert.deepEqual([...s.SETUP_STEP_KEYS], ["KEYS", "RENOVATE", "FURNISH", "CLEAN", "PHOTO", "OPEN"]);
  const steps = s.normaliseSteps([]);
  assert.equal(steps.length, 6);
  assert.deepEqual(s.setupProgress(steps), { done: 0, total: 6 });
  // 中间的步骤先后都可以
  assert.equal(s.tickError(steps, "PHOTO", 3), null);
  // 开放出租：其他 5 步要先做完，单位要有房间
  assert.match(s.tickError(steps, "OPEN", 3)!, /还有 5 步/);
  const done = s.normaliseSteps(s.SETUP_STEP_KEYS.filter((k) => k !== "OPEN").map((key) => ({ key, doneAt: "2026-12-05T02:00:00.000Z" })));
  assert.equal(s.currentStep(done)?.key, "OPEN");
  assert.match(s.tickError(done, "OPEN", 0)!, /还没有房间/);
  assert.equal(s.tickError(done, "OPEN", 1), null);
  assert.equal(s.setupStatusOf(done), "IN_PROGRESS");
  const open = done.map((x) => (x.key === "OPEN" ? { ...x, doneAt: "2026-12-06T02:00:00.000Z" } : x));
  assert.equal(s.setupStatusOf(open), "DONE");
  // 开放了：要先取消「开放出租」才可以取消别的步骤
  assert.match(s.untickError(open, "CLEAN")!, /先取消/);
  assert.equal(s.untickError(open, "OPEN"), null);
  // 进行中 = 装修中（Agent 看不到）；开放 = Active
  assert.equal(s.unitStatusFor("IN_PROGRESS"), "Setup");
  assert.equal(s.unitStatusFor("DONE"), "Active");
  assert.equal(isAgentHiddenUnit({ status: "Setup" }), true);
  assert.equal(isAgentHiddenUnit({ status: "Testing" }), true);
  assert.equal(isAgentHiddenUnit({ status: "Active" }), false);
  assert.equal(isAgentHiddenUnit({ status: null }), false);
  assert.deepEqual(AGENT_VISIBLE_UNIT, { OR: [{ status: null }, { status: { notIn: ["Testing", "Setup"] } }] });
  // 只有新单位（没有合同）才可以开；一个单位同时只有一张
  assert.equal(s.startError({ status: "Active", openSetups: 0, liveContracts: 0 }), null);
  assert.match(s.startError({ status: "Active", openSetups: 0, liveContracts: 1 })!, /不是新单位/);
  assert.match(s.startError({ status: "Active", openSetups: 1, liveContracts: 0 })!, /已经有/);
  assert.match(s.startError({ status: "Testing", openSetups: 0, liveContracts: 0 })!, /测试/);
  // 过了预计开放日还没开放 = 迟了
  assert.equal(s.isSetupLate({ status: "IN_PROGRESS", targetDate: "2026-12-04" }, "2026-12-05"), true);
  assert.equal(s.isSetupLate({ status: "IN_PROGRESS", targetDate: "2026-12-05" }, "2026-12-05"), false);
  assert.equal(s.isSetupLate({ status: "DONE", targetDate: "2026-12-01" }, "2026-12-05"), false);
  // 谁做：装修部、Boss、Admin 打勾；采购员只看
  assert.equal(s.canManageSetups({ role: "RENOVATION" }), true);
  assert.equal(s.canManageSetups({ role: "PURCHASER" }), false);
  assert.equal(s.canSeeSetups({ role: "PURCHASER" }), true);
  assert.equal(s.canSeeSetups({ role: "AGENT" }), false);
});

// ── 第 24 条：采购 ────────────────────────────────────────────────────────────
test("采购：申请 → Boss 批 → 买 → 记支出；超预算照记但通知 Boss", async () => {
  const p = await import("@/lib/purchases");
  const buyer = { sub: "b1", role: "PURCHASER" };
  const reno = { sub: "r1", role: "RENOVATION" };
  const boss = { sub: "u2", role: "BOSS" };
  const bossAsAdmin = { sub: "u2", role: "ADMIN" };
  assert.equal(p.canUsePurchases(buyer), true);
  assert.equal(p.canUsePurchases(reno), true);
  assert.equal(p.canUsePurchases({ role: "AGENT" }), false);
  assert.equal(p.canUsePurchases({ role: "ACCOUNTANT" }), false);
  // 用 Boss 身份才可以批（自己的也可以，跟报销一样）
  assert.equal(p.canApprovePurchases(boss), true);
  assert.equal(p.canApprovePurchases(bossAsAdmin), false);
  assert.equal(p.canApprovePurchases(buyer), false);
  // 记录已买：采购员、Boss、Admin；装修部不行
  assert.equal(p.canRecordBought(buyer), true);
  assert.equal(p.canRecordBought(reno), false);
  // 申请人只在待审批、退回修改的时候改；退回的改好回到待审批
  assert.equal(p.canEditPurchase(buyer, { requestedById: "b1", status: "RETURNED" }), true);
  assert.equal(p.canEditPurchase(buyer, { requestedById: "b1", status: "APPROVED" }), false);
  assert.equal(p.canEditPurchase(bossAsAdmin, { requestedById: "b1", status: "APPROVED" }), true);
  assert.equal(p.canEditPurchase(boss, { requestedById: "b1", status: "BOUGHT" }), false);
  assert.equal(p.statusAfterEdit("RETURNED", 500, 500), "PENDING");
  // 批准了之后预算改高 → 重新批；改低或不变 → 照旧
  assert.equal(p.statusAfterEdit("APPROVED", 500, 600), "PENDING");
  assert.equal(p.statusAfterEdit("APPROVED", 500, 450), "APPROVED");
  // 删除：还没买的才可以
  assert.equal(p.canDeletePurchase(buyer, { requestedById: "b1", status: "APPROVED" }), true);
  assert.equal(p.canDeletePurchase(buyer, { requestedById: "x", status: "PENDING" }), false);
  assert.equal(p.canDeletePurchase(boss, { requestedById: "b1", status: "BOUGHT" }), false);
  // 超出预算多少
  assert.equal(p.overBudget(500, 520.5), 20.5);
  assert.equal(p.overBudget(500, 480), 0);
  assert.equal(p.overBudget(0.1 + 0.2, 0.3), 0);
  // P&L 月份 = 单据日期
  assert.equal(p.purchasePeriodMonth("2026-11-30"), "2026-11");
});

test("采购员、装修部：身份、首页、报销", async () => {
  const c = await import("@/lib/claims");
  const { ALL_ROLES } = await import("@/lib/roles");
  const { ROLE_HOME } = await import("@/lib/roleHome");
  assert.ok(ALL_ROLES.includes("PURCHASER") && ALL_ROLES.includes("RENOVATION"));
  assert.equal(ROLE_HOME.PURCHASER, "/purchases");
  assert.equal(ROLE_HOME.RENOVATION, "/setups");
  assert.equal(c.canSubmitClaims({ role: "PURCHASER" }), true);
  assert.equal(c.canSubmitClaims({ role: "RENOVATION" }), true);
  assert.equal(c.canSeeAllClaims({ role: "PURCHASER" }), false);
});

test("房租逾期自动警告信：7 号警告信、10 号终止通知（请搬走、没收押金）", () => {
  assert.equal(autoLetterStageFor(1), null);
  assert.equal(autoLetterStageFor(2), "FIRST"); // 到期 5 号 → 7 号
  assert.equal(autoLetterStageFor(5), "FINAL"); // 10 号
  assert.equal(autoLetterStageFor(30), null);
  assert.equal(letterDeadline("FIRST", "2026-12-05", "2026-12-07"), "2026-12-10");
  assert.equal(letterDeadline("FINAL", "2026-12-05", "2026-12-10"), "2026-12-13");
  const first = overdueRentLetter({ stage: "FIRST", periods: ["2026-12"], rentOwed: 850, deadline: "2026-12-10" });
  assert.match(first, /non-payment of 1 month's rental \(December 2026\), amounting to RM850\.00/);
  assert.match(first, /by 10\/12\/2026/);
  assert.doesNotMatch(first, /FINAL WARNING|\[X\]|\[DEADLINE DATE\]/);
  const final = overdueRentLetter({ stage: "FINAL", periods: ["2026-11", "2026-12"], rentOwed: 1700, deadline: "2026-12-13" });
  assert.match(final, /^NOTICE OF TERMINATION OF TENANCY/);
  assert.match(final, /2 months' rental \(November 2026, December 2026\), amounting to RM1,700\.00/);
  assert.match(final, /vacate the room.*by 13\/12\/2026/);
  assert.match(final, /deposit\(s\) held under this tenancy are forfeited/);
  assert.doesNotMatch(final, /\[X\]|\[DEADLINE DATE\]/);
  // 两封都写明是系统自动生成的（保障公司）
  assert.match(first, /computer-generated and issued automatically.*valid without a signature\.$/);
  assert.match(final, /computer-generated and issued automatically.*valid without a signature\.$/);
});

test("延期付款：延到 15/12 → 16 号起罚、17 号警告信、20 号终止通知", () => {
  const newDue = "2026-12-15"; // 原本 5/12，Admin 延到 15/12（到期日换成新日期，原本的另外记）
  assert.equal(daysOverdue(newDue, "2026-12-15"), 0); // 当天不罚
  assert.equal(daysOverdue(newDue, "2026-12-16"), 1); // 第 1 天罚 RM30
  assert.equal(autoLetterStageFor(daysOverdue(newDue, "2026-12-17")!), "FIRST");
  assert.equal(autoLetterStageFor(daysOverdue(newDue, "2026-12-20")!), "FINAL");
  assert.equal(letterDeadline("FIRST", newDue, "2026-12-17"), "2026-12-20");
});

test("交易单：批准时按实际收到的钱分（先付最旧的单，不够留着，多的记预收余额）", () => {
  // CT-0022：房租单 RM1,500，预收余额抵 RM100 → 还欠 RM1,400；租客转 RM1,400 → 刚好付清
  assert.deepEqual(splitSlipMoney([140000], 140000), { gotC: [140000], creditC: 0 });
  // 只转了一半 RM700 → 这张收 RM700，还欠 RM700 留着
  assert.deepEqual(splitSlipMoney([140000], 70000), { gotC: [70000], creditC: 0 });
  // 转了 RM1,500 → 付清，多出 RM100 记为预收余额
  assert.deepEqual(splitSlipMoney([140000], 150000), { gotC: [140000], creditC: 10000 });
  // 一起付：房租 RM850 + 车位 RM130，只转 RM900 → 房租付清，车位收 RM50
  assert.deepEqual(splitSlipMoney([85000, 13000], 90000), { gotC: [85000, 5000], creditC: 0 });
});

test("罚款加在同一张单上：一笔转账、一张交易单付全部天数", () => {
  // 第 1 天：还没有罚款单 → 开一张 RM30
  assert.deepEqual(fineBillPlan([], FINE_PER_DAY), { keepId: null, amountDue: 30, mergeIds: [] });
  // 第 2 天：那张还没付 → 同一张变 RM60
  assert.deepEqual(fineBillPlan([{ id: "a", paymentCode: "PY-0100", amountDue: 30 }], FINE_PER_DAY), { keepId: "a", amountDue: 60, mergeIds: [] });
  // 以前一天一张的（RM30 × 2）→ 合并成最旧那张，加今天 = RM90
  assert.deepEqual(
    fineBillPlan(
      [
        { id: "b", paymentCode: "PY-0102", amountDue: 30 },
        { id: "a", paymentCode: "PY-0100", amountDue: 30 },
      ],
      FINE_PER_DAY
    ),
    { keepId: "a", amountDue: 90, mergeIds: ["b"] }
  );
  // 多转的钱：交易单的单付完，剩下的再付其他没付的单（罚款），最后才记预收余额
  const own = splitSlipMoney([150000], 156000);
  assert.deepEqual(own, { gotC: [150000], creditC: 6000 });
  assert.deepEqual(splitSlipMoney([6000], own.creditC), { gotC: [6000], creditC: 0 });
});

test("空房 Update（第 28 条）：楼盘 → LVL → 房间，快到期写哪天可以入住", async () => {
  const { vacancyText, levelOf, roomText } = await import("@/lib/vacancyUpdate");
  assert.deepEqual(levelOf("25-03"), { block: null, level: "25" });
  assert.deepEqual(levelOf("c-9-7"), { block: "C", level: "09" });
  assert.equal(levelOf(null), null);
  assert.equal(roomText({ roomType: "Single", hasAircon: true }), "Single Room with AC");
  assert.equal(roomText({ roomType: "Medium Balcony Room AC", hasAircon: true }), "Medium Balcony Room AC");
  const text = vacancyText(
    [
      {
        key: "GT1",
        name: "Golden Triangle 1",
        listingName: null,
        mapsLink: null,
        units: [{ unitNo: "12-03", unitName: "GT1 12-03", label: null, rooms: [{ roomNo: "02", roomType: "Master", hasAircon: true, rent: 900, isCarpark: false, carparkLotNumber: null, availableFrom: null }] }],
      },
      {
        key: "PXC",
        name: "Pixel City Sentral",
        listingName: "PIXEL CITY",
        mapsLink: "https://maps.app.goo.gl/x",
        units: [
          {
            unitNo: "25-03",
            unitName: "PXC 25-03",
            label: null,
            rooms: [
              { roomNo: "CP1", roomType: null, hasAircon: false, rent: 150, isCarpark: true, carparkLotNumber: "lvl 2", availableFrom: null },
              { roomNo: "05", roomType: "Single", hasAircon: false, rent: 550, isCarpark: false, carparkLotNumber: null, availableFrom: "2027-01-01" },
            ],
          },
          { unitNo: "09-06", unitName: "PXC 09-06", label: "Mix Race Male Unit", rooms: [{ roomNo: "05", roomType: "Single", hasAircon: false, rent: 500, isCarpark: false, carparkLotNumber: null, availableFrom: null }] },
        ],
      },
    ],
    "2026-12-09"
  );
  assert.equal(
    text,
    [
      "*Latest update 9/12/2026*",
      "",
      "📍 *PIXEL CITY*",
      "https://maps.app.goo.gl/x",
      "",
      "*LVL 09* Mix Race Male Unit",
      "05 Single Room RM500",
      "",
      "*LVL 25*",
      "05 Single Room RM550 (1/1/2027)",
      "Carpark lvl 2 RM150",
      "",
      "📍 *Golden Triangle 1*",
      "",
      "*LVL 12*",
      "02 Master Room with AC RM900",
    ].join("\n")
  );
});

test("空房 Update（第 28 条）：同一个 Block 只写一次", async () => {
  const { vacancyText } = await import("@/lib/vacancyUpdate");
  const room = (roomNo: string) => ({ roomNo, roomType: "Single", hasAircon: false, rent: 480, isCarpark: false, carparkLotNumber: null, availableFrom: null });
  const unit = (unitNo: string) => ({ unitNo, unitName: unitNo, label: null, rooms: [room("01")] });
  const text = vacancyText(
    [{ key: "PC", name: "Pangsapuri Cemara", listingName: null, mapsLink: null, units: [unit("C-14-01"), unit("B-02-20"), unit("C-12-11")] }],
    "2026-12-09"
  );
  assert.equal(
    text,
    ["*Latest update 9/12/2026*", "", "📍 *Pangsapuri Cemara*", "", "*Block B*", "*LVL 02*", "01 Single Room RM480", "", "*Block C*", "*LVL 12*", "01 Single Room RM480", "", "*LVL 14*", "01 Single Room RM480"].join("\n")
  );
});

test("空房 Update（第 28 条）：楼盘顺序照 Chloe 的，名字不同的同一个楼盘合在一起", async () => {
  const { vacancyBuildingOf, compareVacancyBuilding } = await import("@/lib/vacancyUpdate");
  // 1-World、One World、1 World 都是同一个楼盘
  assert.equal(vacancyBuildingOf({ unitName: "1-World 12-05" }).key, "1W");
  assert.equal(vacancyBuildingOf({ buildingName: "One World" }).key, "1W");
  assert.equal(vacancyBuildingOf({ buildingCode: "1W", buildingName: "随便" }).key, "1W");
  // The Golden Triangle = Golden Triangle 1；Midah Ria Apartment = Midah Ria Condominium
  assert.deepEqual(vacancyBuildingOf({ buildingName: "The Golden Triangle" }), { key: "GT1", name: "Golden Triangle 1", order: 9 });
  assert.equal(vacancyBuildingOf({ unitName: "Midah Ria Apartment" }).name, "Midah Ria Condominium");
  const order = ["Golden Triangle", "1-world", "Platinum Splendor", "Majestic Maxim", "Lumayan", "Lestari", "Cemara", "Nikka", "Pixel", "Zeta Condo", "Midah Ria"]
    .map((n) => vacancyBuildingOf({ buildingName: n }))
    .sort(compareVacancyBuilding)
    .map((b) => b.key);
  assert.deepEqual(order, ["PXC", "NCS", "MR", "PC", "PL", "TLA", "MM", "PS", "1W", "GT1", "name:zeta condo"]);
});

// 第 25 条 — 维修工名单

test("维修工名单：只有 Boss / Admin", () => {
  assert.equal(canManageTechnicians({ role: "BOSS" }), true);
  assert.equal(canManageTechnicians({ role: "ADMIN" }), true);
  for (const role of ["ACCOUNTANT", "AGENT", "TENANT", "WORKER", "PURCHASER", "RENOVATION"]) assert.equal(canManageTechnicians({ role }), false);
  assert.equal(canManageTechnicians(null), false);
});

test("维修工名单：报修上记的名字 = Contractor · 那个人", () => {
  assert.equal(assigneeLabel("Anson Renovation", "Ali"), "Anson Renovation · Ali");
  assert.equal(assigneeLabel("Anson Renovation", ""), "Anson Renovation");
  assert.equal(assigneeLabel(" Anson ", null), "Anson");
});

test("维修工名单：缺什么资料", () => {
  assert.deepEqual(missingInfo({ phone: "012", icOrPassport: "900101-14-1234", bankName: "Maybank", bankAccountName: "ALI BIN ABU", bankAccountNumber: "1234" }), []);
  assert.deepEqual(missingInfo({ phone: " ", icOrPassport: null }), ["phone", "ic", "bankName", "bankAccountName", "bankAccount"]);
});

test("维修工名单：负责什么 — 去空白、不重复", () => {
  assert.deepEqual(cleanScope([" 冷气 ", "冷气", "", "水喉", "WiFi", "wifi"]), ["冷气", "水喉", "WiFi"]);
});

test("维修工名单：车牌统一写法 — 大写、去掉空格和横线、不重复", () => {
  assert.equal(cleanCarPlate("wrf 8100"), "WRF8100");
  assert.equal(cleanCarPlate("WRF-8100"), "WRF8100");
  assert.equal(cleanCarPlate("  "), "");
  assert.deepEqual(cleanCarPlates(["wrf 8100", "WRF-8100", "", "vbn 12 a"]), ["WRF8100", "VBN12A"]);
  assert.deepEqual(cleanCarPlates(null), []);
});

test("维修工名单：WhatsApp 号码", () => {
  assert.equal(waNumber("012-439 2491"), "60124392491");
  assert.equal(waNumber("+60 12-439 2491"), "60124392491");
  assert.equal(waNumber("123"), null);
});

// 第 26 条 屋主报表
import { managementFeeFor, paymentBucket, expenseSection, unitTotals, reportTotals, ownerKey, previousMonth, waNumber as ownerWaNumber, pdfSafe, type OwnerReportUnit } from "@/lib/ownerReport";

const nikka: OwnerReportUnit = {
  propertyCode: "NCS2203", title: "Nikka City · Unit 22-03", unitRef: "NCS2203", feeRate: 0.15,
  rooms: [1600, 650, 1050, 850, 1100, 750].map((rent, i) => ({ roomCode: `R${i}`, roomRef: `R${i}`, label: "", tenantName: "x", status: "RECEIVED" as const, rent })),
  lines: [
    { id: "a", section: "OTHER_INCOME", label: "Aircond", amount: 470 },
    { id: "b", section: "OTHER_INCOME", label: "Washer & dryer", amount: 60.3 },
    { id: "c", section: "SERVICES", label: "Cleaning", amount: 80 },
    { id: "d", section: "SERVICES", label: "Aircond service", amount: 150 },
    { id: "e", section: "SERVICES", label: "RFID", amount: 50 },
    { id: "f", section: "BILLS", label: "Internet", amount: 99.65 },
    { id: "g", section: "BILLS", label: "Electricity", amount: 590.55 },
    { id: "h", section: "BILLS", label: "Water", amount: 22.7 },
  ],
};
const platinum: OwnerReportUnit = {
  propertyCode: "PSC2621", title: "Platinum Splendor · Unit C-26-21", unitRef: "PSC2621", feeRate: 0.1,
  rooms: [650, 700, 600, 750, 0, 400].map((rent, i) => ({ roomCode: `P${i}`, roomRef: `P${i}`, label: "", tenantName: rent ? "x" : null, status: rent ? ("RECEIVED" as const) : ("VACANT" as const), rent })),
  lines: [
    { id: "a", section: "OTHER_INCOME", label: "Electricity", amount: 166.5 },
    { id: "b", section: "SERVICES", label: "Cleaning", amount: 80 },
    { id: "c", section: "SERVICES", label: "Tap", amount: 85 },
    { id: "d", section: "SERVICES", label: "Placement Room 1", amount: 650 },
    { id: "e", section: "SERVICES", label: "Placement Room 6", amount: 400 },
    { id: "f", section: "BILLS", label: "Internet", amount: 147.35 },
    { id: "g", section: "BILLS", label: "Electricity", amount: 79.25 },
    { id: "h", section: "BILLS", label: "Water", amount: 44.3 },
    { id: "i", section: "DEPOSIT", label: "Received Room 1", amount: 850 },
    { id: "j", section: "DEPOSIT", label: "Received Room 6", amount: 700 },
    { id: "k", section: "DEPOSIT", label: "Refunded Room 5", amount: -925 },
  ],
};

test("屋主报表：管理费只按 房租 + 车位 算 %", () => {
  assert.equal(managementFeeFor(6000, 0.15), 900);
  assert.equal(managementFeeFor(3100, 0.1), 310);
  assert.equal(managementFeeFor(6530.3, 0.15), 979.55); // 以前连水电一起抽，现在不这样算
  assert.equal(unitTotals(nikka).managementFee, 900);
});

test("屋主报表：收到的钱分到哪里", () => {
  assert.equal(paymentBucket("RENTAL"), "RENT");
  assert.equal(paymentBucket("CARPARK"), "RENT");
  assert.equal(paymentBucket("AC"), "OTHER_INCOME");
  assert.equal(paymentBucket("DRYER"), "OTHER_INCOME");
  assert.equal(paymentBucket("DEPOSIT"), "DEPOSIT");
  assert.equal(paymentBucket("UTILITIES"), "DEPOSIT");
  assert.equal(paymentBucket("ACCESS_CARD"), "DEPOSIT");
  assert.equal(paymentBucket("ADMIN_FEE"), null);
  assert.equal(paymentBucket("RENEWAL_FEE"), null);
  assert.equal(paymentBucket("LATE_FEE"), null);
  assert.equal(paymentBucket("CREDIT"), null);
  assert.equal(expenseSection("WIFI"), "BILLS");
  assert.equal(expenseSection("WATER"), "BILLS");
  assert.equal(expenseSection("CLEANING"), "SERVICES");
  assert.equal(expenseSection("VOUCHER"), null);
});

test("屋主报表：Payout = 收入 − 管理费和服务 − 账单 + 押金净额，到仙", () => {
  const n = unitTotals(nikka);
  assert.equal(n.totalIncome, 6530.3);
  assert.equal(n.services, 1180);
  assert.equal(n.bills, 712.9);
  assert.equal(n.payout, 4637.4);
  const p = unitTotals(platinum);
  assert.equal(p.roomsLet, 5);
  assert.equal(p.rentalNet, 1470.6);
  assert.equal(p.depositIn, 1550);
  assert.equal(p.depositOut, 925);
  assert.equal(p.depositNet, 625);
  assert.equal(p.payout, 2095.6);
  const t = reportTotals({ units: [nikka, platinum], highlights: [] });
  assert.equal(t.payout, 6733);
  assert.equal(t.payout, Math.round((t.totalIncome - t.deductions + t.depositNet) * 100) / 100);
});

test("屋主报表：同一位屋主、上个月、WhatsApp 号码、PDF 只印英文", () => {
  assert.equal(ownerKey("  Lim  Ah Kow "), ownerKey("lim ah kow"));
  assert.equal(previousMonth("2026-10-01"), "2026-09");
  assert.equal(previousMonth("2027-01-01"), "2026-12");
  assert.equal(ownerWaNumber("012-345 6789"), "60123456789");
  assert.equal(ownerWaNumber("+6012 345 6789"), "60123456789");
  assert.equal(ownerWaNumber(""), null);
  assert.equal(pdfSafe("Room 5 退押金 refund"), "Room 5 refund");
});

// 第 13 条 — 收租人
import { ownerPayTo } from "@/lib/unitInfo";

test("收租人：有填付给收租人，没填 = 屋主本人", () => {
  assert.deepEqual(ownerPayTo({ landlord: "KONG KAM HOE", ownerPayeeName: "INODA MARKETING SDN BHD" }), { name: "INODA MARKETING SDN BHD", phone: null, isPayee: true });
  assert.deepEqual(ownerPayTo({ landlord: "SEENI JAILANI", ownerPayeeName: " MARYAM AYSHA ", ownerPayeePhone: "019-7478450" }), { name: "MARYAM AYSHA", phone: "019-7478450", isPayee: true });
  assert.deepEqual(ownerPayTo({ landlord: "TENG WEI SHUEN", ownerPayeeName: "  ", ownerPayeePhone: "012" }), { name: "TENG WEI SHUEN", phone: null, isPayee: false });
  assert.deepEqual(ownerPayTo({}), { name: null, phone: null, isPayee: false });
});

test("收入算哪个月：房租、车位按账单月份，其他按收款日期（第 20 条）", () => {
  // 12 月房租 28/11 提早付 → 12 月
  assert.equal(incomeMonth({ type: "RENTAL", periodMonth: "2026-12", paidDate: "2026-11-28T03:00:00Z" }), "2026-12");
  // 12 月车位 3/1 才付 → 还是 12 月
  assert.equal(incomeMonth({ type: "CARPARK", periodMonth: "2026-12", paidDate: "2027-01-03T03:00:00Z" }), "2026-12");
  // 押金、冷气按收款日期
  assert.equal(incomeMonth({ type: "DEPOSIT", periodMonth: "2026-12", paidDate: "2026-11-28T03:00:00Z" }), "2026-11");
  assert.equal(incomeMonth({ type: "AC", periodMonth: "2026-11", paidDate: "2026-12-04T03:00:00Z" }), "2026-12");
  // 开合同时收的预付租金（没有账单月份）→ 收款日期
  assert.equal(incomeMonth({ type: "RENTAL", periodMonth: null, paidDate: "2026-11-20T03:00:00Z" }), "2026-11");
  // 「预付租金抵扣」不是收到的钱 → 不算
  assert.equal(incomeMonth({ type: "RENTAL", periodMonth: "2027-01", paidDate: "2026-12-23T03:00:00Z", method: ADVANCE_METHOD }), null);
  assert.equal(inIncomeRange({ type: "RENTAL", periodMonth: "2026-12", paidDate: "2026-11-28T03:00:00Z" }, "2026-11", "2026-11"), false);
  assert.equal(inIncomeRange({ type: "RENTAL", periodMonth: "2026-12", paidDate: "2026-11-28T03:00:00Z" }, "2026-12", "2026-12"), true);
  assert.equal(inIncomeRange({ type: "RENTAL", periodMonth: "2026-12", paidDate: "2026-11-28T03:00:00Z" }, null, null), true);
});

import { maintenanceExpensePlan } from "@/lib/maintenanceExpense";
test("报修工钱：审核通过 + 填了工钱就算支出（像报销），按完成那个月（第 21 条）", () => {
  const base = { requestCode: "MR-0021", cost: 15, propertyId: "p1", costPaidAt: null, updatedAt: new Date("2026-12-10T02:00:00Z") };
  // 已完成、还没出钱 → 算 12 月支出
  const done = maintenanceExpensePlan({ ...base, status: "COMPLETED", resolvedAt: new Date("2026-12-06T03:00:00Z") });
  assert.equal(done.book && done.month, "2026-12");
  assert.equal(done.book && done.amount, 15);
  // 30/11 晚上 11 点（马来西亚）完成 → 11 月
  const late = maintenanceExpensePlan({ ...base, status: "COMPLETED", resolvedAt: new Date("2026-11-30T15:00:00Z") });
  assert.equal(late.book && late.month, "2026-11");
  // 还在处理 / 待审核 / 没填工钱 / RM0 / 没有单位 → 不算
  assert.equal(maintenanceExpensePlan({ ...base, status: "PENDING_REVIEW", resolvedAt: null }).book, false);
  assert.equal(maintenanceExpensePlan({ ...base, status: "COMPLETED", cost: 0, resolvedAt: null }).book, false);
  assert.equal(maintenanceExpensePlan({ ...base, status: "COMPLETED", cost: null, resolvedAt: null }).book, false);
  assert.equal(maintenanceExpensePlan({ ...base, status: "COMPLETED", propertyId: null, resolvedAt: null }).book, false);
  // 还没完成就先出钱 → 照旧算出钱那个月
  const paidEarly = maintenanceExpensePlan({ ...base, status: "IN_PROGRESS", resolvedAt: null, costPaidAt: new Date("2026-12-08T02:00:00Z") });
  assert.equal(paidEarly.book && paidEarly.month, "2026-12");
});

import { canSetOccupants, occupantsError, occupantsNeeded } from "@/lib/occupants";
test("几个人住：开合同一定要选；租客填一次，之后只有 Admin 改（第 22 条）", () => {
  assert.notEqual(occupantsError(""), null); // 没有默认，一定要选
  assert.notEqual(occupantsError("0"), null);
  assert.notEqual(occupantsError(11), null);
  assert.notEqual(occupantsError("1.5"), null);
  assert.equal(occupantsError("2"), null);
  // 以前的合同没确认 → 问租客；车位、已经结束的不问
  assert.equal(occupantsNeeded({ occupantsConfirmedAt: null, status: "ACTIVE" }), true);
  assert.equal(occupantsNeeded({ occupantsConfirmedAt: new Date(), status: "ACTIVE" }), false);
  assert.equal(occupantsNeeded({ occupantsConfirmedAt: null, status: "ACTIVE", isCarpark: true }), false);
  assert.equal(occupantsNeeded({ occupantsConfirmedAt: null, status: "MOVED_OUT" }), false);
  // 租客自己的合同填一次；填了只有 Admin 改
  assert.equal(canSetOccupants("TENANT", true, false), true);
  assert.equal(canSetOccupants("TENANT", true, true), false);
  assert.equal(canSetOccupants("TENANT", false, false), false);
  assert.equal(canSetOccupants("ADMIN", false, true), true);
  assert.equal(canSetOccupants("AGENT", false, false), false);
});

// 第 6 条 — Agent 佣金 按人发放 + Receipt

test("佣金 Receipt 编号：ACC + 年 + 月 + 那个月第几张，月份按付款日期", async () => {
  const { payoutCode, payoutPrefix } = await import("@/lib/commissionPayout");
  assert.equal(payoutCode("2026-12-10", 1), "ACC261201");
  assert.equal(payoutCode("2027-01-05", 3), "ACC270103");
  assert.equal(payoutPrefix("2026-12-31"), "ACC2612");
  assert.equal(payoutCode("2026-12-10", 100), "ACC2612100");
});

test("按人发放：默认勾租约开始日在上个月底或以前的", async () => {
  const { tickedByDefault, lastMonthEnd } = await import("@/lib/commissionPayout");
  assert.equal(lastMonthEnd("2026-12-10"), "2026-11-30");
  assert.equal(lastMonthEnd("2027-03-01"), "2027-02-28");
  assert.equal(lastMonthEnd("2027-01-15"), "2026-12-31");
  assert.equal(tickedByDefault("2026-11-30", "2026-12-10"), true);
  assert.equal(tickedByDefault("2026-10-15", "2026-12-10"), true);
  assert.equal(tickedByDefault("2026-12-01", "2026-12-10"), false);
  assert.equal(tickedByDefault(null, "2026-12-10"), false);
});

test("佣金 Receipt：一次发放一张，合计到仙；户口只印最后 4 位；Boss / Admin 发，会计只看", async () => {
  const { payoutTotal, accountLast4, canPayCommissions, canSeeAllReceipts } = await import("@/lib/commissionPayout");
  assert.equal(payoutTotal([700, 800]), 1500);
  assert.equal(payoutTotal([0.1, 0.2]), 0.3);
  assert.equal(accountLast4("5123 4567 8901"), "8901");
  assert.equal(accountLast4("1148-4207-0559"), "0559");
  assert.equal(accountLast4(""), null);
  assert.equal(accountLast4(null), null);
  assert.equal(canPayCommissions({ role: "ADMIN" }), true);
  assert.equal(canPayCommissions({ role: "BOSS" }), true);
  assert.equal(canPayCommissions({ role: "ACCOUNTANT" }), false);
  assert.equal(canPayCommissions({ role: "AGENT" }), false);
  assert.equal(canSeeAllReceipts({ role: "ACCOUNTANT" }), true);
  assert.equal(canSeeAllReceipts({ role: "AGENT" }), false);
});

test("第 29 条：上传照片、PDF 一律先压缩", () => {
  const MB = 1024 * 1024;
  const file = (name: string, type: string, size: number) => ({ name, type, size }) as unknown as File;
  assert.equal(MAX_UPLOAD_BYTES, 3 * MB);
  assert.equal(MAX_PDF_BYTES, 15 * MB);
  // 照片会先压缩，再大也不挡
  assert.equal(isCompressibleImage(file("a.jpg", "image/jpeg", 1)), true);
  assert.equal(isCompressibleImage(file("a.heic", "image/heic", 1)), true);
  assert.equal(isCompressibleImage(file("a.gif", "image/gif", 1)), false);
  assert.equal(isOversized(file("phone.jpg", "image/jpeg", 20 * MB)), false);
  // PDF 先变成压缩的图片：15MB 以下可以
  assert.equal(isPdf(file("slip.PDF", "", 1)), true);
  assert.equal(isOversized(file("slip.pdf", "application/pdf", 15 * MB)), false);
  assert.equal(isOversized(file("slip.pdf", "application/pdf", 15 * MB + 1)), true);
  // 其他文件：超过 3MB 不让上传
  assert.equal(isOversized(file("a.xlsx", "application/vnd.ms-excel", 3 * MB)), false);
  assert.equal(isOversized(file("a.xlsx", "application/vnd.ms-excel", 3 * MB + 1)), true);
});

// 第 31 条 — 维修工钱
const wageJob = (o: Partial<Parameters<typeof completionGaps>[0]> = {}): Parameters<typeof completionGaps>[0] => ({
  workerType: "OUTSOURCED",
  photos: [],
  workerBeforePhotos: [],
  workerAfterPhotos: [],
  quoteUrls: [],
  receiptUrls: [],
  invoiceUrl: null,
  quoteAmount: null,
  actualAmount: null,
  ...o,
});

test("维修工钱：完成之前要齐 — 修前、修后照片，外包要报价单或收据和金额", () => {
  // 外包的照片暂时不强制（Chloe 12/12/2026）：什么都没有 → 只差报价单或收据
  assert.equal(OUTSOURCED_PHOTOS_REQUIRED, false);
  assert.deepEqual(completionGaps(wageJob()), ["quoteOrReceipt"]);
  assert.deepEqual(completionGaps(wageJob({ receiptUrls: ["r.jpg"], actualAmount: 120 })), []);
  // 租客报修有照片 → 修前照片不用再传
  assert.deepEqual(completionGaps(wageJob({ photos: ["t.jpg"], workerAfterPhotos: ["a.jpg"], receiptUrls: ["r.jpg"], actualAmount: 120 })), []);
  // 有收据没填实际金额；有报价单没填报价金额
  assert.deepEqual(completionGaps(wageJob({ receiptUrls: ["r.jpg"] })), ["actualAmount"]);
  assert.deepEqual(completionGaps(wageJob({ quoteUrls: ["q.jpg"] })), ["quoteAmount"]);
  // 内部员工：只要照片
  assert.deepEqual(completionGaps(wageJob({ workerType: "IN_HOUSE", workerBeforePhotos: ["b.jpg"], workerAfterPhotos: ["a.jpg"] })), []);
  assert.deepEqual(completionGaps(wageJob({ workerType: "IN_HOUSE" })), ["before", "after"]);
  // 以前的单据当作收据
  assert.deepEqual(receiptsOf({ receiptUrls: [], invoiceUrl: "old.jpg" }), ["old.jpg"]);
  assert.deepEqual(completionGaps(wageJob({ photos: ["t.jpg"], workerAfterPhotos: ["a.jpg"], invoiceUrl: "old.jpg", actualAmount: 80 })), []);
  assert.equal(gapsText(["after", "quoteAmount"]), "还差：修后照片、报价金额");
});

test("维修工钱：工钱 = 实际金额（有收据）；只有报价单 = 报价金额；比报价多多少", () => {
  assert.deepEqual(wageFromFiles(wageJob({ quoteUrls: ["q"], quoteAmount: 300, receiptUrls: ["r"], actualAmount: 320 })), { amount: 320, basis: "RECEIPT" });
  assert.deepEqual(wageFromFiles(wageJob({ quoteUrls: ["q"], quoteAmount: 300 })), { amount: 300, basis: "QUOTE" });
  assert.equal(wageFromFiles(wageJob()), null);
  assert.equal(overQuote(wageJob({ quoteUrls: ["q"], quoteAmount: 300, receiptUrls: ["r"], actualAmount: 320 })), 20);
  assert.equal(overQuote(wageJob({ quoteUrls: ["q"], quoteAmount: 300, receiptUrls: ["r"], actualAmount: 280 })), 0);
  assert.equal(overQuote(wageJob({ receiptUrls: ["r"], actualAmount: 320 })), 0);
  assert.equal(wagesTotal([0.1, 0.2, 45]), 45.3);
});

test("维修工钱：付给报修指派的人", () => {
  const base = { assignedWorkerId: null, contractorId: null, contractorMemberId: null };
  assert.deepEqual(payeeOf({ ...base, workerType: "IN_HOUSE", assignedWorkerId: "u1" }), { kind: "STAFF", id: "u1" });
  assert.deepEqual(payeeOf({ ...base, workerType: "OUTSOURCED", contractorId: "c1" }), { kind: "CONTRACTOR", id: "c1" });
  assert.deepEqual(payeeOf({ ...base, workerType: "OUTSOURCED", contractorId: "c1", contractorMemberId: "m1" }), { kind: "MEMBER", id: "m1" });
  // 手填名字（不在维修工名单）→ 不能出钱
  assert.equal(payeeOf({ ...base, workerType: "OUTSOURCED" }), null);
});

test("维修工钱：审核通过的才能出钱；付款日期不能是还没到的日子", () => {
  const done = { status: "COMPLETED", cost: 120, costPaidAt: null, wagePayoutCode: null };
  assert.equal(payBlock(done), null);
  assert.equal(payBlock({ ...done, status: "PENDING_REVIEW" }), "还没「审核通过 · 已完成」");
  assert.equal(payBlock({ ...done, cost: 0 }), "没有工钱");
  assert.equal(payBlock({ ...done, wagePayoutCode: "MNT261201" }), "已经出过钱了");
  assert.equal(paidDayError("2026-12-11", "2026-12-11"), null);
  assert.equal(paidDayError("2026-12-12", "2026-12-11"), "付款日期不能是还没到的日子");
  assert.equal(paidDayError("12/11/2026", "2026-12-11"), "付款日期不对");
});

test("维修工钱：付款单编号 MNT + 年 + 月 + 第几张，按付款日期", () => {
  assert.equal(voucherPrefix("2026-12-11"), "MNT2612");
  assert.equal(voucherCode("2026-12-11", 1), "MNT261201");
  assert.equal(voucherCode("2027-01-05", 12), "MNT270112");
  assert.equal(voucherCode("2026-12-31", 100), "MNT2612100");
});

test("维修工钱：师傅上传链接 — 要传什么、什么时候失效、谁可以出钱", () => {
  assert.deepEqual(uploadSlotsFor({ photos: [], workerType: "OUTSOURCED" }), ["after", "before", "quote", "receipt"]);
  assert.deepEqual(uploadSlotsFor({ photos: ["t.jpg"], workerType: "OUTSOURCED" }), ["after", "quote", "receipt"]);
  assert.equal(uploadLinkOpen("IN_PROGRESS"), true);
  assert.equal(uploadLinkOpen("PENDING_REVIEW"), true);
  assert.equal(uploadLinkOpen("COMPLETED"), false);
  assert.equal(uploadLinkOpen("CANCELLED"), false);
  assert.equal(canPayWages({ role: "ADMIN" }), true);
  assert.equal(canPayWages({ role: "BOSS" }), true);
  assert.equal(canPayWages({ role: "ACCOUNTANT" }), false);
  assert.equal(canSeeWages({ role: "ACCOUNTANT" }), true);
  assert.equal(canSeeWages({ role: "AGENT" }), false);
});

// ── 第 17 条：报销付款单 ECF、出钱之前先给编号（Chloe 12/12/2026） ─────────────────
test("报销付款单：编号、收款人户口、出钱之前先给编号", async () => {
  const c = await import("@/lib/claims");
  const { seqOfPayCode } = await import("@/lib/payCode");
  assert.equal(c.claimVoucherPrefix("2026-12-12"), "ECF2612");
  assert.equal(c.claimVoucherCode("2026-12-12", 1), "ECF261201");
  assert.equal(c.claimVoucherCode("2027-01-03", 3), "ECF270103");
  assert.equal(c.isClaimVoucher("ECF261201"), true);
  assert.equal(c.isClaimVoucher("PB-0001"), false); // 以前一起付的编号照旧
  assert.equal(c.isClaimVoucher(null), false);
  // 收款人的户口名字、户口号码一定要有
  assert.deepEqual(c.payeeBankGaps({ bankAccountName: "TAN PHUI YIAN", bankAccountNumber: "1234567890" }), []);
  assert.deepEqual(c.payeeBankGaps({ bankAccountName: " ", bankAccountNumber: null }), ["bankAccountName", "bankAccountNumber"]);
  assert.deepEqual(c.payeeBankGaps({ bankAccountName: "ALI", bankAccountNumber: "" }), ["bankAccountNumber"]);
  // 页面给的编号：只能用付款日期那个月的
  assert.equal(seqOfPayCode("ECF261203", "ECF2612"), 3);
  assert.equal(seqOfPayCode("ECF261203", "ECF2701"), null); // 改了付款日期的月份 → 要重新拿
  assert.equal(seqOfPayCode("MNT261201", "MNT2612"), 1);
  assert.equal(seqOfPayCode("ACC2612", "ACC2612"), null);
  assert.equal(seqOfPayCode("ECF2612AB", "ECF2612"), null);
  assert.equal(seqOfPayCode("", "ECF2612"), null);
});
