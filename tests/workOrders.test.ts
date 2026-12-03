/**
 * 规则锁 — 维修工单（docs/RULES.md 第 20 条，维修 SOP 3/12/2026）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_APPROVAL,
  approvalNeed,
  approvalState,
  approveError,
  checkItemBlocked,
  CHECK_ITEMS,
  followUpDue,
  holidayRegionOf,
  internalLabourCost,
  internalTotal,
  isOverdue,
  moveError,
  nextSteps,
  parseApprovalSettings,
  permitReminder,
  workTimeError,
  type FlowContext,
  type FlowOrder,
} from "@/lib/workOrders";
import { dispatchChinese, dispatchMalay, tenantNotice, whenText } from "@/lib/workOrderMessages";
import { myDay } from "@/lib/tenure";

const ON = { enabled: true, selfLimit: 300, twoQuotesAbove: 1000, approverIds: ["chloe"] };
const noHolidays = new Map<string, string>();
const facts = { videosBefore: 1, videosAfter: 1, receiptFiles: 1, workerType: "CONTRACTOR", materialCost: null, payer: "COMPANY", tenantCharge: null, billCode: null };
const ctx = (over: Partial<FlowContext> = {}): FlowContext => ({ settings: ON, bigApproverIds: ["chloe"], holidays: noHolidays, check: facts, ...over });
const order = (over: Partial<FlowOrder> = {}): FlowOrder => ({
  status: "NEW",
  urgency: 2,
  workerType: "CONTRACTOR",
  contractorId: "c1",
  quoteAmount: 180,
  quoteFiles: ["q1"],
  approvals: [],
  assigneeId: "yixuan",
  permitStatus: null,
  startDate: "2026-12-07",
  startTime: "10:00",
  ownerConsentNeeded: false,
  ownerConsentAt: null,
  videosAfter: [],
  checklist: {},
  actualCost: null,
  ...over,
});
const ok = (by: string, amount: number) => ({ userId: by, name: by, at: "2026-12-04T02:00:00Z", amount });

test("批准门槛：RM300 以下负责人自己批；300–1000 加 Chloe；1000 以上还要 2 个报价", () => {
  assert.deepEqual(approvalNeed(180, ON), { level: "SELF", minQuotes: 1 });
  assert.deepEqual(approvalNeed(300, ON), { level: "SELF", minQuotes: 1 });
  assert.deepEqual(approvalNeed(500, ON), { level: "BIG", minQuotes: 1 });
  assert.deepEqual(approvalNeed(1500, ON), { level: "BIG", minQuotes: 2 });
  // 门槛关掉（默认）：什么数目都是负责人批
  assert.equal(DEFAULT_APPROVAL.enabled, false);
  assert.deepEqual(approvalNeed(5000, DEFAULT_APPROVAL), { level: "SELF", minQuotes: 1 });
});

test("批准：RM500 要 Yi Xuan + Chloe 两人；改了报价要重新批", () => {
  const o = order({ quoteAmount: 500, approvals: [ok("yixuan", 500)] });
  assert.equal(approvalState(o, ON, ["chloe"]).done, false);
  assert.equal(approvalState({ ...o, approvals: [ok("yixuan", 500), ok("chloe", 500)] }, ON, ["chloe"]).done, true);
  // 报价改成 600 → 之前的批准不算
  assert.equal(approvalState({ ...o, quoteAmount: 600, approvals: [ok("yixuan", 500), ok("chloe", 500)] }, ON, ["chloe"]).done, false);
  // 别的 Admin 不能批大额
  assert.match(approveError(o, ON, ["chloe"], "phuiyian") ?? "", /Chloe/);
  assert.equal(approveError(o, ON, ["chloe"], "chloe"), null);
});

test("批准：RM1,500 只有 1 个报价 → 不能批", () => {
  const o = order({ quoteAmount: 1500 });
  assert.match(approveError(o, ON, ["chloe"], "yixuan") ?? "", /2 个报价/);
  assert.equal(approveError({ ...o, quoteFiles: ["q1", "q2"] }, ON, ["chloe"], "yixuan"), null);
});

test("内部维修不用报价、不用批准，直接去等 permit", () => {
  const o = order({ workerType: "IN_HOUSE", contractorId: null, quoteAmount: null, quoteFiles: [] });
  assert.equal(approvalState(o, ON, []).done, true);
  assert.deepEqual(nextSteps(o), ["PENDING_PERMIT"]);
  assert.equal(moveError(o, "PENDING_PERMIT", ctx()), null);
  assert.match(moveError(o, "PENDING_APPROVAL", ctx()) ?? "", /内部维修/);
});

test("没批准不可以开工；permit 没批准不可以派工", () => {
  const o = order({ status: "PENDING_APPROVAL" });
  assert.match(moveError(o, "PENDING_PERMIT", ctx()) ?? "", /还没批准/);
  const approved = { ...o, approvals: [ok("yixuan", 180)] };
  assert.equal(moveError(approved, "PENDING_PERMIT", ctx()), null);
  const waiting = { ...approved, status: "PENDING_PERMIT", permitStatus: "APPLIED" };
  assert.match(moveError(waiting, "DISPATCHED", ctx()) ?? "", /Permit/);
  assert.equal(moveError({ ...waiting, permitStatus: "APPROVED" }, "DISPATCHED", ctx()), null);
});

test("owner 的家具电器：owner 同意之前不能派工", () => {
  const o = order({ status: "PENDING_PERMIT", permitStatus: "APPROVED", ownerConsentNeeded: true });
  assert.match(moveError(o, "DISPATCHED", ctx()) ?? "", /owner/);
  assert.equal(moveError({ ...o, ownerConsentAt: "2026-12-04T03:00:00Z" }, "DISPATCHED", ctx()), null);
});

test("紧急（第 1 级）：可以先派工，后补 permit 和报价", () => {
  const o = order({ urgency: 1, quoteAmount: null, quoteFiles: [] });
  assert.ok(nextSteps(o).includes("DISPATCHED"));
  assert.equal(moveError(o, "DISPATCHED", ctx()), null);
});

test("开工时间：星期一至五 9am–5pm，星期六 9am–1pm，星期天、公共假期不行", () => {
  assert.equal(workTimeError("2026-12-07", "09:00", noHolidays), null); // 星期一
  assert.match(workTimeError("2026-12-07", "17:00", noHolidays) ?? "", /9am–5pm/);
  assert.match(workTimeError("2026-12-07", "08:30", noHolidays) ?? "", /9am–5pm/);
  assert.equal(workTimeError("2026-12-05", "12:30", noHolidays), null); // 星期六
  assert.match(workTimeError("2026-12-05", "13:00", noHolidays) ?? "", /9am–1pm/);
  assert.match(workTimeError("2026-12-06", "10:00", noHolidays) ?? "", /星期天/);
  assert.match(workTimeError("2026-12-25", "10:00", new Map([["2026-12-25", "Hari Krismas"]])) ?? "", /公共假期/);
});

test("公共假期跟哪里：1W、GT1 跟槟城，其他跟 KL；楼盘自己设了就照它", () => {
  assert.equal(holidayRegionOf({ code: "GT1" }), "PENANG");
  assert.equal(holidayRegionOf({ code: "1W" }), "PENANG");
  assert.equal(holidayRegionOf({ code: "PXC" }), "KL");
  assert.equal(holidayRegionOf({ code: "PXC", holidayRegion: "PENANG" }), "PENANG");
  assert.equal(holidayRegionOf(null), "KL");
});

test("Permit 开工前 1 天申请", () => {
  assert.deepEqual(permitReminder("2026-12-08", "2026-12-04", null), { applyBy: "2026-12-07", late: false });
  assert.deepEqual(permitReminder("2026-12-08", "2026-12-08", null), { applyBy: "2026-12-07", late: true });
  assert.equal(permitReminder("2026-12-08", "2026-12-08", "APPLIED").late, false);
});

test("验收：要修后视频才能送验收；清单全部打勾才能结案；返工要写原因", () => {
  const d = order({ status: "DISPATCHED" });
  assert.match(moveError(d, "PENDING_CHECK", ctx()) ?? "", /修后视频/);
  assert.equal(moveError({ ...d, videosAfter: ["v"] }, "PENDING_CHECK", ctx()), null);
  const c = order({ status: "PENDING_CHECK", videosAfter: ["v"], actualCost: 180 });
  assert.match(moveError(c, "CLOSED", ctx()) ?? "", /8 项/);
  const all = Object.fromEntries(CHECK_ITEMS.map((i) => [i.key, true]));
  assert.equal(moveError({ ...c, checklist: all }, "CLOSED", ctx()), null);
  assert.match(moveError({ ...c, checklist: all, actualCost: null }, "CLOSED", ctx()) ?? "", /实际费用/);
  assert.match(moveError(c, "REWORK", ctx()) ?? "", /原因/);
  assert.equal(moveError(c, "REWORK", ctx(), "厕所门还会滴水"), null);
});

test("验收清单：没有视频、没有收据、tenant 付的没开账单 → 不能打勾", () => {
  assert.match(checkItemBlocked("videos", { ...facts, videosBefore: 0 }) ?? "", /视频/);
  assert.match(checkItemBlocked("receipt", { ...facts, receiptFiles: 0 }) ?? "", /收据/);
  // 内部维修没有材料费：不用收据
  assert.equal(checkItemBlocked("receipt", { ...facts, receiptFiles: 0, workerType: "IN_HOUSE", materialCost: 0 }), null);
  assert.match(checkItemBlocked("tenantBill", { ...facts, payer: "TENANT" }) ?? "", /账单/);
  assert.equal(checkItemBlocked("tenantBill", { ...facts, payer: "TENANT", tenantCharge: "DEPOSIT" }), null);
  assert.equal(checkItemBlocked("tenantBill", { ...facts, payer: "TENANT", tenantCharge: "BILL", billCode: "PY-0100" }), null);
});

test("内部维修收费：头 30 分钟 RM30，之后每分钟 RM1（加材料费）", () => {
  assert.equal(internalLabourCost(0), 0);
  assert.equal(internalLabourCost(10), 30);
  assert.equal(internalLabourCost(30), 30);
  assert.equal(internalLabourCost(45), 45);
  assert.equal(internalLabourCost(90), 90);
  assert.equal(internalTotal("2026-12-07T02:00:00Z", "2026-12-07T02:50:00Z", 12.5), 62.5);
  assert.equal(internalTotal("2026-12-07T02:00:00Z", null, 10), null);
});

test("提醒：超过时限还没派工 = 逾期；结案后第 7 天跟进 tenant", () => {
  assert.equal(isOverdue({ status: "NEW", reportedDate: "2026-12-03", urgency: 1 }, "2026-12-04"), true);
  assert.equal(isOverdue({ status: "NEW", reportedDate: "2026-12-03", urgency: 2 }, "2026-12-05"), false);
  assert.equal(isOverdue({ status: "NEW", reportedDate: "2026-12-03", urgency: 2 }, "2026-12-06"), true);
  assert.equal(isOverdue({ status: "PENDING_PERMIT", reportedDate: "2026-12-01", urgency: 3 }, "2026-12-09"), true);
  assert.equal(isOverdue({ status: "DISPATCHED", reportedDate: "2026-12-01", urgency: 1 }, "2026-12-09"), false);
  assert.equal(isOverdue({ status: "NEW", reportedDate: "2026-01-01", urgency: 4 }, "2026-12-09"), false);
  const closed = { status: "CLOSED", closedAt: "2026-12-05T03:00:00Z", followUpAt: null };
  assert.equal(followUpDue(closed, "2026-12-11", myDay), false);
  assert.equal(followUpDue(closed, "2026-12-12", myDay), true);
  assert.equal(followUpDue({ ...closed, followUpAt: "2026-12-12T03:00:00Z" }, "2026-12-13", myDay), false);
});

test("设定读不到或乱掉 → 用默认（关掉、RM300、RM1,000）", () => {
  assert.deepEqual(parseApprovalSettings(null), DEFAULT_APPROVAL);
  assert.deepEqual(parseApprovalSettings("not json"), DEFAULT_APPROVAL);
  assert.deepEqual(parseApprovalSettings('{"enabled":true,"selfLimit":500}'), { ...DEFAULT_APPROVAL, enabled: true, selfLimit: 500 });
});

test("一键生成信息：照 SOP 第 8 部分的模板填好", () => {
  const i = {
    startDate: "2026-12-07",
    startTime: "10:00",
    address: "Residensi Piksel, Jalan X",
    roomRef: "PXC250305",
    problem: "冷气不冷",
    issues: ["冷气不冷", "冷气滴水"],
    method: "洗冷气、加 gas",
    materialsBy: "WORKER",
    permitStatus: "APPROVED",
    parking: "访客停车场",
    estDuration: "2 hours",
    tenantName: "Ali",
  };
  assert.equal(whenText("2026-12-07", "10:00"), "7/12/2026 10:00");
  const ms = dispatchMalay(i);
  assert.match(ms, /^ARAHAN KERJA PEMBAIKAN – Bliss Rooms/);
  assert.match(ms, /Unit \/ Bilik \(Room code\): PXC250305/);
  assert.match(ms, /1\. 冷气不冷\n2\. 冷气滴水/);
  assert.match(ms, /Bahan disediakan oleh: Tukang/);
  assert.match(ms, /Permit: Sudah diluluskan/);
  const zh = dispatchChinese(i);
  assert.match(zh, /到达日期和时间：7\/12\/2026 10:00/);
  assert.match(zh, /材料由谁买：师傅/);
  const en = tenantNotice(i);
  assert.match(en, /^Hi Ali, this is Bliss Rooms\./);
  assert.match(en, /fix 冷气不冷 at your room \(PXC250305\)/);
  // 不知道的留空格
  assert.match(tenantNotice({ ...i, tenantName: null, estDuration: null }), /Hi ____,[\s\S]*Estimated duration: ____/);
});
