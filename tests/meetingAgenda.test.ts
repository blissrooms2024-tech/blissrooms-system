import { test } from "node:test";
import assert from "node:assert/strict";
import { agendaLines, cleanAgendaLine } from "../src/lib/meetingAgenda";

test("会议议程：去掉编号和符号", () => {
  assert.equal(cleanAgendaLine("1. 公司 6 jar 比例"), "公司 6 jar 比例");
  assert.equal(cleanAgendaLine("2、NEC 和 FFA 怎么分"), "NEC 和 FFA 怎么分");
  assert.equal(cleanAgendaLine("- 找新单位"), "找新单位");
  assert.equal(cleanAgendaLine("• (3) 月报格式"), "月报格式");
  assert.equal(cleanAgendaLine("☐ 问会计 Form B"), "问会计 Form B");
  assert.equal(cleanAgendaLine("2027 年开 12 间"), "2027 年开 12 间");
});

test("会议议程：一行一项，标题、空行、重复的不算", () => {
  const a = "议程：\n1. 公司 6 jar 比例\n\n2. 月报格式\n待定：\n- 谁先 Fast Track";
  const b = "月报格式。\n- 问会计 Form B";
  assert.deepEqual(agendaLines(a, b), ["公司 6 jar 比例", "月报格式", "谁先 Fast Track", "问会计 Form B"]);
});
