"use client";

import { useTenantContracts } from "@/lib/useTenantContracts";
import { useT } from "@/components/LanguageProvider";
import { MoveFormPanel } from "../contracts/MoveFormModal";
import { CARD, PageTitle, PillSwitch } from "@/components/PageUI";

export default function MyMoveOutClient() {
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
      <PageTitle title={"Move-out"} subtitle={t("到期前 14 天开放，交钥匙前填好", "Opens 14 days before your lease ends — fill it in before handing back the keys")} />
      {cards.length > 1 && (
        <PillSwitch
          label={t("选合同", "Pick a contract")}
          items={cards.map((c) => ({ key: c.contractCode, label: `${c.contractCode} · ${c.roomCode}` }))}
          value={selected}
          onChange={setSelected}
        />
      )}
      {selected && (
        <div className={CARD}>
          <MoveFormPanel contractCode={selected} type="MoveOut" />
        </div>
      )}
    </div>
  );
}
