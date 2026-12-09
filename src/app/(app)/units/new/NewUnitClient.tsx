"use client";

import { useEffect, useState, FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { useT } from "@/components/LanguageProvider";
import { cleanBuildingCode, unitRef } from "@/lib/roomRef";
import { normUnitNo } from "@/lib/buildingNames";
import { buildingCodeError } from "@/lib/codeCheck";

/** "＋ 新楼盘" in the 楼盘 list. */
const NEW = "__new__";

const emptyForm = {
  propertyCode: "",
  name: "",
  address: "",
  region: "",
  landlord: "",
  managementFeeRate: "",
  ownerRentalAmount: "",
  ownerDeposit: "",
  roomCount: "",
  carparkCount: "",
};

type DealType = "OWN" | "MANAGED" | "MASTER_LEASE";

export default function NewUnitClient() {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [form, setForm] = useState(emptyForm);
  const [dealType, setDealType] = useState<DealType>("OWN");
  const [submitting, setSubmitting] = useState(false);
  // Every unit is in a 楼盘 that has a code, with its 单位号码 — so its rooms get Room codes
  // straight away (docs/RULES.md §10).
  const [buildings, setBuildings] = useState<{ id: string; name: string; code: string | null }[] | null>(null);
  const [buildingId, setBuildingId] = useState("");
  const [newBuilding, setNewBuilding] = useState({ name: "", code: "" });
  const [unitNo, setUnitNo] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/properties/codes")
      .then((r) => r.json())
      .then((d) => live && setBuildings(d.success ? d.buildings : []))
      .catch(() => live && setBuildings([]));
    return () => {
      live = false;
    };
  }, []);

  const picked = buildings?.find((b) => b.id === buildingId);
  const bCode = buildingId === NEW ? cleanBuildingCode(newBuilding.code) : (picked?.code ?? "");
  const bName = buildingId === NEW ? newBuilding.name.trim() : (picked?.name ?? "");
  const tidyNo = unitNo.trim() ? normUnitNo(unitNo) : "";
  const unitCode = bCode && tidyNo ? unitRef({ buildingCode: bCode, unitNo: tidyNo }) : null;
  const systemCode = (form.propertyCode.trim() || unitCode || "").toUpperCase();

  async function addProperty(e: FormEvent) {
    e.preventDefault();
    if (!buildingId) {
      toast.warning(t("请选楼盘", "Pick a building"));
      return;
    }
    if (buildingId === NEW) {
      if (!bName) return toast.warning(t("请填新楼盘的名字", "Enter the new building's name"));
      const bad = buildingCodeError(bCode);
      if (bad) return toast.warning(t(bad, "The building code needs 2–6 letters or digits"));
    } else if (!picked?.code) {
      return toast.warning(t("这个楼盘还没有代号，请先到「楼盘 → 代号检查」设好", "This building has no code yet — set it in Code check first"));
    }
    if (!tidyNo) {
      toast.warning(t("单位号码一定要填（例 25-03、A-09-07）", "Unit number is required (e.g. 25-03, A-09-07)"));
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/properties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          buildingId: buildingId === NEW ? "" : buildingId,
          newBuildingName: buildingId === NEW ? bName : "",
          newBuildingCode: buildingId === NEW ? bCode : "",
          unitNo: tidyNo,
          managementFeeRate:
            dealType === "MANAGED" && form.managementFeeRate ? Number(form.managementFeeRate) / 100 : undefined,
          ownerRentalAmount:
            dealType === "MASTER_LEASE" && form.ownerRentalAmount ? Number(form.ownerRentalAmount) : undefined,
          ownerDeposit: dealType === "MASTER_LEASE" && form.ownerDeposit ? Number(form.ownerDeposit) : undefined,
          roomCount: form.roomCount || 0,
          carparkCount: form.carparkCount || 0,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        router.push("/units");
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="rounded-xl bg-white p-5 shadow-sm">
        <div className="mb-3.5 flex items-center justify-between">
          <h3 className="text-base font-semibold text-brand">{t("➕ 加新单位", "➕ Add a unit")}</h3>
          <Link href="/units" className="text-sm text-gray-500 hover:underline">
            {t("← 返回", "← Back")}
          </Link>
        </div>

        <form onSubmit={addProperty} className="space-y-5">
          <section>
            <h4 className="mb-2.5 text-sm font-semibold text-gray-500">{t("楼盘和单位号码", "Building & unit number")}</h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("楼盘", "Building")}>
                <select className="input" value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                  <option value="">{buildings ? t("— 选楼盘 —", "— Choose —") : t("读取中...", "Loading...")}</option>
                  {(buildings ?? []).map((b) => (
                    <option key={b.id} value={b.id} disabled={!b.code}>
                      {b.code ? `${b.name} (${b.code})` : t(`${b.name}（还没代号）`, `${b.name} (no code yet)`)}
                    </option>
                  ))}
                  <option value={NEW}>{t("＋ 新楼盘…", "+ New building…")}</option>
                </select>
              </Field>
              <Field label={t("单位号码", "Unit number")}>
                <input
                  className="input font-mono uppercase"
                  value={unitNo}
                  autoCapitalize="characters"
                  placeholder={t("例 25-03、A-09-07", "e.g. 25-03, A-09-07")}
                  onChange={(e) => setUnitNo(e.target.value)}
                  onBlur={(e) => setUnitNo(e.target.value.trim() ? normUnitNo(e.target.value) : "")}
                />
              </Field>
              {buildingId === NEW && (
                <>
                  <Field label={t("新楼盘名字", "New building name")}>
                    <input
                      className="input"
                      maxLength={80}
                      value={newBuilding.name}
                      placeholder={t("例 Pixel City Sentral", "e.g. Pixel City Sentral")}
                      onChange={(e) => setNewBuilding({ ...newBuilding, name: e.target.value })}
                    />
                  </Field>
                  <Field label={t("楼盘代号（2–6 个英文字母/数字）", "Building code (2–6 letters/digits)")}>
                    <input
                      className="input font-mono uppercase"
                      value={newBuilding.code}
                      placeholder={t("例 PXC", "e.g. PXC")}
                      onChange={(e) => setNewBuilding({ ...newBuilding, code: cleanBuildingCode(e.target.value) })}
                    />
                  </Field>
                </>
              )}
            </div>
            <p className={`mt-2 rounded-lg px-3 py-2 text-xs ${unitCode ? "bg-indigo-50 text-indigo-900" : "bg-gray-50 text-gray-500"}`}>
              {unitCode
                ? t(
                    `单位代号 ${unitCode}，房间的 Room code 会是 ${unitCode}-01、${unitCode}-02…（设了就固定）`,
                    `Unit code ${unitCode}; its rooms' Room codes will be ${unitCode}-01, ${unitCode}-02… (fixed once set)`
                  )
                : t("选楼盘、填单位号码，系统就会给这个单位和每间房代号。", "Pick the building and type the unit number — the unit and each room get their codes.")}
            </p>
          </section>

          <section>
            <h4 className="mb-2.5 text-sm font-semibold text-gray-500">{t("其他资料", "Other details")}</h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("单位名字（可以不填）", "Unit name (optional)")}>
                <input
                  className="input"
                  value={form.name}
                  placeholder={tidyNo && bName ? `${tidyNo}, ${bName}` : ""}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
              <Field label={t("系统单位编号（可以不填）", "System unit ID (optional)")}>
                <input
                  className="input uppercase"
                  value={form.propertyCode}
                  placeholder={unitCode ?? ""}
                  onChange={(e) => setForm({ ...form, propertyCode: e.target.value })}
                />
              </Field>
              <Field label={t("地址", "Address")}>
                <input
                  className="input"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </Field>
              <Field label={t("地区", "Region")}>
                <input className="input" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} />
              </Field>
            </div>
          </section>

          <section>
            <h4 className="mb-2.5 text-sm font-semibold text-gray-500">{t("单位性质", "Unit type")}</h4>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  { v: "OWN", l: t("自己名下", "Self-owned") },
                  { v: "MANAGED", l: t("帮人管理 (收管理费%)", "Managed for Owner (% Management Fee)") },
                  { v: "MASTER_LEASE", l: t("跟 Owner 租 (付固定租金)", "Master Lease from Owner (Fixed Rent)") },
                ] as { v: DealType; l: string }[]
              ).map((opt) => (
                <label
                  key={opt.v}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm ${
                    dealType === opt.v ? "border-brand bg-brand-light/40 font-semibold text-brand" : "border-gray-200 text-gray-600"
                  }`}
                >
                  <input
                    type="radio"
                    name="dealType"
                    checked={dealType === opt.v}
                    onChange={() => setDealType(opt.v)}
                  />
                  {opt.l}
                </label>
              ))}
            </div>
            {dealType !== "OWN" && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={dealType === "MASTER_LEASE" ? t("Owner (业主)", "Owner") : "Landlord"}>
                  <input
                    className="input"
                    value={form.landlord}
                    onChange={(e) => setForm({ ...form, landlord: e.target.value })}
                  />
                </Field>
                {dealType === "MANAGED" ? (
                  <Field label={t("管理费 % (例10)", "Management Fee % (e.g. 10)")}>
                    <input
                      type="number"
                      step="0.1"
                      className="input"
                      value={form.managementFeeRate}
                      onChange={(e) => setForm({ ...form, managementFeeRate: e.target.value })}
                    />
                  </Field>
                ) : (
                  <>
                    <Field label={t("每月付 Owner 租金 RM", "Monthly Rent to Owner RM")}>
                      <input
                        type="number"
                        step="1"
                        className="input"
                        value={form.ownerRentalAmount}
                        onChange={(e) => setForm({ ...form, ownerRentalAmount: e.target.value })}
                      />
                    </Field>
                    <Field label={t("付 Owner 押金 RM (可退还)", "Deposit to Owner RM (Refundable)")}>
                      <input
                        type="number"
                        step="1"
                        className="input"
                        value={form.ownerDeposit}
                        onChange={(e) => setForm({ ...form, ownerDeposit: e.target.value })}
                      />
                    </Field>
                  </>
                )}
              </div>
            )}
          </section>

          <section>
            <h4 className="mb-2.5 text-sm font-semibold text-gray-500">
              {t("自动加房间/车位 (选填)", "Auto-add Rooms/Parking (Optional)")}
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("房间数量", "Room Count")}>
                <input
                  type="number"
                  min="0"
                  className="input"
                  placeholder={t("例: 4", "e.g. 4")}
                  value={form.roomCount}
                  onChange={(e) => setForm({ ...form, roomCount: e.target.value })}
                />
              </Field>
              <Field label={t("车位数量", "Parking Count")}>
                <input
                  type="number"
                  min="0"
                  className="input"
                  placeholder={t("例: 2", "e.g. 2")}
                  value={form.carparkCount}
                  onChange={(e) => setForm({ ...form, carparkCount: e.target.value })}
                />
              </Field>
            </div>
            <p className="mt-2 text-xs text-gray-400">
              {t(
                `会自动生成 ${systemCode || "编号"}-01, ${systemCode || "编号"}-02... 房间，跟 CP01, CP02... 车位，之后再个别编辑房租/类型。留空 = 不自动加，之后自己去「房间」页面加。`,
                `Will automatically generate rooms ${systemCode || "ID"}-01, ${systemCode || "ID"}-02... and parking CP01, CP02..., which you can then edit individually for rent/type. Leave blank = don't auto-add, add them later yourself on the "Rooms" page.`
              )}
            </p>
          </section>

          <button type="submit" disabled={submitting} className="btn-primary w-full">
            {submitting ? t("建立中...", "Creating...") : t("建立单位", "Create unit")}
          </button>
        </form>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm text-gray-600">{label}</label>
      {children}
    </div>
  );
}
