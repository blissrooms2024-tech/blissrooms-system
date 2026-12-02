"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { fmtMoney } from "@/lib/format";
import { useLanguage } from "@/components/LanguageProvider";
import { PageTitle } from "@/components/PageUI";

interface LeaderRow {
  userCode: string;
  name: string;
  total: number;
  thisMonth: number;
  isMe: boolean;
}
interface Data {
  stats: { totalContracts: number; thisMonth: number; occupiedRooms: number; commissionPaid: number; commissionPending: number };
  leaderboard: LeaderRow[];
}

const MEDAL = ["🥇", "🥈", "🥉"];

export default function AgentDashboardClient() {
  const { t } = useLanguage();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/contracts/agent-dashboard")
      .then((r) => r.json())
      .then((d) => {
        if (!d.success) {
          setError(d.message);
          return;
        }
        setData(d);
      })
      .catch(() => setError(t("出错，请稍后再试", "Something went wrong, please try again later")));
  }, [t]);

  const title = <PageTitle title={t("我的总览", "My overview")} />;
  if (error) return <div className="app-type space-y-3">{title}<div className="card text-sm text-red-600">{error}</div></div>;
  if (!data) return <div className="app-type space-y-3">{title}<div className="card text-sm text-gray-500">{t("载入中...", "Loading...")}</div></div>;

  return (
    <div className="app-type space-y-3">
      {title}
      <div className="card">
        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:gap-3.5">
          <Box n={data.stats.totalContracts} l={t("总成交合同", "Total Contracts")} href="/agent-report?period=all" />
          <Box n={data.stats.thisMonth} l={t("本月新增", "This Month")} href="/agent-report?period=month" />
          <Box n={data.stats.occupiedRooms} l={t("出租中房间", "Occupied Rooms")} href="/agent-report?period=all" />
          <Box n={fmtMoney(data.stats.commissionPaid)} l={t("佣金已发", "Commission Paid")} color="text-green-700" href="/agent-commission" />
          <Box n={fmtMoney(data.stats.commissionPending)} l={t("佣金待发", "Commission Pending")} color="text-amber-600" href="/agent-commission" />
        </div>
      </div>

      <div className="card">
        <h2 className="mb-3 text-[15px] font-semibold text-gray-900">{t("Top Sales 排行榜", "Top sales leaderboard")}</h2>
        {data.leaderboard.length === 0 ? (
          <div className="py-8 text-center text-sm text-gray-400">{t("还没有成交记录", "No deals yet")}</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-left text-gray-600">
                <th className="px-2 py-1.5 sm:px-2.5 font-semibold">{t("排名", "Rank")}</th>
                <th className="px-2 py-1.5 sm:px-2.5 font-semibold">Agent</th>
                <th className="px-2 py-1.5 sm:px-2.5 font-semibold">{t("总成交合同", "Total Contracts")}</th>
                <th className="px-2 py-1.5 sm:px-2.5 font-semibold">{t("本月新增", "This Month")}</th>
              </tr>
            </thead>
            <tbody>
              {data.leaderboard.map((a, i) => (
                <tr key={a.userCode} className={`border-b border-gray-100 ${a.isMe ? "bg-brand-light/30" : ""}`}>
                  <td className="px-2 py-1.5 sm:px-2.5 font-semibold">{MEDAL[i] ?? `#${i + 1}`}</td>
                  <td className="px-2 py-1.5 sm:px-2.5">
                    {a.name}
                    {a.isMe && <span className="ml-1.5 text-xs font-semibold text-brand">({t("我", "me")})</span>}
                  </td>
                  <td className="px-2 py-1.5 sm:px-2.5 font-semibold text-brand">{a.total}</td>
                  <td className="px-2 py-1.5 sm:px-2.5">{a.thisMonth}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Box({ n, l, color, href }: { n: number | string; l: string; color?: string; href: string }) {
  return (
    <Link
      href={href}
      className="rounded-xl bg-gray-50 p-3 text-center transition hover:bg-brand-light sm:min-w-[130px] sm:flex-1 sm:p-3.5"
    >
      <div className={`text-xl font-bold tabular-nums sm:text-2xl ${color ?? "text-brand"}`}>{n}</div>
      <div className="text-xs text-gray-500">{l}</div>
    </Link>
  );
}
