"use client";

import { useTenantContracts } from "@/lib/useTenantContracts";
import { useT } from "@/components/LanguageProvider";
import AcTopupPanel from "./AcTopupPanel";
import { PageTitle, PillSwitch } from "@/components/PageUI";

export default function MyAirconClient() {
  const { cards, error, selected, setSelected } = useTenantContracts();
  const t = useT();

  if (error) return <div className="card text-sm text-red-600">{error}</div>;
  if (!cards) return <div className="card text-sm text-gray-500">{t("载入中...", "Loading...")}</div>;
  if (cards.length === 0) {
    return (
      <div className="card text-center text-gray-400">
        {t("你还没有租约", "You don't have a tenancy yet")}
      </div>
    );
  }

  return (
    <div className="app-type space-y-3">
      <PageTitle title={t("冷气", "Air-cond")} />
      {cards.length > 1 && (
        <PillSwitch
          label={t("选合同", "Pick a contract")}
          items={cards.map((c) => ({ key: c.contractCode, label: `${c.contractCode} · ${c.roomCode}` }))}
          value={selected}
          onChange={setSelected}
        />
      )}
      {selected && <AcTopupPanel contractCode={selected} />}
    </div>
  );
}
