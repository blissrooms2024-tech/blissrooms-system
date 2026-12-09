import { test } from "node:test";
import assert from "node:assert/strict";
import { firstRepeatMonth, nextMonth, repeatDueDay, repeatDueNow } from "../src/lib/todoRepeat";

test("每月重复：几号到期，短的月份用月尾", () => {
  assert.equal(repeatDueDay("2026-12", 14), "2026-12-14");
  assert.equal(repeatDueDay("2027-02", 31), "2027-02-28");
  assert.equal(repeatDueDay("2028-02", 30), "2028-02-29");
  assert.equal(nextMonth("2026-12"), "2027-01");
});

test("每月重复：第一个月 = 这个月（那天还没过）或下个月", () => {
  assert.equal(firstRepeatMonth("2026-12-09", 14), "2026-12");
  assert.equal(firstRepeatMonth("2026-12-09", 9), "2026-12");
  assert.equal(firstRepeatMonth("2026-12-09", 3), "2027-01");
});

test("每月重复：每个月只派一次", () => {
  const r = { active: true, startMonth: "2026-12", lastMonth: null as string | null };
  assert.equal(repeatDueNow(r, "2026-12-09"), true);
  assert.equal(repeatDueNow({ ...r, lastMonth: "2026-12" }, "2026-12-20"), false);
  assert.equal(repeatDueNow({ ...r, lastMonth: "2026-12" }, "2027-01-01"), true);
  assert.equal(repeatDueNow({ ...r, startMonth: "2027-01" }, "2026-12-09"), false);
  assert.equal(repeatDueNow({ ...r, active: false }, "2026-12-09"), false);
});
