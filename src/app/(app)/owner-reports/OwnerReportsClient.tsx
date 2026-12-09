"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import Pill from "@/components/Pill";
import { CARD, CardTitle, PageNote, PageTitle } from "@/components/PageUI";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtMoney } from "@/lib/format";
import { OWNER_REPORT_STATUS, monthTitle, type OwnerReportStatus } from "@/lib/ownerReport";
import type { OwnerReportView } from "@/lib/ownerReportServer";

type Owner = { ownerKey: string; ownerName: string; ownerPhone: string | null; units: string[]; hasReport: boolean };
type Check = { propertyCode: string; name: string; unitRef: string | null; landlord: string | null; issues: string[] };
type Data = { month: string; reports: OwnerReportView[]; owners: Owner[]; checks: Check[]; canEdit: boolean };

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default function OwnerReportsClient({ initialMonth }: { initialMonth: string }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [month, setMonth] = useState(initialMonth);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/owner-reports${month ? `?month=${month}` : ""}`);
    const d = await res.json().catch(() => ({ success: false, message: "网络错误" }));
    if (!d.success) return setError(d.message);
    setError("");
    setData(d);
    if (!month) setMonth(d.month);
  }, [month]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load; state is set after the fetch resolves
    load();
  }, [load]);

  async function generate() {
    if (!data) return;
    setBusy(true);
    const res = await fetch("/api/owner-reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month: data.month }) });
    const d = await res.json().catch(() => ({ success: false, message: "网络错误" }));
    setBusy(false);
    if (d.success) toast.success(d.message);
    else toast.danger(d.message);
    load();
  }

  if (error) return <PageNote tone="error">{error}</PageNote>;
  if (!data) return <PageNote>{t("加载中…", "Loading…")}</PageNote>;
  const missing = data.owners.filter((o) => !o.hasReport);

  return (
    <div className="space-y-4">
      <PageTitle
        title={t("屋主报表", "Owner Reports")}
        count={data.reports.length}
        subtitle={t("每月 1 号自动生成上个月的草稿；检查、确认后用 WhatsApp 发 PDF 给屋主", "Drafts for last month are made on the 1st; check, confirm, then WhatsApp the PDF to the owner")}
      />

      <div className="flex items-center justify-between gap-2">
        <button type="button" className="btn-soft" onClick={() => setMonth(shiftMonth(data.month, -1))} aria-label={t("上个月", "Previous month")}>
          ‹
        </button>
        <div className="text-[15px] font-semibold text-gray-900">{monthTitle(data.month)}</div>
        <button type="button" className="btn-soft" onClick={() => setMonth(shiftMonth(data.month, 1))} aria-label={t("下个月", "Next month")}>
          ›
        </button>
      </div>

      {data.reports.map((r) => {
        const st = OWNER_REPORT_STATUS[r.status as OwnerReportStatus] ?? OWNER_REPORT_STATUS.DRAFT;
        return (
          <Link key={r.reportCode} href={`/owner-reports/${r.reportCode}`} className={`${CARD} block hover:ring-1 hover:ring-brand/30`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-gray-900">{r.ownerName}</span>
                  <Pill tone={st.tone}>{t(st.zh, st.en)}</Pill>
                  {r.transferDate ? <Pill tone="teal">{t("已转账", "Transferred")}</Pill> : <Pill tone="amber">{t("未转账", "Not transferred")}</Pill>}
                </div>
                <div className="mt-0.5 text-xs text-gray-500">
                  {r.reportCode} · {r.data.units.map((u) => u.unitRef ?? u.title).join("、")}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[11px] text-gray-500">Payout</div>
                <div className="text-base font-bold text-gray-900">{fmtMoney(r.payout)}</div>
              </div>
            </div>
          </Link>
        );
      })}

      {data.canEdit && missing.length > 0 && (
        <div className={CARD}>
          <CardTitle
            title={t(`还没有报表的屋主 ${missing.length}`, `Owners without a report ${missing.length}`)}
            sub={missing.map((o) => o.ownerName).join("、")}
            action={
              <button type="button" className="btn-primary" disabled={busy} onClick={generate}>
                {busy ? t("生成中…", "Generating…") : t("生成草稿", "Make drafts")}
              </button>
            }
          />
        </div>
      )}
      {data.reports.length === 0 && data.owners.length === 0 && (
        <PageNote>{t("还没有屋主单位。在 楼盘 → 单位资料 填屋主名字和管理费 %，单位就会出现在这里。", "No owner units yet. Fill in the owner name and management fee % on the unit's info.")}</PageNote>
      )}

      {data.checks.length > 0 && (
        <div className={CARD}>
          <CardTitle title={t(`缺资料的单位 ${data.checks.length}`, `Units missing details ${data.checks.length}`)} sub={t("在 楼盘 → 单位资料 补上；同一位屋主的单位，屋主名字要写得一样", "Fill in on the unit's info; units of the same owner need the same owner name")} />
          <ul className="divide-y divide-gray-100">
            {data.checks.map((c) => (
              <li key={c.propertyCode} className="flex items-start justify-between gap-3 py-2">
                <Link href={`/units/${c.propertyCode}`} className="min-w-0 text-sm font-medium text-brand hover:underline">
                  {c.unitRef ?? c.propertyCode} · {c.name}
                  {c.landlord && <span className="ml-1 text-xs font-normal text-gray-500">（{c.landlord}）</span>}
                </Link>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  {c.issues.map((i) => (
                    <Pill key={i} tone="rose">
                      {i}
                    </Pill>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
