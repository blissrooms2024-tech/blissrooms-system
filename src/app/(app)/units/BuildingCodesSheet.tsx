"use client";

import { useEffect, useState } from "react";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { useT } from "@/components/LanguageProvider";
import { IconCheck } from "@/components/icons";
import { invalidateRoomRefs } from "@/components/RoomRef";
import { cleanBuildingCode } from "@/lib/roomRef";
import { compareBuilding } from "@/lib/buildingNames";

interface B {
  id: string;
  name: string;
  code: string | null;
  units: number;
}

/** Codes the team already uses, offered (marked 建议) when a building has none yet. */
const SUGGEST: [RegExp, string][] = [
  [/pixel|piksel/i, "PXC"],
  [/golden\s*triangle\s*1|\bgt\s*1\b/i, "GT1"],
  [/^\s*1\s*world/i, "1W"],
  [/lumayan/i, "TLA"],
  [/lestari/i, "PL"],
  [/midah/i, "MR"],
  [/cemara/i, "PC"],
  [/platinum\s*splendo/i, "PS"],
  [/nikka/i, "NCS"],
  [/majestic|maxim/i, "MM"],
];
const suggest = (name: string) => SUGGEST.find(([re]) => re.test(name))?.[1] ?? "";

/**
 * 楼盘代号 — each condo / apartment's short code for Room codes: code + unit number + room
 * number, e.g. PXC + 25-03 + 05 = PXC250305. Boss / Admin.
 */
export default function BuildingCodesSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [list, setList] = useState<B[] | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/buildings")
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        if (!d.success) return toast.danger(d.message);
        const rows = (d.buildings as B[]).sort((a, b) => compareBuilding(a.name, b.name));
        setList(rows);
        setCodes(Object.fromEntries(rows.map((b) => [b.id, b.code ?? suggest(b.name)])));
      })
      .catch(() => live && toast.danger(t("读取失败", "Couldn't load")));
    return () => {
      live = false;
    };
  }, [t, toast]);

  async function save() {
    if (!list) return;
    setSaving(true);
    try {
      const res = await fetch("/api/buildings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buildings: list.map((b) => ({ id: b.id, code: codes[b.id] ?? "" })) }),
      });
      const d = await res.json().catch(() => ({ success: false, message: t("系统出错", "System error") }));
      if (!d.success) return toast.danger(d.message);
      toast.success(d.message);
      invalidateRoomRefs();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const dupes = (() => {
    const seen = new Map<string, number>();
    for (const v of Object.values(codes)) if (v) seen.set(v, (seen.get(v) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([v]) => v));
  })();

  return (
    <Sheet
      open
      onClose={() => !saving && onClose()}
      title={t("楼盘代号 (Room code)", "Building codes (Room code)")}
      tall
      footer={
        <button type="button" onClick={save} disabled={saving || !list || dupes.size > 0} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
          <IconCheck size={18} />
          {saving ? t("保存中...", "Saving...") : t("保存", "Save")}
        </button>
      }
    >
      <p className="mb-3 rounded-lg bg-indigo-50 px-3 py-2 text-xs leading-relaxed text-indigo-900">
        {t(
          "Room code = 楼盘代号 + 单位号码 + 房间号码，例：PXC + 25-03 + 05 = PXC250305。每栋楼填一个代号（英文字母/数字，最多 6 个），系统会自动给每间房生成 Room code。",
          "Room code = building code + unit number + room number, e.g. PXC + 25-03 + 05 = PXC250305. Give each building a code (letters/digits, max 6) and every room gets its Room code automatically."
        )}
      </p>
      {!list ? (
        <p className="py-6 text-center text-sm text-gray-400">{t("读取中...", "Loading...")}</p>
      ) : list.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-400">
          {t("还没有楼盘。先在「改楼盘 / 单位号码」把单位放进楼盘。", "No buildings yet — place units into buildings first.")}
        </p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {list.map((b) => {
            const v = codes[b.id] ?? "";
            const suggested = !b.code && v && v === suggest(b.name);
            return (
              <li key={b.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-gray-800">{b.name}</div>
                  <div className="text-[11.5px] text-gray-400">
                    {t(`${b.units} 个单位`, `${b.units} unit${b.units === 1 ? "" : "s"}`)}
                    {suggested && <span className="ml-1.5 font-semibold text-amber-600">· {t("建议", "suggested")}</span>}
                    {v && dupes.has(v) && <span className="ml-1.5 font-semibold text-red-600">· {t("代号重复", "duplicate")}</span>}
                  </div>
                </div>
                <input
                  value={v}
                  onChange={(e) => setCodes((c) => ({ ...c, [b.id]: cleanBuildingCode(e.target.value) }))}
                  placeholder={t("例 PXC", "e.g. PXC")}
                  aria-label={t(`${b.name} 的代号`, `Code for ${b.name}`)}
                  className={`input w-24 shrink-0 text-center font-mono font-semibold uppercase ${v && dupes.has(v) ? "border-red-400" : ""}`}
                />
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
