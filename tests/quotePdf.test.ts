/** 报价 PDF（docs/RULES.md 第 2 条）：跟 WhatsApp 文字同一套金额，只印英文。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { buildQuoteText, computeQuote, quoteDefaultsFor, quoteShareText, type QuoteInput } from "@/lib/quote";
import { buildQuotePdf, quotePdfName } from "@/lib/quotePdf";

const d = quoteDefaultsFor(null);
const q: QuoteInput = {
  roomCode: "PC-C1423-03",
  propertyName: "Pangsapuri Cemara",
  roomRent: 650,
  carparkRent: 130,
  carparkLabel: "Lot G-903",
  depositIncludesCarpark: false,
  securityMonths: d.securityMonths,
  utilitiesMonths: d.utilitiesMonths,
  advanceMonths: d.advanceMonths,
  accessCardSets: 2,
  accessCardPerSet: d.accessCardPerSet,
  adminFee: 250,
  moveInDate: "2026-12-15",
  commencementDate: "2026-12-15",
  chargeProrata: true,
  tenureMonths: 12,
  payBy: "2026-12-18",
};

test("报价 PDF：一页、文件名用 Room code，中文名字不会让它出错", async () => {
  const r = computeQuote(q);
  assert.equal(r.ok, true);
  const bytes = await buildQuotePdf(q, r, { today: "2026-12-11", tenantName: "Ali 阿里" });
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 1);
  assert.equal(doc.getTitle(), "Rental Quotation PC-C1423-03");
  assert.equal(quotePdfName(q, "2026-12-11"), "Quotation-PC-C1423-03-20261211.pdf");
});

test("报价 PDF 的 WhatsApp 话：总额跟报价一样", () => {
  const r = computeQuote(q);
  // 押金 650 + 水电押 325 + 预付 780 + Pro-rata 17 天 427.74 + 门卡 2 套 200 + Admin Fee 250
  assert.equal(r.total, 2632.74);
  assert.match(quoteShareText(q, r, { lang: "en", tenantName: "Ali" }), /^Hi Ali, here is the rental quotation for PC-C1423-03 \(Pangsapuri Cemara\)\. Total to pay before key handover: RM2,632\.74\./);
  assert.match(quoteShareText(q, r, { lang: "zh" }), /交钥匙前总额：RM2,632\.74/);
});

test("报价：转账备注一定要写房号，PDF 话、WhatsApp 文字都大字（*粗体*）提醒", () => {
  const r = computeQuote(q);
  assert.match(quoteShareText(q, r, { lang: "en" }), /\*Please put the room code PC-C1423-03 in your transfer reference\.\*/);
  assert.match(quoteShareText(q, r, { lang: "zh" }), /\*转账备注一定要写房号 PC-C1423-03。\*/);
  const bank = { name: "HONG LEONG BANK", accNo: "123", holder: "BLISS ROOMS ENTERPRISE" };
  assert.match(buildQuoteText(q, r, { lang: "en", companyName: "BLISS ROOMS ENTERPRISE", today: "2026-12-11", bank }), /\*IMPORTANT: put the room code PC-C1423-03 in your transfer reference\*/);
  assert.match(buildQuoteText(q, r, { lang: "zh", companyName: "BLISS ROOMS ENTERPRISE", today: "2026-12-11", bank }), /\*重要：转账备注一定要写房号 PC-C1423-03\*/);
});
