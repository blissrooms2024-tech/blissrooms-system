"use client";
import { useEffect, useMemo, useState } from "react";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { IconCheck } from "@/components/icons";
import { compareBuilding, compareUnitNo, guessPlacement, isPlaced, knownBuilding, KNOWN_BUILDINGS, normUnitNo } from "@/lib/buildingNames";
import { isTestUnit } from "@/lib/unitStatus";

interface Unit {
  propertyCode: string;
  name: string;
  address: string | null;
  building: string | null;
  unitNo: string | null;
  status: string | null;
}
interface Row {
  building: string;
  /** Typing a 楼盘 that isn't in the list. */
  newName: string;
  unitNo: string;
}
const NEW = "__new__";

/** What the row says now; what was saved is on the unit. */
const chosen = (r: Row) => (r.building === NEW ? r.newName.trim() : r.building);
/** A unit never put in a condo has its own name as its 楼盘: that counts as nothing chosen. */
const savedBuilding = (u: Unit) => (isPlaced(u) ? u.building! : "");

/**
 * 设定楼盘 / 单位号码: every unit on one screen. The 楼盘 is picked from a list — the condos the
 * team works in first (Pixel City Sentral, Nikka City Sentral, Majestic Maxim, Pangsapuri
 * Cemara) — and the unit number is typed. Both start filled in from what the unit's name, address
 * and old 楼盘 already show ("Residensi Piksel Permaisuri" → Pixel City Sentral, "27-01"), marked
 * 自动识别 so they get a look before saving. Only rows that changed are sent.
 */
export default function PlacementSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [units, setUnits] = useState<Unit[] | null>(null);
  const [others, setOthers] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [saving, setSaving] = useState(false);
  const [tests, setTests] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    fetch("/api/properties/placement")
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        if (!d.success) return toast.danger(d.message);
        // A test unit needs no 楼盘 or number: it isn't listed.
        const all: Unit[] = d.units;
        const list = all.filter((u) => !isTestUnit(u));
        setTests(all.filter(isTestUnit).map((u) => u.propertyCode));
        const guess = Object.fromEntries(list.map((u) => [u.propertyCode, guessPlacement(u)]));
        // Not-yet-placed units first (they need a choice), then condo by condo in floor-plan order.
        list.sort((a, b) => {
          const ga = guess[a.propertyCode].building ?? "";
          const gb = guess[b.propertyCode].building ?? "";
          if (!ga !== !gb) return ga ? 1 : -1;
          return compareBuilding(ga, gb) || compareUnitNo(guess[a.propertyCode].unitNo ?? "", guess[b.propertyCode].unitNo ?? "") || a.propertyCode.localeCompare(b.propertyCode);
        });
        // Other condos already in use stay pickable — but not a known condo under another name,
        // and not a unit's own name standing in for a condo it was never put in.
        const ownNames = new Set(list.filter((u) => !isPlaced(u)).map((u) => u.name));
        const extra = (d.buildings as string[]).filter((n) => !knownBuilding(n) && !ownNames.has(n));
        setOthers(extra.sort(compareBuilding));
        setRows(
          Object.fromEntries(
            list.map((u) => {
              const g = guess[u.propertyCode];
              return [u.propertyCode, { building: g.building ?? "", newName: "", unitNo: g.unitNo ?? "" }];
            })
          )
        );
        setUnits(list);
      })
      .catch(() => live && toast.danger(t("载入失败，请稍后再试", "Couldn't load — please try again")));
    return () => {
      live = false;
    };
  }, [t, toast]);

  const set = (code: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [code]: { ...r[code], ...patch } }));
  const options = useMemo(() => [...KNOWN_BUILDINGS.map((b) => b.name), ...others], [others]);

  const changed = (units ?? []).filter((u) => {
    const r = rows[u.propertyCode];
    return (chosen(r) && chosen(r) !== savedBuilding(u)) || normUnitNo(r.unitNo) !== (u.unitNo ?? "");
  });
  const autoFilled = (u: Unit) => {
    const r = rows[u.propertyCode];
    const g = guessPlacement(u);
    return { building: !!g.building && g.building !== savedBuilding(u) && r.building === g.building, unitNo: !!g.unitNo && g.unitNo !== (u.unitNo ?? "") && r.unitNo === g.unitNo };
  };
  const unsure = (units ?? []).filter((u) => !chosen(rows[u.propertyCode])).length;

  async function save() {
    if (!changed.length) return onClose();
    setSaving(true);
    try {
      const res = await fetch("/api/properties/placement", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          units: changed.map((u) => {
            const r = rows[u.propertyCode];
            return { propertyCode: u.propertyCode, building: chosen(r) === savedBuilding(u) ? "" : chosen(r), unitNo: normUnitNo(r.unitNo) };
          }),
        }),
      });
      const d = await res.json();
      if (!d.success) return toast.danger(d.message);
      toast.success(d.message);
      onSaved();
    } catch {
      toast.danger(t("出错，请稍后再试", "Something went wrong — please try again"));
    } finally {
      setSaving(false);
    }
  }

  const sample = (building: string) => (knownBuilding(building) === "Pangsapuri Cemara" ? "A-09-07" : "27-01");

  return (
    <Sheet
      open
      onClose={() => !saving && onClose()}
      title={t("设定楼盘 / 单位号码", "Buildings & unit numbers")}
      tall
      footer={
        units && (
          <button type="button" onClick={save} disabled={saving} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
            <IconCheck size={17} />
            {saving
              ? t("保存中…", "Saving…")
              : changed.length
                ? t(`保存（${changed.length} 个单位）`, `Save (${changed.length} unit${changed.length === 1 ? "" : "s"})`)
                : t("没有改动，关掉", "Nothing changed — close")}
          </button>
        )
      }
    >
      {!units ? (
        <p className="py-8 text-center text-sm text-gray-400">{t("载入中…", "Loading…")}</p>
      ) : (
        <>
          <p className="mb-3 text-[13px] leading-relaxed text-gray-600">
            {t(
              "每个单位先选楼盘，再填单位号码。系统已经按单位名字、地址自动填好，标「自动识别」的请看一下对不对。",
              "Pick each unit's building, then its unit number. They're filled in from the unit's name and address — check the ones marked Auto."
            )}
            {unsure > 0 && (
              <span className="mt-1 block font-medium text-amber-700">
                {t(`有 ${unsure} 个单位认不出楼盘，请自己选。`, `${unsure} unit(s) need a building picked by hand.`)}
              </span>
            )}
          </p>
          <ul className="space-y-2">
            {units.map((u) => {
              const r = rows[u.propertyCode];
              const auto = autoFilled(u);
              return (
                <li key={u.propertyCode} className={`rounded-xl border p-2.5 ${chosen(r) ? "border-gray-100" : "border-amber-200 bg-amber-50/40"}`}>
                  <p className="text-[13px] font-semibold text-gray-900">
                    {u.propertyCode} <span className="font-normal text-gray-500">· {u.name}</span>
                  </p>
                  {u.address && <p className="truncate text-[11.5px] text-gray-400">{u.address}</p>}
                  <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,7rem)] gap-2">
                    <label className="block min-w-0">
                      <span className="sr-only">{t(`${u.propertyCode} 的楼盘`, `${u.propertyCode} building`)}</span>
                      <select
                        className="input"
                        value={r.building}
                        onChange={(e) => set(u.propertyCode, { building: e.target.value })}
                      >
                        <option value="">{t("选楼盘", "Pick a building")}</option>
                        {options.map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                        <option value={NEW}>{t("＋ 其他楼盘…", "+ Another building…")}</option>
                      </select>
                    </label>
                    <label className="block min-w-0">
                      <span className="sr-only">{t(`${u.propertyCode} 的单位号码`, `${u.propertyCode} unit no.`)}</span>
                      <input
                        className="input"
                        autoCapitalize="characters"
                        placeholder={sample(chosen(r))}
                        maxLength={40}
                        value={r.unitNo}
                        onChange={(e) => set(u.propertyCode, { unitNo: e.target.value })}
                        onBlur={(e) => set(u.propertyCode, { unitNo: normUnitNo(e.target.value) })}
                      />
                    </label>
                  </div>
                  {r.building === NEW && (
                    <input
                      className="input mt-2"
                      maxLength={80}
                      autoFocus
                      placeholder={t("楼盘名字", "Building name")}
                      aria-label={t("新的楼盘名字", "New building name")}
                      value={r.newName}
                      onChange={(e) => set(u.propertyCode, { newName: e.target.value })}
                    />
                  )}
                  {(auto.building || auto.unitNo) && (
                    <p className="mt-1.5 flex flex-wrap gap-1 text-[11px]">
                      <span className="rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-700">
                        {t("自动识别", "Auto")}
                        {auto.building && savedBuilding(u) ? t(`：原本是 ${savedBuilding(u)}`, ` · was ${savedBuilding(u)}`) : ""}
                      </span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {tests.length > 0 && (
            <p className="mt-3 text-[12px] text-gray-400">
              {t(`测试单位不用设，没有列出来：${tests.join("、")}`, `Test units need nothing and aren't listed: ${tests.join(", ")}`)}
            </p>
          )}
        </>
      )}
    </Sheet>
  );
}
