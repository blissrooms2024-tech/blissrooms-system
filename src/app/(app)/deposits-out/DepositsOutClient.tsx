"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import Pill from "@/components/Pill";
import { CARD, PageNote, PageTitle, PillSwitch } from "@/components/PageUI";
import { UnitRef } from "@/components/RoomRef";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtMoney } from "@/lib/format";
import { DEPOSIT_KIND, LEASE_STATE, depositTotals, type DepositKind, type DepositOut } from "@/lib/ownerLedger";

type Tab = "ALL" | DepositKind;

export default function DepositsOutClient({ canEdit }: { canEdit: boolean }) {
  const { t } = useLanguage();
  const [rows, setRows] = useState<DepositOut[] | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("ALL");

  useEffect(() => {
    fetch("/api/deposits-out")
      .then((r) => r.json())
      .then((d) => (d.success ? setRows(d.rows) : setError(d.message)))
      .catch(() => setError("网络错误"));
  }, []);

  const totals = useMemo(() => (rows ? depositTotals(rows) : null), [rows]);
  if (error) return <PageNote tone="error">{error}</PageNote>;
  if (!rows || !totals) return <PageNote>{t("加载中…", "Loading…")}</PageNote>;
  const list = rows.filter((r) => tab === "ALL" || r.kind === tab);
  const kinds = Object.keys(DEPOSIT_KIND) as DepositKind[];

  return (
    <div className="space-y-4">
      <PageTitle
        title={t("公司付出去的押金", "Deposits we paid out")}
        count={rows.length}
        subtitle={t("屋主押金、门卡、水电 / WiFi 押金，几时可以拿回来", "Owner, card and utility deposits, and when each comes back")}
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat k={t("总共押在外面", "Total out")} v={fmtMoney(totals.total)} strong />
        {kinds.map((k) => (
          <Stat key={k} k={t(DEPOSIT_KIND[k].zh, DEPOSIT_KIND[k].en)} v={fmtMoney(totals.by[k])} />
        ))}
      </div>
      {totals.due > 0 && (
        <div className={`${CARD} border border-rose-200 !bg-rose-50 text-sm text-rose-800`}>
          {t(`已到期、应该拿回来的押金：${fmtMoney(totals.due)}`, `Due back (ended): ${fmtMoney(totals.due)}`)}
        </div>
      )}
      <PillSwitch
        items={[{ key: "ALL" as Tab, label: t("全部", "All") }, ...kinds.map((k) => ({ key: k as Tab, label: t(DEPOSIT_KIND[k].zh, DEPOSIT_KIND[k].en) }))]}
        value={tab}
        onChange={setTab}
      />

      <div className={CARD}>
        <ul className="divide-y divide-gray-100">
          {list.map((r, i) => {
            const st = LEASE_STATE[r.state];
            return (
              <li key={`${r.propertyCode}-${r.kind}-${i}`} className="flex items-start justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link href={`/units/${r.propertyCode}`} className="font-medium text-brand hover:underline">
                      <UnitRef propertyCode={r.propertyCode} fallback="font-medium" />
                    </Link>
                    <Pill tone="gray">{t(DEPOSIT_KIND[r.kind].zh, DEPOSIT_KIND[r.kind].en)}</Pill>
                    <Pill tone={st.tone}>{t(st.zh, st.en)}</Pill>
                  </div>
                  <div className="text-xs text-gray-600">
                    {r.label}
                    {r.heldBy && ` · ${t("在", "with")} ${r.heldBy}`}
                  </div>
                  <div className="text-xs text-gray-500">
                    {t("可以拿回", "Back on")} {fmtDate(r.backOn)}
                  </div>
                </div>
                <div className="shrink-0 font-semibold tabular-nums">{fmtMoney(r.amount)}</div>
              </li>
            );
          })}
          {list.length === 0 && <li className="py-3 text-sm text-gray-500">{t("没有记录", "Nothing here")}</li>}
        </ul>
      </div>
      {canEdit && (
        <p className="text-xs text-gray-500">
          {t(
            "要加或改：屋主押金在 楼盘 → 编辑单位；门卡押金在 单位资料 → 门卡；水电 / WiFi 押金在 单位资料 → 水电网户口。",
            "To add or change: owner deposit on the unit's edit form; card deposits under Access cards; utility / WiFi deposits under the unit's utility accounts.",
          )}
        </p>
      )}
    </div>
  );
}

function Stat({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={`${CARD} !p-3`}>
      <div className="text-[11px] text-gray-500">{k}</div>
      <div className={`text-base ${strong ? "font-extrabold" : "font-bold"} text-gray-900`}>{v}</div>
    </div>
  );
}
