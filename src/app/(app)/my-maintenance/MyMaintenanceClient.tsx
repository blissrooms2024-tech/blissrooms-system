"use client";

import { useTenantContracts } from "@/lib/useTenantContracts";
import { useT } from "@/components/LanguageProvider";
import { PageNote, PageTitle, PillSwitch } from "@/components/PageUI";
import MaintenancePanel from "./MaintenancePanel";

export default function MyMaintenanceClient() {
  const { cards, error, selected, setSelected } = useTenantContracts();
  const t = useT();
  const title = <PageTitle title={t("报修", "Repairs")} subtitle={t("拍照报修，每一步进度都会 email 通知你", "Report with a photo — you get an email at every step")} />;

  if (error) return <div className="app-type space-y-3">{title}<PageNote tone="error">{error}</PageNote></div>;
  if (!cards) return <div className="app-type space-y-3">{title}<PageNote>{t("载入中...", "Loading...")}</PageNote></div>;
  if (cards.length === 0) return <div className="app-type space-y-3">{title}<PageNote>{t("你还没有租约", "You don't have a tenancy yet")}</PageNote></div>;

  return (
    <div className="app-type space-y-3">
      {title}
      {cards.length > 1 && (
        <PillSwitch
          label={t("选合同", "Pick a contract")}
          items={cards.map((c) => ({ key: c.contractCode, label: `${c.contractCode} · ${c.roomCode}` }))}
          value={selected}
          onChange={setSelected}
        />
      )}
      {selected && <MaintenancePanel contractCode={selected} />}
    </div>
  );
}
