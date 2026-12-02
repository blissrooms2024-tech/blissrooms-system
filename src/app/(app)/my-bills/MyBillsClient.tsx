"use client";

import { useTenantContracts } from "@/lib/useTenantContracts";
import { useT } from "@/components/LanguageProvider";
import { PageNote, PageTitle, PillSwitch } from "@/components/PageUI";
import BillsPanel from "./BillsPanel";

export default function MyBillsClient() {
  const { cards, error, selected, setSelected } = useTenantContracts();
  const t = useT();
  const title = <PageTitle title={t("账单", "Bills")} subtitle={t("转账后上传收据，我们确认了就有电子收据", "Pay by transfer and upload the receipt — you get an e-receipt once we confirm it")} />;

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
      {selected && <BillsPanel contractCode={selected} />}
    </div>
  );
}
