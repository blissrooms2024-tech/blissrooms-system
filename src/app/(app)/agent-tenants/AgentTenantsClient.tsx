"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { contractStatusLabel } from "@/lib/config";
import { fmtMoney } from "@/lib/format";
import { useLanguage } from "@/components/LanguageProvider";
import RoomRef from "@/components/RoomRef";
import { PageTitle } from "@/components/PageUI";

interface ContractRow {
  contractCode: string;
  roomCode: string;
  tenantName: string;
  status: string;
  tenantSigned: boolean;
  icDone: boolean;
  moveInDone: boolean;
  depositOutstanding: number;
}
interface Data {
  contracts: ContractRow[];
}

function Check({ ok }: { ok: boolean }) {
  return <span className={ok ? "text-green-600" : "text-red-500"}>{ok ? "✅" : "✗"}</span>;
}

function Step({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ok ? "bg-teal-50 text-teal-700" : "bg-rose-50 text-rose-600"}`}>
      {ok ? "✓" : "✗"} {label}
    </span>
  );
}

export default function AgentTenantsClient() {
  const { locale, t } = useLanguage();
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

  if (error) return <div className="card text-sm text-red-600">{error}</div>;
  if (!data) return <div className="card text-sm text-gray-500">{t("载入中...", "Loading...")}</div>;

  const pending = data.contracts.filter(
    (c) => c.status !== "ACTIVE" || !c.tenantSigned || !c.icDone || !c.moveInDone || c.depositOutstanding > 0
  );

  return (
    <div className="app-type space-y-3">
      <PageTitle title={t("Tenant 进度", "Tenant progress")} subtitle={t("还没完成的：签名、IC、Move-in、押金", "Not finished yet: signature, IC, move-in, deposit")} />
      <div className="card">
      {pending.length === 0 ? (
        <div className="py-8 text-center text-sm text-gray-400">🎉 {t("全部都完成了", "Everything is completed")}</div>
      ) : (
        <>
          <div className="mb-2 text-xs text-gray-500">{t(`共 ${pending.length} 份合同`, `${pending.length} contracts total`)}</div>
          <ul className="space-y-2 sm:hidden">
            {pending.map((c) => (
              <li key={c.contractCode}>
                <Link href={`/contracts/${c.contractCode}`} className="block rounded-lg border border-gray-100 px-3 py-2.5 active:bg-gray-50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm">
                      <b className="text-gray-900">{c.roomCode}</b> <RoomRef roomCode={c.roomCode} /> <span className="text-gray-700">{c.tenantName}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-gray-500">{contractStatusLabel(c.status, locale)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <Step ok={c.tenantSigned} label={t("签名", "Signed")} />
                    <Step ok={c.icDone} label="IC" />
                    <Step ok={c.moveInDone} label="Move-in" />
                    <Step
                      ok={c.depositOutstanding <= 0}
                      label={c.depositOutstanding > 0 ? `${t("押金欠", "Deposit owes")} ${fmtMoney(c.depositOutstanding)}` : t("押金", "Deposit")}
                    />
                  </div>
                  <div className="mt-1 text-[11px] text-gray-400">{c.contractCode}</div>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden max-h-[65vh] overflow-auto sm:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-left text-gray-600">
                <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("合同", "Contract")}</th>
                <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("租客", "Tenant")}</th>
                <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("状态", "Status")}</th>
                <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("Tenant 签名", "Tenant Signature")}</th>
                <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">IC</th>
                <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">Move-in</th>
                <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("押金", "Deposit")}</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((c) => (
                <tr key={c.contractCode} className="border-b border-gray-100">
                  <td className="px-2.5 py-1.5">
                    <Link href={`/contracts/${c.contractCode}`} className="font-semibold text-brand hover:underline">
                      {c.contractCode}
                    </Link>{" "}
                    · {c.roomCode} <RoomRef roomCode={c.roomCode} />
                  </td>
                  <td className="px-2.5 py-1.5">{c.tenantName}</td>
                  <td className="px-2.5 py-1.5">{contractStatusLabel(c.status, locale)}</td>
                  <td className="px-2.5 py-1.5">
                    <Check ok={c.tenantSigned} />
                  </td>
                  <td className="px-2.5 py-1.5">
                    <Check ok={c.icDone} />
                  </td>
                  <td className="px-2.5 py-1.5">
                    <Check ok={c.moveInDone} />
                  </td>
                  <td className="px-2.5 py-1.5">
                    {c.depositOutstanding > 0 ? (
                      <span className="font-semibold text-red-600">{t("欠", "Owes")} {fmtMoney(c.depositOutstanding)}</span>
                    ) : (
                      <span className="text-green-600">✅ {t("收齐", "Fully Collected")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </>
      )}
      </div>
    </div>
  );
}
