"use client";

import { useTenantContracts } from "@/lib/useTenantContracts";
import { useT } from "@/components/LanguageProvider";
import { MoveFormPanel } from "../contracts/MoveFormModal";
import { CARD, PageTitle, PillSwitch } from "@/components/PageUI";

export default function MyMoveInClient() {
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

  const selectedCard = cards.find((c) => c.contractCode === selected);

  return (
    <div className="app-type space-y-3">
      <PageTitle title={"Move-in"} subtitle={t("入住时检查房间、拍照，跟着系统一步一步填", "Check and photograph the room when you move in, step by step")} />
      {selectedCard && selectedCard.status === "ACTIVE" && selectedCard.depositOutstanding > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          {t(
            "⚠️ 请先缴清押金（押金、水电押金、门卡押金），才能填写 Move-in 表单，请尽快联系 Admin 缴费。",
            "⚠️ Please settle the deposits (security, utilities and access card) first before filling in the Move-in form — contact Admin to pay as soon as possible."
          )}
        </div>
      )}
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
          <MoveFormPanel contractCode={selected} type="MoveIn" />
        </div>
      )}
    </div>
  );
}
