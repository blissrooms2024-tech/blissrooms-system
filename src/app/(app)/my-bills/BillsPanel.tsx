"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import Lightbox from "@/components/Lightbox";
import StepTimeline, { TimelineStep } from "@/components/StepTimeline";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { paymentTypeLabelLocale } from "@/lib/config";
import { fmtDate, fmtDateTime, fmtMoney as fmt, isPdfUrl } from "@/lib/format";
import BreakdownPayAllModal from "./BreakdownPayAllModal";
import PayTogether from "./PayTogether";
import { readAsDataURL, isOversized } from "@/lib/imageUpload";
import { CARD, CardTitle } from "@/components/PageUI";
import FilePicker from "@/components/FilePicker";
import CompanyBankCard from "@/components/CompanyBankCard";

interface BreakdownRow {
  item: string;
  due: number;
  paid: number;
  outstanding: number;
  /** Slips for this item still waiting for Admin's review. */
  reviewing?: number;
}

interface PaymentRow {
  id: string;
  paymentCode: string;
  type: string;
  amountDue: number;
  amountPaid: number;
  /** Unpaid bill: what's really still owed (null = all of amountDue). */
  owed?: number | null;
  /** The bill's own amount, when part of it is already covered by other money. */
  billAmount?: number;
  status: string;
  dueDate: string | null;
  paidDate: string | null;
  receiptLink: string | null;
  reviewNote: string | null;
  periodMonth: string | null;
  customLabel: string | null;
  notes?: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  /** Full timestamps (paidDate / reviewedAt above are the day only) */
  paidAt?: string | null;
  reviewedAtTime?: string | null;
}

/** Metered usage bills (抄表开单) carry a note explaining how the amount was worked out. */
const usageNote = (b: PaymentRow) => (["ELECTRIC", "DRYER", "AC"].includes(b.type) && b.periodMonth && b.notes ? b.notes : null);
/** Days a metered aircon bill is overdue (0 if not), Malaysia date. Under the agreement the
 * company may suspend the aircon supply, so the tenant is warned on the bill. */
const acOverdueDays = (b: PaymentRow) => {
  if (b.type !== "AC" || !b.periodMonth || !b.dueDate || (b.status !== "PENDING" && b.status !== "REJECTED")) return 0;
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const due = b.dueDate.slice(0, 10);
  return due < today ? Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000) : 0;
};


const BILL_FLOW = ["PENDING", "PENDING_REVIEW", "Paid"];

function buildBillSteps(b: PaymentRow, t: (zh: string, en: string) => string): TimelineStep[] {
  if (b.status === "REJECTED") {
    return [
      { label: t("账单已开", "Bill Issued"), state: "done" },
      { label: t("已上传交易单", "Slip Uploaded"), state: "done" },
      { label: t("已拒绝", "Rejected"), sublabel: b.reviewNote ?? undefined, state: "rejected" },
    ];
  }
  const currentIndex = BILL_FLOW.indexOf(b.status);
  return [
    { label: t("账单已开", "Bill Issued"), state: 0 < currentIndex ? "done" : currentIndex === 0 ? "active" : "pending" },
    {
      label: t("已上传交易单", "Slip Uploaded"),
      sublabel: b.paidDate ? fmtDateTime(b.paidAt ?? b.paidDate) : undefined,
      state: 1 < currentIndex ? "done" : currentIndex === 1 ? "active" : "pending",
    },
    {
      label: t("已批准", "Approved"),
      sublabel: currentIndex === 2 && b.reviewedBy ? `${b.reviewedBy} · ${fmtDateTime(b.reviewedAtTime ?? b.reviewedAt)}` : undefined,
      state: currentIndex === 2 ? "done" : "pending",
    },
  ];
}

export default function BillsPanel({ contractCode }: { contractCode: string }) {
  const toast = useToast();
  const { locale, t } = useLanguage();
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [breakdown, setBreakdown] = useState<BreakdownRow[]>([]);
  const [totals, setTotals] = useState({ due: 0, paid: 0, outstanding: 0 });
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [payingAll, setPayingAll] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/contracts/${contractCode}/payments`);
    const data = await res.json();
    if (!data.success) {
      toast.danger(data.message);
      return;
    }
    // AC top-ups live on their own 冷气充值 page now, not here.
    // Prepaid aircon top-ups (no billing month) live on the aircon page; metered aircon bills
    // from 抄表开单 carry a month and are paid here like any other bill.
    // An unpaid bill is shown for what's really still owed on it: part (or all) may already be
    // covered by the 预收余额 (money paid ahead, docs/RULES.md 第 5 条) — fully covered ones
    // aren't asked for at all.
    const waiting = (p: PaymentRow) => p.status === "PENDING" || p.status === "REJECTED";
    setPayments(
      (data.payments as PaymentRow[])
        .filter((p) => !(p.type === "AC" && !p.periodMonth))
        .filter((p) => !(waiting(p) && p.owed === 0))
        .map((p) => (waiting(p) && p.owed != null && p.owed < p.amountDue ? { ...p, billAmount: p.amountDue, amountDue: p.owed } : p))
    );
    setBreakdown(data.breakdown ?? []);
    setTotals({ due: data.totalDue, paid: data.totalPaid, outstanding: data.totalOutstanding });
  }, [contractCode, toast]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // How much the tenant transferred, per bill — required before the slip can be picked, so
  // Admin checks it against the bank instead of guessing (docs/RULES.md 第 5 条).
  const [slipAmounts, setSlipAmounts] = useState<Record<string, string>>({});
  const slipAmountOf = (id: string) => Number(slipAmounts[id] ?? "");

  async function uploadSlip(paymentId: string, file: File) {
    const amount = slipAmountOf(paymentId);
    if (!(amount > 0)) {
      toast.warning(t("请先填转了多少钱", "Please enter how much you transferred first"));
      return;
    }
    if (isOversized(file)) {
      toast.warning(t("文件太大(超过3MB)，请压缩", "File too large (over 3MB) — please compress it"));
      return;
    }
    setUploadingId(paymentId);
    try {
      const dataUrl = await readAsDataURL(file);
      const res = await fetch(`/api/contracts/${contractCode}/bills/${paymentId}/slip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl, amount }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        load();
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setUploadingId(null);
    }
  }

  const actionable = payments.filter((p) => p.status !== "Paid");
  const paidHistory = payments.filter((p) => p.status === "Paid");
  // Only an item with its own Admin-opened bill (PENDING) or a rejected one (REJECTED) is
  // excluded here — those already have a single-item upload widget below. An item with a slip
  // under review (tenant already paid, waiting on Admin) stays payable for the rest of what it
  // owes, so tenants can top up — what's under review is taken off, so the same money can't be
  // sent twice (same as the server: docs/RULES.md 第 5 条).
  const blockedTypes = new Set(actionable.filter((p) => p.status === "PENDING" || p.status === "REJECTED").map((p) => p.type));
  const payableOf = (b: BreakdownRow) => Math.max(Math.round((b.outstanding - (b.reviewing ?? 0)) * 100) / 100, 0);
  const payableItems = breakdown.filter((b) => payableOf(b) > 0 && !blockedTypes.has(b.item)).map((b) => ({ ...b, outstanding: payableOf(b) }));
  const payableTotal = Math.round(payableItems.reduce((s, b) => s + b.outstanding, 0) * 100) / 100;
  // Bills still waiting for the tenant's slip (not yet uploaded, or rejected and needing a redo).
  const waitingBills = actionable.filter((p) => (p.status === "PENDING" || p.status === "REJECTED") && p.amountDue > 0);
  const billedOutstanding = waitingBills.length;
  // Shown where the "Pay" shortcut would be when everything still owed already has a bill:
  // pay on the bill itself (or "Pay together" when there are two or more).
  const billedHint = (
    <a href={`#bills-to-pay-${contractCode}`} className="block rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
      {billedOutstanding >= 2
        ? t(
            "👇 剩下还欠的已经开了账单：一次转账付几张，用下面的「一起付」上传一张收据；只付一张，就在那张账单上传。",
            "👇 What's left already has bills — paying several in one transfer? Use \"Pay together\" below with one slip; paying just one? Upload on that bill."
          )
        : t(
            "👇 剩下还欠的已经开了账单，请在下面「待处理账单」那张账单上传付款证明。",
            "👇 What's left already has a bill — please upload your proof of payment on that bill under \"Bills to pay\" below."
          )}
    </a>
  );

  return (
    <div className={CARD}>
      <CardTitle title={contractCode} sub={t("这张合同的账单", "Bills for this contract")} />

      <div className="my-3">
        <Box label={t("还欠", "Outstanding")} value={fmt(totals.outstanding)} color="text-red-600" />
      </div>

      {totals.outstanding > 0 && (
        <div className="mb-3.5">
          <CompanyBankCard />
        </div>
      )}

      {breakdown.length > 0 && (
        <>
          <h2 className="mb-1.5 text-[15px] font-semibold text-gray-900">{t("费用明细", "Fee breakdown")}</h2>
          {/* Phone: one compact row per item instead of a 4-column table. */}
          <div className="mb-3.5 divide-y divide-gray-100 rounded-lg border border-gray-200 sm:hidden">
            {breakdown.map((b) => (
              <div key={b.item} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <div className="font-medium">{paymentTypeLabelLocale(b.item, null, locale)}</div>
                  <div className="text-xs text-gray-500">
                    {t("应收", "Due")} {fmt(b.due)} · {t("已收", "Paid")} {fmt(b.paid)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {b.outstanding > 0 ? (
                    <span className="font-semibold text-red-600">{fmt(b.outstanding)}</span>
                  ) : (
                    <span className="text-green-700">{t("✅清", "✅ Settled")}</span>
                  )}
                  {(b.reviewing ?? 0) > 0 && (
                    <span className="block text-xs text-amber-700">
                      {t("审核中", "Under review")} {fmt(b.reviewing ?? 0)}
                    </span>
                  )}
                </div>
              </div>
            ))}
            {/* Same as the desktop table: the lump-sum shortcut only shows when something is
                still unbilled. Otherwise tenants tap "Pay" and land on a locked form saying
                "nothing payable" while the page says they still owe money — point them at the
                bills below instead. */}
            {payableTotal > 0 ? (
              <div className="flex items-center justify-between gap-3 bg-gray-50 px-3 py-3 text-sm font-semibold">
                <div className="min-w-0">
                  <div className="text-xs font-normal text-gray-500">{t("还欠总额 (未开账单项目)", "Total Outstanding (Not Yet Billed)")}</div>
                  <div className="text-red-600">{fmt(payableTotal)}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setPayingAll(true)}
                  className="shrink-0 rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-dark"
                >
                  {t("付款", "Pay")}
                </button>
              </div>
            ) : (
              billedOutstanding > 0 && <div className="bg-gray-50 px-3 py-3">{billedHint}</div>
            )}
          </div>
          <table className="mb-3.5 hidden w-full text-sm sm:table">
            <thead>
              <tr className="bg-gray-50 text-left text-gray-600">
                <th className="px-2.5 py-1.5 font-semibold">{t("项目", "Item")}</th>
                <th className="px-2.5 py-1.5 font-semibold">{t("应收", "Due")}</th>
                <th className="px-2.5 py-1.5 font-semibold">{t("已收", "Paid")}</th>
                <th className="px-2.5 py-1.5 font-semibold">{t("还欠", "Outstanding")}</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.map((b) => (
                <tr key={b.item} className="border-b border-gray-100">
                  <td className="px-2.5 py-1.5">{paymentTypeLabelLocale(b.item, null, locale)}</td>
                  <td className="px-2.5 py-1.5">{fmt(b.due)}</td>
                  <td className="px-2.5 py-1.5">{fmt(b.paid)}</td>
                  <td className="px-2.5 py-1.5">
                    {b.outstanding > 0 ? (
                      <span className="font-semibold text-red-600">{fmt(b.outstanding)}</span>
                    ) : (
                      <span className="text-green-700">{t("✅清", "✅ Settled")}</span>
                    )}
                    {(b.reviewing ?? 0) > 0 && (
                      <span className="block text-xs text-amber-700">
                        {t("审核中", "Under review")} {fmt(b.reviewing ?? 0)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold">
                <td className="px-2.5 py-1.5" colSpan={3}>
                  {t("还欠总额 (未开账单项目)", "Total Outstanding (Not Yet Billed)")}
                </td>
                <td className="px-2.5 py-1.5">
                  <span className="flex items-center gap-1.5">
                    <span className={payableTotal > 0 ? "text-red-600" : "text-gray-400"}>{fmt(payableTotal)}</span>
                    {/* Only offer the lump-sum shortcut when there's actually something unbilled to
                        pay — otherwise tenants tap it and land on a fully locked form. */}
                    {payableTotal > 0 && (
                      <button
                        type="button"
                        onClick={() => setPayingAll(true)}
                        className="rounded-full bg-brand px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-brand-dark"
                      >
                        {t("付款", "Pay")}
                      </button>
                    )}
                  </span>
                </td>
              </tr>
              {payableTotal <= 0 && billedOutstanding > 0 && (
                <tr>
                  <td colSpan={4} className="px-2.5 pt-2">
                    {billedHint}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}

      {waitingBills.length >= 2 && (
        // Remount when the set of waiting bills changes so every bill starts ticked again.
        <PayTogether key={waitingBills.map((b) => b.id).join(",")} contractCode={contractCode} bills={waitingBills} onDone={load} />
      )}

      {actionable.length > 0 && (
        <>
          <h2 id={`bills-to-pay-${contractCode}`} className="mb-1.5 scroll-mt-20 text-[15px] font-semibold text-gray-900">
            {t("待处理账单", "Bills to pay")} <span className="text-sm font-normal text-gray-400">{actionable.length}</span>
          </h2>
          <div className="space-y-2.5">
            {actionable.map((b) => {
              return (
                <div key={b.id} className="rounded-lg border border-gray-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-[160px] flex-1">
                      <b className="text-sm">{paymentTypeLabelLocale(b.type, b.customLabel, locale)}</b>{" "}
                      <span className="text-sm text-gray-600">{fmt(b.amountDue)}</span>
                      {b.billAmount != null && (
                        <span className="ml-1.5 text-xs text-teal-700">
                          {t(`（账单 ${fmt(b.billAmount)}，已用预收余额抵 ${fmt(b.billAmount - b.amountDue)}）`, `(bill ${fmt(b.billAmount)}, ${fmt(b.billAmount - b.amountDue)} covered by money paid ahead)`)}
                        </span>
                      )}
                      {b.periodMonth && <span className="ml-1.5 text-xs text-gray-400">({b.periodMonth})</span>}
                      {usageNote(b) && <div className="text-xs text-gray-500">{usageNote(b)}</div>}
                      <div className="text-xs text-gray-500">
                        {t("到期日", "Due Date")}: {fmtDate(b.dueDate)}
                      </div>
                      {acOverdueDays(b) > 0 && (
                        <div className="mt-1 rounded-md bg-rose-50 px-2 py-1 text-xs font-medium text-rose-700">
                          {t(
                            `已逾期 ${acOverdueDays(b)} 天。按合约，公司可以暂停冷气供电，直到账单付清，请尽快付款。`,
                            `${acOverdueDays(b)} days overdue. Under the tenancy agreement, the company may suspend the air-cond supply until this is paid — please pay soon.`
                          )}
                        </div>
                      )}
                      <Link
                        href={`/invoice/${b.paymentCode}`}
                        target="_blank"
                        className="mt-1 inline-block py-1 text-xs font-semibold text-brand underline"
                      >
                        {t("📄 查看正式 Invoice", "📄 View Official Invoice")}
                      </Link>
                    </div>
                    <div className="w-full sm:w-auto sm:min-w-[150px]">
                      <StepTimeline steps={buildBillSteps(b, t)} />
                    </div>
                  </div>
                  {b.status === "PENDING_REVIEW" && b.receiptLink && (
                    isPdfUrl(b.receiptLink) ? (
                      <a
                        href={b.receiptLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-block text-xs font-semibold text-brand underline"
                      >
                        {t("📄 查看已上传的交易单 (PDF)", "📄 View Uploaded Slip (PDF)")}
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setZoomUrl(b.receiptLink)}
                        className="mt-2 text-xs font-semibold text-brand underline"
                      >
                        {t("🧾 查看已上传的交易单", "🧾 View Uploaded Slip")}
                      </button>
                    )
                  )}
                  {(b.status === "PENDING" || b.status === "REJECTED") && (
                    <div className="mt-2">
                      <div className="mb-1 text-xs font-semibold text-gray-600">
                        {t("📤 上传这张账单的付款证明", "📤 Upload proof of payment for this bill")}
                      </div>
                      <label className="mb-1.5 block text-xs text-gray-600">
                        {t("1. 你转了多少钱？（照银行收据填）", "1. How much did you transfer? (as on the bank slip)")}
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className="text-sm text-gray-500">RM</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.01"
                            value={slipAmounts[b.id] ?? ""}
                            onChange={(e) => setSlipAmounts((cur) => ({ ...cur, [b.id]: e.target.value }))}
                            placeholder={b.amountDue.toFixed(2)}
                            className="h-10 w-36 rounded-lg border border-gray-200 px-2.5 text-base tabular-nums focus:border-brand focus:outline-none sm:text-sm"
                          />
                        </div>
                      </label>
                      {slipAmountOf(b.id) > 0 && Math.round(slipAmountOf(b.id) * 100) !== Math.round(b.amountDue * 100) && (
                        <p className="mb-1.5 text-xs text-amber-700">
                          {slipAmountOf(b.id) < b.amountDue
                            ? t(`比账单少 ${fmt(b.amountDue - slipAmountOf(b.id))}，剩下的之后要再付。`, `${fmt(b.amountDue - slipAmountOf(b.id))} less than the bill — the rest is still due.`)
                            : t(`比账单多 ${fmt(slipAmountOf(b.id) - b.amountDue)}，多出的先付你其他还没付的账单（例如迟交罚款），再有剩就抵下次账单。`, `${fmt(slipAmountOf(b.id) - b.amountDue)} more than the bill — the extra pays your other unpaid bills (e.g. late penalties) first, then your next bills.`)}
                        </p>
                      )}
                      <div className="mb-1 text-xs text-gray-600">{t("2. 选收据图片", "2. Choose the slip")}</div>
                      <FilePicker
                        onFiles={(f) => f[0] && uploadSlip(b.id, f[0])}
                        accept="image/*,application/pdf"
                        disabled={uploadingId === b.id || !(slipAmountOf(b.id) > 0)}
                      />
                      {uploadingId === b.id && <span className="ml-2 text-sm text-gray-500">{t("上传中...", "Uploading...")}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      <h2 className="mt-4 text-[15px] font-semibold text-gray-900">
        {t("已付款记录", "Payment history")} <span className="text-sm font-normal text-gray-400">{paidHistory.length}</span>
      </h2>
      {/* Phone: payment history as cards. */}
      <div className="mt-1.5 space-y-2 sm:hidden">
        {paidHistory.length === 0 && <div className="py-3 text-center text-sm text-gray-400">{t("还没有付款记录", "No payment history yet")}</div>}
        {paidHistory.map((p) => (
          <div key={p.paymentCode} className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2.5 text-sm">
            <div className="min-w-0">
              <div className="font-medium">
                {paymentTypeLabelLocale(p.type, p.customLabel, locale)}
                {p.periodMonth && <span className="text-gray-400"> ({p.periodMonth})</span>}
              </div>
              <div className="text-xs text-gray-500">
                {fmt(p.amountPaid)} · {fmtDate(p.paidDate)}
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-1">
            {p.receiptLink &&
              (isPdfUrl(p.receiptLink) ? (
                <a href={p.receiptLink} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-700">
                  📎 {t("交易单", "Slip")}
                </a>
              ) : (
                <button type="button" onClick={() => setZoomUrl(p.receiptLink)} className="rounded-lg bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-700">
                  📎 {t("交易单", "Slip")}
                </button>
              ))}
                        <Link
              href={`/receipt/${p.paymentCode}`}
              target="_blank"
              className="shrink-0 rounded-lg bg-brand-light px-3 py-2 text-xs font-semibold text-brand"
            >
              {t("🧾 收据", "🧾 Receipt")}
            </Link>
            </div>
          </div>
        ))}
      </div>
      <table className="mt-1.5 hidden w-full text-sm sm:table">
        <thead>
          <tr className="bg-gray-50 text-left text-gray-600">
            <th className="px-2.5 py-1.5 font-semibold">{t("项目", "Item")}</th>
            <th className="px-2.5 py-1.5 font-semibold">{t("金额", "Amount")}</th>
            <th className="px-2.5 py-1.5 font-semibold">{t("日期", "Date")}</th>
            <th className="px-2.5 py-1.5 font-semibold">{t("Admin 审核", "Reviewed By")}</th>
            <th className="px-2.5 py-1.5 font-semibold">{t("交易单 / 收据", "Slip / Receipt")}</th>
          </tr>
        </thead>
        <tbody>
          {paidHistory.length === 0 && (
            <tr>
              <td colSpan={5} className="py-3 text-center text-gray-400">
                {t("还没有付款记录", "No payment history yet")}
              </td>
            </tr>
          )}
          {paidHistory.map((p) => (
            <tr key={p.paymentCode} className="border-b border-gray-100">
              <td className="px-2.5 py-1.5">
                {paymentTypeLabelLocale(p.type, p.customLabel, locale)}
                {p.periodMonth && <span className="text-gray-400"> ({p.periodMonth})</span>}
              </td>
              <td className="px-2.5 py-1.5">{fmt(p.amountPaid)}</td>
              <td className="px-2.5 py-1.5">{fmtDateTime(p.paidAt ?? p.paidDate)}</td>
              <td className="px-2.5 py-1.5 text-xs">
                {p.reviewedBy ? (
                  <>
                    {p.reviewedBy}
                    <br />
                    {fmtDateTime(p.reviewedAtTime ?? p.reviewedAt)}
                  </>
                ) : (
                  "-"
                )}
              </td>
              <td className="px-2.5 py-1.5">
{p.receiptLink &&
              (isPdfUrl(p.receiptLink) ? (
                <a href={p.receiptLink} target="_blank" rel="noopener noreferrer" className="mb-1 block text-xs font-semibold text-gray-700 underline">
                  📎 {t("交易单", "Slip")}
                </a>
              ) : (
                <button type="button" onClick={() => setZoomUrl(p.receiptLink)} className="mb-1 block text-xs font-semibold text-gray-700 underline">
                  📎 {t("交易单", "Slip")}
                </button>
              ))}
                            <Link href={`/receipt/${p.paymentCode}`} target="_blank" className="text-xs font-semibold text-brand underline">
                  {t("🧾 查看 Receipt", "🧾 View Receipt")}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {zoomUrl && <Lightbox src={zoomUrl} alt={t("交易单", "Transaction Slip")} onClose={() => setZoomUrl(null)} />}

      {payingAll && (
        <BreakdownPayAllModal
          contractCode={contractCode}
          items={payableItems.map((b) => ({ item: b.item, outstanding: b.outstanding }))}
          total={payableTotal}
          onClose={() => setPayingAll(false)}
          onPaid={load}
        />
      )}
    </div>
  );
}

function Box({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="flex-1 rounded-lg bg-gray-50 p-3 text-center">
      <div className={`text-lg font-bold ${color ?? "text-brand"}`}>{value}</div>
      <div className="text-xs text-gray-500">{label}</div>
    </div>
  );
}
