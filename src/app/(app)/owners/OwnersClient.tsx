"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import Pill from "@/components/Pill";
import { CARD, PageNote, PageTitle, PillSwitch } from "@/components/PageUI";
import { UnitRef, useCodeText } from "@/components/RoomRef";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtMoney } from "@/lib/format";
import { LEASE_STATE, type LeaseState, type OwnerRow } from "@/lib/ownerLedger";

type Data = { today: string; owners: OwnerRow[]; noOwner: { propertyCode: string; unitRef: string | null; name: string }[] };
type Tab = "all" | "soon";

export default function OwnersClient() {
  const { t } = useLanguage();
  const codeText = useCodeText();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");

  useEffect(() => {
    fetch("/api/owners")
      .then((r) => r.json())
      .then((d) => (d.success ? setData(d) : setError(d.message)))
      .catch(() => setError("网络错误"));
  }, []);

  const list = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.owners.filter(
      (o) =>
        (tab === "all" || o.state === "ENDED" || o.state === "EXPIRING") &&
        (!s ||
          o.name.toLowerCase().includes(s) ||
          o.phones.some((p) => p.includes(s)) ||
          o.units.some((u) =>
            [u.propertyCode, codeText.unitSearch(u.propertyCode), u.name, u.payeeName].filter(Boolean).some((v) => String(v).toLowerCase().includes(s)),
          )),
    );
  }, [data, tab, q, codeText]);

  if (error) return <PageNote tone="error">{error}</PageNote>;
  if (!data) return <PageNote>{t("加载中…", "Loading…")}</PageNote>;
  const soon = data.owners.filter((o) => o.state === "ENDED" || o.state === "EXPIRING").length;
  const rent = data.owners.reduce((s, o) => s + o.monthlyRent, 0);
  const dep = data.owners.reduce((s, o) => s + o.deposit, 0);

  return (
    <div className="space-y-4">
      <PageTitle
        title={t("屋主清单", "Owners")}
        count={data.owners.length}
        subtitle={t("资料从每个单位的屋主资料拉过来；要改去 楼盘 → 单位资料", "Pulled from each unit's owner details; edit them on the unit")}
      />
      {/* 2 across on a phone (the amounts stay on one line), 3 across on a computer. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat k={t("每月付屋主（包租）", "Monthly owner rent")} v={fmtMoney(rent)} />
        <Stat k={t("屋主押金合计", "Owner deposits")} v={fmtMoney(dep)} />
        <Stat k={t("快到期 / 已到期", "Expiring / ended")} v={String(soon)} warn={soon > 0} wide />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <PillSwitch
          items={[
            { key: "all" as Tab, label: t("全部", "All") },
            { key: "soon" as Tab, label: `${t("快到期 / 已到期", "Expiring / ended")} ${soon}` },
          ]}
          value={tab}
          onChange={setTab}
        />
        <input className="input !w-full sm:!w-64" placeholder={t("搜屋主、电话、单位", "Search owner, phone, unit")} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {list.map((o) => (
        <div key={o.key} className={CARD}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-gray-900">{o.name}</span>
                <StatePill s={o.state} />
                <span className="text-xs text-gray-500">
                  {o.units.length} {t("个单位", "units")}
                </span>
              </div>
              <div className="text-xs text-gray-500">{o.phones.join(" · ") || t("没有电话", "No phone")}</div>
            </div>
            <div className="shrink-0 text-right text-xs text-gray-500">
              {o.monthlyRent > 0 && <div className="text-sm font-bold text-gray-900">{fmtMoney(o.monthlyRent)}/{t("月", "mo")}</div>}
              {o.deposit > 0 && <div>{t("押金", "Deposit")} {fmtMoney(o.deposit)}</div>}
            </div>
          </div>
          <ul className="mt-2 divide-y divide-gray-100 text-sm">
            {o.units.map((u) => (
              <li key={u.propertyCode} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-1.5">
                <div className="min-w-0">
                  <Link href={`/units/${u.propertyCode}`} className="font-medium text-brand hover:underline">
                    <UnitRef propertyCode={u.propertyCode} fallback="font-medium" /> <span className="font-normal text-gray-500">{u.name}</span>
                  </Link>
                  {u.payeeName && (
                    <div className="text-xs text-gray-600">
                      {t("付给：", "Pay to: ")}
                      {u.payeeName}
                    </div>
                  )}
                </div>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-gray-600">
                  <Pill tone={u.kind === "MANAGED" ? "blue" : "gray"}>{u.kind === "MANAGED" ? t("代管", "Managed") : t("包租", "Leased")}</Pill>
                  {u.kind === "LEASED" && u.rent !== null && <span>{fmtMoney(u.rent)}</span>}
                  {u.kind === "MANAGED" && u.feeRate !== null && <span>{t("管理费", "Fee")} {Math.round(u.feeRate * 1000) / 10}%</span>}
                  <span>
                    {t("到期", "Ends")} {fmtDate(u.leaseEnd)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {list.length === 0 && <PageNote>{t("没有符合的屋主", "No owners match")}</PageNote>}

      {data.noOwner.length > 0 && (
        <div className={CARD}>
          <div className="mb-1 text-[15px] font-semibold text-gray-900">{t(`有租金 / 管理费但没写屋主名字 ${data.noOwner.length}`, `Units with no owner name ${data.noOwner.length}`)}</div>
          <ul className="text-sm">
            {data.noOwner.map((u) => (
              <li key={u.propertyCode}>
                <Link href={`/units/${u.propertyCode}`} className="text-brand hover:underline">
                  <UnitRef propertyCode={u.propertyCode} fallback /> · {u.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function StatePill({ s }: { s: LeaseState }) {
  const { t } = useLanguage();
  const x = LEASE_STATE[s];
  return <Pill tone={x.tone}>{t(x.zh, x.en)}</Pill>;
}

function Stat({ k, v, warn, wide }: { k: string; v: string; warn?: boolean; wide?: boolean }) {
  return (
    <div className={`${CARD} !p-3 ${wide ? "col-span-2 sm:col-span-1" : ""}`}>
      <div className="text-[11px] text-gray-500">{k}</div>
      <div className={`whitespace-nowrap text-base font-bold tabular-nums ${warn ? "text-amber-700" : "text-gray-900"}`}>{v}</div>
    </div>
  );
}
