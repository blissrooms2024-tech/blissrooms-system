"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/LanguageProvider";
import RoomRef, { UnitRef } from "@/components/RoomRef";
import Pill from "@/components/Pill";
import { fmtDate, fmtMoney } from "@/lib/format";
import { maintenanceStatusLabel } from "@/lib/config";
import { gapsText, type Gap } from "@/lib/repairWages";
import { MISSING_LABELS, type missingInfo } from "@/lib/technicians";
import WageJobSheet from "./WageJobSheet";
import PayWagesSheet from "./PayWagesSheet";

export interface WageJob {
  requestCode: string;
  title: string;
  status: string;
  roomCode: string | null;
  propertyCode: string | null;
  worker: string;
  workerType: string | null;
  cost: number | null;
  completedAt: string | null;
  paidAt: string | null;
  payoutCode: string | null;
  month: string | null;
  payeeKey: string | null;
  basis: "RECEIPT" | "QUOTE" | null;
  over: number;
  gaps: Gap[];
  hasUploadLink: boolean;
  files: { tenantPhotos: string[]; before: string[]; after: string[]; quotes: string[]; receipts: string[] };
  quoteAmount: number | null;
  actualAmount: number | null;
}

export interface PayeeRow {
  key: string;
  kind: "STAFF" | "CONTRACTOR" | "MEMBER";
  name: string;
  code: string | null;
  contractorName: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  missing: ReturnType<typeof missingInfo>;
  jobs: string[];
  total: number;
}

export interface WageBoard {
  toCheck: WageJob[];
  wages: WageJob[];
  toPay: PayeeRow[];
  unassigned: string[];
  vouchers: { payoutCode: string; payeeName: string; contractorName: string | null; payeeKind: string; paidAt: string | null; total: number; count: number }[];
}

export function Place({ j }: { j: Pick<WageJob, "roomCode" | "propertyCode"> }) {
  return j.roomCode ? <RoomRef roomCode={j.roomCode} fallback /> : j.propertyCode ? <UnitRef propertyCode={j.propertyCode} fallback /> : <>-</>;
}

/**
 * 报销页「维修工钱」(docs/RULES.md 第 21、31 条):
 *  - 待核对：外包 jobs not finished — the repair person's uploads are already in; Admin adds / replaces,
 *    fills the amounts, then 「存好 · 完成（交去审核）」
 *  - 待出钱：审核通过 wages, one row a person → 出钱 = one transfer = one 付款单
 *  - 付款单, and every wage (booked month, paid date)
 * Boss / Admin act; 会计 only looks. `openJob` / `payJob` come from the 报修页 buttons.
 */
export default function MaintenanceWages({
  board,
  canPay,
  search,
  onChanged,
  openJob,
  payJob,
}: {
  board: WageBoard | null;
  canPay: boolean;
  search: string;
  onChanged: () => void;
  openJob?: string;
  payJob?: string;
}) {
  const { t, locale } = useLanguage();
  const [checking, setChecking] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ key: string; only?: string } | null>(null);
  const [autoOpened, setAutoOpened] = useState(false);

  // Opened from the 报修页: 「自己去报销上传」 → that job's sheet; 「出工钱」 → its person, only it ticked.
  useEffect(() => {
    if (!board || autoOpened) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAutoOpened(true);
    if (openJob && board.toCheck.some((j) => j.requestCode === openJob)) setChecking(openJob);
    if (payJob && canPay) {
      const row = board.toPay.find((p) => p.jobs.includes(payJob));
      if (row) setPaying({ key: row.key, only: payJob });
    }
  }, [board, autoOpened, openJob, payJob, canPay]);

  if (!board) return <div className="rounded-xl bg-white p-8 text-center text-sm text-gray-400 shadow-sm">{t("载入中...", "Loading...")}</div>;

  const q = search.trim().toLowerCase();
  const match = (j: WageJob) => !q || [j.requestCode, j.title, j.worker, j.roomCode, j.propertyCode, j.payoutCode].some((s) => (s ?? "").toLowerCase().includes(q));
  const toCheck = board.toCheck.filter(match);
  const wages = board.wages.filter(match);
  const toPay = board.toPay.filter((p) => !q || [p.name, p.contractorName, p.code, ...p.jobs].some((s) => (s ?? "").toLowerCase().includes(q)));
  const vouchers = board.vouchers.filter((v) => !q || [v.payoutCode, v.payeeName, v.contractorName].some((s) => (s ?? "").toLowerCase().includes(q)));
  const checkJob = board.toCheck.find((j) => j.requestCode === checking) ?? null;
  const payRow = board.toPay.find((p) => p.key === paying?.key) ?? null;
  const allJobs = [...board.toCheck, ...board.wages];

  return (
    <div className="space-y-4">
      {/* 待核对 */}
      <section className="card">
        <h3 className="mb-1 text-base font-semibold text-gray-900">
          {t("外包 · 待核对", "Outsourced · to check")} <span className="text-gray-400">({toCheck.length})</span>
        </h3>
        <p className="mb-3 text-xs text-gray-500">
          {t(
            "师傅用上传链接传的照片、报价单、收据会自动出现。齐了按「存好 · 完成（交去审核）」，之后在报修页「审核通过 · 已完成」。",
            "What the repair person uploads through the link shows up here. When nothing is missing, press 「Save · Done (send for review)」, then approve it on the Maintenance page."
          )}
        </p>
        {toCheck.length === 0 ? (
          <div className="py-4 text-center text-sm text-gray-400">{t("没有要核对的", "Nothing to check")}</div>
        ) : (
          <div className="grid gap-2 lg:grid-cols-2">
            {toCheck.map((j) => (
              <button
                key={j.requestCode}
                type="button"
                onClick={() => setChecking(j.requestCode)}
                className="rounded-lg border border-gray-200 p-3 text-left hover:bg-gray-50"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-gray-400">
                      {j.requestCode} · <Place j={j} />
                    </div>
                    <div className="truncate text-sm font-semibold">{j.title}</div>
                    <div className="truncate text-xs text-gray-500">🔧 {j.worker || "-"}</div>
                  </div>
                  <Pill tone={j.status === "PENDING_REVIEW" ? "teal" : "amber"}>{maintenanceStatusLabel(j.status, locale)}</Pill>
                </div>
                <div className="mt-1.5 text-xs">
                  {j.gaps.length ? (
                    <span className="text-amber-700">{gapsText(j.gaps, locale)}</span>
                  ) : (
                    <span className="text-teal-700">
                      {t("齐了", "Complete")} · {j.cost != null ? fmtMoney(j.cost) : "-"}
                      {j.basis && ` (${j.basis === "RECEIPT" ? t("照收据", "per receipt") : t("照报价", "per quotation")})`}
                    </span>
                  )}
                  {j.over > 0 && <span className="ml-1 font-semibold text-red-600">{t(`比报价多 ${fmtMoney(j.over)}`, `${fmtMoney(j.over)} over quotation`)}</span>}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 待出钱 — one row a person */}
      <section className="card">
        <h3 className="mb-1 text-base font-semibold text-gray-900">
          {t("待出钱", "To pay")} <span className="text-gray-400">({toPay.length})</span>
        </h3>
        <p className="mb-3 text-xs text-gray-500">
          {t("审核通过的工钱，按收钱的人：一次出钱 = 1 次转账 = 1 张付款单。", "Approved wages by who gets paid: one payment = one transfer = one voucher.")}
        </p>
        {toPay.length === 0 ? (
          <div className="py-4 text-center text-sm text-gray-400">{t("没有待出钱的", "Nothing to pay")}</div>
        ) : (
          <div className="divide-y divide-gray-100">
            {toPay.map((p) => (
              <div key={p.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">
                    {p.name}
                    {p.kind !== "CONTRACTOR" && p.contractorName && <span className="font-normal text-gray-500"> · {p.contractorName}</span>}
                    <span className="ml-1 text-xs font-normal text-gray-400">
                      {p.kind === "STAFF" ? t("员工", "staff") : p.kind === "CONTRACTOR" ? "Contractor" : t("分包 / 工人", "sub / worker")}
                    </span>
                  </div>
                  <div className="text-xs text-gray-500">
                    {t(`${p.jobs.length} 张报修`, `${p.jobs.length} repairs`)} · {p.jobs.join("、")}
                  </div>
                  {p.missing.length > 0 && (
                    <div className="mt-0.5 text-xs text-amber-700">
                      {t("缺：", "Missing: ")}
                      {p.missing.map((k) => t(MISSING_LABELS[k].zh, MISSING_LABELS[k].en)).join("、")} ·{" "}
                      <Link href="/technicians" className="font-semibold underline">
                        {t("去维修工名单补", "Fill in on the worker list")}
                      </Link>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-base font-bold">{fmtMoney(p.total)}</span>
                  {canPay && (
                    <button
                      type="button"
                      disabled={p.missing.length > 0}
                      onClick={() => setPaying({ key: p.key })}
                      className="btn-primary px-3 py-1.5 text-sm disabled:opacity-40"
                    >
                      {t("出钱", "Pay")}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {board.unassigned.length > 0 && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {t(
              `${board.unassigned.join("、")}：指派的人不在维修工名单（手填名字的），不能出钱 — 先在维修工名单加，再在报修页重新指派。`,
              `${board.unassigned.join(", ")}: assigned to a name not on the worker list — add them there, then assign again on the Maintenance page.`
            )}
          </p>
        )}
      </section>

      {/* 付款单 */}
      {vouchers.length > 0 && (
        <section className="card">
          <h3 className="mb-2 text-base font-semibold text-gray-900">
            {t("付款单", "Payment vouchers")} <span className="text-gray-400">({vouchers.length})</span>
          </h3>
          <div className="divide-y divide-gray-100">
            {vouchers.map((v) => (
              <Link key={v.payoutCode} href={`/repair-vouchers/${v.payoutCode}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:bg-gray-50">
                <span className="min-w-0">
                  <b className="text-brand">{v.payoutCode}</b> · {v.payeeName}
                  {v.payeeKind === "MEMBER" && v.contractorName ? <span className="text-gray-500"> · {v.contractorName}</span> : null}
                  <span className="text-xs text-gray-400"> · {fmtDate(v.paidAt)} · {t(`${v.count} 张`, `${v.count} jobs`)}</span>
                </span>
                <span className="font-semibold">{fmtMoney(v.total)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* 全部工钱 */}
      <section>
        <h3 className="mb-2 px-1 text-base font-semibold text-gray-900">{t("全部维修工钱", "All repair wages")}</h3>
        {wages.length === 0 ? (
          <div className="rounded-xl bg-white p-8 text-center text-sm text-gray-400 shadow-sm">{t("没有维修工钱", "No repair wages")}</div>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {wages.map((w) => (
              <div key={w.requestCode} className="rounded-xl bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-gray-400">
                      {w.requestCode} · {t("完成", "Done")} {fmtDate(w.completedAt)}
                    </div>
                    <div className="text-lg font-bold">{w.cost != null ? fmtMoney(w.cost) : "-"}</div>
                    {w.over > 0 && <div className="text-xs font-semibold text-red-600">{t(`比报价多 ${fmtMoney(w.over)}`, `${fmtMoney(w.over)} over quotation`)}</div>}
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${w.paidAt ? "bg-teal-50 text-teal-700" : "bg-amber-100 text-amber-800"}`}>
                    {w.paidAt ? t("已出钱", "Paid") : t("待出钱", "To pay")}
                  </span>
                </div>
                <dl className="mt-2 grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1 text-sm">
                  <dt className="text-gray-500">{t("单位", "Unit")}</dt>
                  <dd>
                    <Place j={w} />
                  </dd>
                  <dt className="text-gray-500">{t("做什么", "Job")}</dt>
                  <dd className="min-w-0 break-words">{w.title}</dd>
                  <dt className="text-gray-500">{t("师傅", "Worker")}</dt>
                  <dd>
                    {w.worker || "-"}
                    {w.workerType && <span className="text-xs text-gray-400"> · {w.workerType === "IN_HOUSE" ? t("员工", "staff") : t("外包", "outsourced")}</span>}
                  </dd>
                  {w.basis && (
                    <>
                      <dt className="text-gray-500">{t("工钱", "Wage")}</dt>
                      <dd>{w.basis === "RECEIPT" ? t("照收据", "per receipt") : t("照报价", "per quotation")}</dd>
                    </>
                  )}
                  <dt className="text-gray-500">P&L</dt>
                  <dd>{w.month ?? <span className="text-amber-700">{t("没有单位，没算进 P&L", "No unit — not in P&L")}</span>}</dd>
                  {w.paidAt && (
                    <>
                      <dt className="text-gray-500">{t("出钱", "Paid on")}</dt>
                      <dd>
                        {fmtDate(w.paidAt)}
                        {w.payoutCode && (
                          <>
                            {" · "}
                            <Link href={`/repair-vouchers/${w.payoutCode}`} className="font-semibold text-brand underline">
                              {w.payoutCode}
                            </Link>
                          </>
                        )}
                      </dd>
                    </>
                  )}
                </dl>
                {canPay && !w.paidAt && w.status === "COMPLETED" && w.payeeKey && board.toPay.some((p) => p.key === w.payeeKey) && (
                  <button type="button" onClick={() => setPaying({ key: w.payeeKey!, only: w.requestCode })} className="mt-3 w-full rounded-lg bg-brand-light py-2 text-sm font-semibold text-brand">
                    {t("出钱（这一张）", "Pay (this one)")}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {checkJob && <WageJobSheet job={checkJob} canEdit={canPay} onClose={() => setChecking(null)} onSaved={onChanged} />}
      {payRow && (
        <PayWagesSheet
          payee={payRow}
          jobs={allJobs.filter((j) => payRow.jobs.includes(j.requestCode))}
          only={paying?.only}
          onClose={() => setPaying(null)}
          onPaid={() => {
            setPaying(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
