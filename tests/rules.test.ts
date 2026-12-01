/**
 * 规则锁 — docs/RULES.md 里的每一条规则，在这里都有例子。
 * 改了规则、这里的例子不对了，`npm run test:rules` 会报错（GitHub 上每个 PR 也会自动跑）。
 * 规则真的要改：先问 Chloe，再三个一起改 —— 规则的那个函数、docs/RULES.md、这个文件。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contractExpiry, firstFullMonth, monthsBetween, myDay, renewalDates, parseDay, isoDay } from "@/lib/tenure";
import { computeContractDefaults, prorataFor, CONTRACT_DEFAULT_RULES } from "@/lib/contractDefaults";
import { computeQuote, QUOTE_DEFAULTS, type QuoteInput } from "@/lib/quote";
import { autoCommission, tenureOf, autoCommissionApplies, COMMISSION_DEPOSIT_TYPES } from "@/lib/commission";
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

test("押金和费用：押金 2 个月房租（车位不算）、水电半个月、门卡 RM100、Admin Fee RM200、租期 12 个月", () => {
  assert.equal(CONTRACT_DEFAULT_RULES.securityMonths, 2);
  assert.equal(CONTRACT_DEFAULT_RULES.utilitiesMonths, 0.5);
  assert.equal(CONTRACT_DEFAULT_RULES.accessCard, 100);
  assert.equal(CONTRACT_DEFAULT_RULES.adminFee, 200);
  assert.equal(CONTRACT_DEFAULT_RULES.tenureMonths, 12);
  assert.equal(FEES.RENEWAL, 200);
  const d = computeContractDefaults({
    roomRental: 750,
    carparkRental: 150,
    moveInDate: "2026-12-02",
    commencementDate: "2026-12-02",
    tenureMonths: 12,
    prorata: true,
  });
  assert.equal(d.securityDeposit, 1500);
  assert.equal(d.utilitiesDeposit, 375);
  assert.equal(d.accessCardDeposit, 100);
  assert.equal(d.adminFee, 200);
  assert.equal(d.expiredDate, "2027-12-31");
  assert.equal(d.prorataDays, 30);
  assert.equal(d.prorataAmount, 870.97);
  // No start date picked yet → no expiry (never guessed from move-in).
  assert.equal(computeContractDefaults({ roomRental: 750, carparkRental: 0, moveInDate: "2026-12-02", commencementDate: "", tenureMonths: 12 }).expiredDate, "");
});

test("报价跟开新合同算出来一样", () => {
  const q: QuoteInput = {
    roomCode: "PXC-05",
    propertyName: "Pixel City",
    roomRent: 750,
    carparkRent: 150,
    carparkLabel: null,
    depositIncludesCarpark: QUOTE_DEFAULTS.depositIncludesCarpark,
    securityMonths: QUOTE_DEFAULTS.securityMonths,
    utilitiesMonths: QUOTE_DEFAULTS.utilitiesMonths,
    advanceMonths: QUOTE_DEFAULTS.advanceMonths,
    accessCardSets: QUOTE_DEFAULTS.accessCardSets,
    accessCardPerSet: QUOTE_DEFAULTS.accessCardPerSet,
    adminFee: QUOTE_DEFAULTS.adminFee,
    moveInDate: "2026-12-02",
    commencementDate: "2026-12-02",
    chargeProrata: true,
    tenureMonths: 12,
    payBy: null,
  };
  const r = computeQuote(q);
  const d = computeContractDefaults({ roomRental: 750, carparkRental: 150, moveInDate: "2026-12-02", commencementDate: "2026-12-02", tenureMonths: 12, prorata: true });
  const line = (k: string) => r.lines.find((l) => l.key === k)?.amount;
  assert.equal(r.ok, true);
  assert.equal(line("security"), d.securityDeposit);
  assert.equal(line("utilities"), d.utilitiesDeposit);
  assert.equal(line("prorata"), d.prorataAmount);
  assert.equal(line("accessCard"), d.accessCardDeposit);
  assert.equal(line("adminFee"), d.adminFee);
  assert.equal(r.tenancyEnd, d.expiredDate);
  assert.equal(r.advanceFrom, "2027-01-01");
  assert.equal(r.advanceTo, "2027-01-31");
  // The start date is picked by hand, never guessed.
  assert.equal(computeQuote({ ...q, commencementDate: "" }).error, "NO_START");
});

test("Agent 佣金：合约月数 ÷ 12 × 月租", () => {
  assert.equal(autoCommission({ roomRental: 750, tenureMonths: 12 }).amount, 750);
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
  const contract = { securityDeposit: 1500, utilitiesDeposit: 375, adminFee: 200, accessCardDeposit: 100, carparkRental: 0, roomRental: 750 };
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
