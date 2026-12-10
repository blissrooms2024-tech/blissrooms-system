"use client";

import { useCallback, useEffect, useState } from "react";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { useT } from "@/components/LanguageProvider";
import { IconCheck, IconLock } from "@/components/icons";
import { invalidateRoomRefs } from "@/components/RoomRef";
import { invalidateUnitTree, roomLabel } from "@/components/UnitRoomSelect";
import { cleanBuildingCode } from "@/lib/roomRef";
import { buildingCodeError, type CodeCheck, type NoCodeReason } from "@/lib/codeCheck";

interface B {
  id: string;
  name: string;
  code: string | null;
  suggested: string;
  units: number;
  rooms: number;
  contracts: number;
}

const REASON: Record<NoCodeReason, [string, string]> = {
  NO_BUILDING: ["还没放进楼盘", "not in a building yet"],
  NO_BUILDING_CODE: ["楼盘还没有代号", "building has no code"],
  NO_UNIT_NO: ["没有单位号码", "no unit number"],
  NO_ROOM_NO: ["认不出房号", "room number unreadable"],
};

/** At most this many names per list; the rest are counted. */
const SHOW = 8;

/**
 * 代号检查 (docs/RULES.md §10) — every 楼盘 needs a code and every unit a 单位号码, so every room
 * has its Room code. Shows what is missing or clashing, lets Boss / Admin fill in the 楼盘代号
 * right here (codes Chloe gave are filled in, marked 建议), and sends unit problems to the
 * 楼盘 / 单位号码 sheet. A code that is already set shows 🔒: changing it asks first, saying how
 * many rooms and contracts carry it.
 */
export default function CodeCheckSheet({ onClose, onPlace, onChanged }: { onClose: () => void; onPlace: () => void; onChanged: () => void }) {
  const t = useT();
  const toast = useToast();
  const [data, setData] = useState<{ check: CodeCheck; buildings: B[] } | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [unlocked, setUnlocked] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState<B | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const d = await fetch("/api/properties/codes")
      .then((r) => r.json())
      .catch(() => null);
    if (!d?.success) {
      toast.danger(d?.message ?? t("读取失败，请稍后再试", "Couldn't load — please try again"));
      return;
    }
    setData({ check: d.check, buildings: d.buildings });
    setCodes(Object.fromEntries((d.buildings as B[]).map((b) => [b.id, b.code ?? b.suggested])));
    setUnlocked(new Set());
  }, [t, toast]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const list = data?.buildings ?? [];
  const valueOf = (b: B) => codes[b.id] ?? "";
  const edits = list.filter((b) => valueOf(b) && valueOf(b) !== (b.code ?? ""));
  const dupes = (() => {
    const seen = new Map<string, number>();
    for (const b of list) if (valueOf(b)) seen.set(valueOf(b), (seen.get(valueOf(b)) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([v]) => v));
  })();
  const problemOf = (b: B): string | null => {
    const v = valueOf(b);
    if (!v) return b.code ? t("不能空白", "Can't be blank") : null;
    if (dupes.has(v)) return t("代号重复", "Duplicate");
    return buildingCodeError(v) ? t("要 2–6 个字", "2–6 characters") : null;
  };
  const blocked = list.some((b) => (unlocked.has(b.id) || !b.code) && valueOf(b) && problemOf(b)) || list.some((b) => b.code && !valueOf(b));

  async function save() {
    if (!edits.length) return onClose();
    setSaving(true);
    try {
      const res = await fetch("/api/buildings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        // A locked code was only unlocked after the person said yes to what changes.
        body: JSON.stringify({ buildings: edits.map((b) => ({ id: b.id, code: valueOf(b) })), confirm: edits.some((b) => b.code) }),
      });
      const d = await res.json().catch(() => ({ success: false, message: t("系统出错", "System error") }));
      if (!d.success) return toast.danger(d.message);
      toast.success(d.message);
      invalidateRoomRefs();
      invalidateUnitTree();
      onChanged();
      await load();
    } finally {
      setSaving(false);
    }
  }

  const c = data?.check;
  const missingRooms = c ? c.counts.rooms - c.counts.roomsWithCode : 0;
  const unitIssues = c ? c.unitsNotPlaced.length + c.unitsWithoutUnitNo.length + c.untidyUnitNo.length + c.sameUnitNo.length : 0;

  return (
    <Sheet
      open
      onClose={() => !saving && onClose()}
      title={t("代号检查 (Room code)", "Code check (Room code)")}
      tall
      footer={
        <button type="button" onClick={save} disabled={saving || !data || (edits.length > 0 && blocked)} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
          <IconCheck size={18} />
          {saving
            ? t("保存中...", "Saving...")
            : edits.length
              ? t(`保存楼盘代号（${edits.length}）`, `Save building codes (${edits.length})`)
              : t("关掉", "Close")}
        </button>
      }
    >
      {!c ? (
        <p className="py-8 text-center text-sm text-gray-400">{t("检查中...", "Checking...")}</p>
      ) : (
        <div className="space-y-4">
          {c.ok ? (
            <div className="rounded-xl bg-emerald-50 px-3 py-2.5 text-emerald-900">
              <p className="text-sm font-semibold">✅ {t(`全部 ${c.counts.rooms} 间房都有 Room code`, `All ${c.counts.rooms} rooms have a Room code`)}</p>
              <p className="mt-0.5 text-xs">
                {t(`${c.counts.buildings} 个楼盘 · ${c.counts.units} 个单位，代号已经固定。`, `${c.counts.buildings} buildings · ${c.counts.units} units — codes are fixed.`)}
              </p>
            </div>
          ) : (
            <div className="rounded-xl bg-amber-50 px-3 py-2.5 text-amber-900">
              <p className="text-sm font-semibold">
                {missingRooms > 0
                  ? t(`还有 ${missingRooms} 间房没有 Room code`, `${missingRooms} room(s) still have no Room code`)
                  : t("还有几样要整理", "A few things still need tidying")}
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                {c.buildingsWithoutCode.length > 0 && <li>{t(`${c.buildingsWithoutCode.length} 个楼盘没有代号`, `${c.buildingsWithoutCode.length} building(s) without a code`)}</li>}
                {c.unitsNotPlaced.length > 0 && <li>{t(`${c.unitsNotPlaced.length} 个单位还没放进楼盘`, `${c.unitsNotPlaced.length} unit(s) not in a building`)}</li>}
                {c.unitsWithoutUnitNo.length > 0 && <li>{t(`${c.unitsWithoutUnitNo.length} 个单位没有单位号码`, `${c.unitsWithoutUnitNo.length} unit(s) without a unit number`)}</li>}
                {c.untidyUnitNo.length > 0 && <li>{t(`${c.untidyUnitNo.length} 个单位号码写法不统一`, `${c.untidyUnitNo.length} unit number(s) written differently`)}</li>}
                {c.sameUnitNo.length > 0 && <li>{t(`${c.sameUnitNo.length} 组单位号码重复`, `${c.sameUnitNo.length} unit number(s) used twice`)}</li>}
                {c.sameRoomCode.length > 0 && <li>{t(`${c.sameRoomCode.length} 个 Room code 重复`, `${c.sameRoomCode.length} Room code(s) used twice`)}</li>}
              </ul>
            </div>
          )}

          <p className="text-xs leading-relaxed text-gray-500">
            {t(
              "Room code = 楼盘代号-单位号码-房间号，例 PXC + 25-03 + 05 = PXC-2503-05。合同、报销、维修、佣金都用它。代号设了就固定，要改会先提醒影响几间房、几张合同。",
              "Room code = building code-unit number-room number, e.g. PXC + 25-03 + 05 = PXC-2503-05. Contracts, claims, repairs and commissions all use it. Codes are fixed once set — changing one tells you first how many rooms and contracts it touches."
            )}
          </p>

          <section>
            <h3 className="mb-1 text-[13px] font-semibold text-gray-800">{t("楼盘代号", "Building codes")}</h3>
            {list.length === 0 ? (
              <p className="py-3 text-sm text-gray-400">{t("还没有楼盘。先把单位放进楼盘。", "No buildings yet — place units into buildings first.")}</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {list.map((b) => {
                  const v = valueOf(b);
                  const locked = !!b.code && !unlocked.has(b.id);
                  const problem = locked ? null : problemOf(b);
                  const suggested = !b.code && !!v && v === b.suggested;
                  return (
                    <li key={b.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-gray-800">{b.name}</div>
                        <div className="text-[11.5px] text-gray-400">
                          {t(`${b.units} 个单位 · ${b.rooms} 间房 · ${b.contracts} 张合同`, `${b.units} units · ${b.rooms} rooms · ${b.contracts} contracts`)}
                          {suggested && <span className="ml-1.5 font-semibold text-amber-600">· {t("建议", "suggested")}</span>}
                          {!b.code && !v && <span className="ml-1.5 font-semibold text-red-600">· {t("要填", "needed")}</span>}
                          {problem && <span className="ml-1.5 font-semibold text-red-600">· {problem}</span>}
                        </div>
                      </div>
                      {locked ? (
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 font-mono text-sm font-semibold text-indigo-700">
                            <IconLock size={13} />
                            {b.code}
                          </span>
                          <button type="button" onClick={() => setAsking(b)} className="text-xs text-gray-500 underline">
                            {t("改", "Change")}
                          </button>
                        </div>
                      ) : (
                        <input
                          value={v}
                          onChange={(e) => setCodes((x) => ({ ...x, [b.id]: cleanBuildingCode(e.target.value) }))}
                          placeholder={t("例 PXC", "e.g. PXC")}
                          aria-label={t(`${b.name} 的代号`, `Code for ${b.name}`)}
                          className={`input w-24 shrink-0 text-center font-mono font-semibold uppercase ${problem || (!b.code && !v) ? "border-red-400" : ""}`}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {unitIssues > 0 && (
            <section className="rounded-xl border border-amber-200 p-3">
              <h3 className="text-[13px] font-semibold text-gray-800">{t("单位", "Units")}</h3>
              <IssueList
                title={t(`还没放进楼盘（${c.unitsNotPlaced.length}）`, `Not in a building (${c.unitsNotPlaced.length})`)}
                items={c.unitsNotPlaced.map((u) => `${u.propertyCode} · ${u.name}`)}
                more={(n) => t(`还有 ${n} 个`, `${n} more`)}
              />
              <IssueList
                title={t(`没有单位号码（${c.unitsWithoutUnitNo.length}）`, `No unit number (${c.unitsWithoutUnitNo.length})`)}
                items={c.unitsWithoutUnitNo.map((u) => `${u.building ?? u.name}${u.guess ? t(` · 系统认出 ${u.guess}`, ` · reads as ${u.guess}`) : ""}`)}
                more={(n) => t(`还有 ${n} 个`, `${n} more`)}
              />
              <IssueList
                title={t(`单位号码写法不统一（${c.untidyUnitNo.length}）`, `Unit numbers written differently (${c.untidyUnitNo.length})`)}
                items={c.untidyUnitNo.map((u) => `${u.unitNo} → ${u.tidy}`)}
                more={(n) => t(`还有 ${n} 个`, `${n} more`)}
              />
              <IssueList
                title={t(`同一个楼盘里单位号码重复（${c.sameUnitNo.length}）`, `Unit number used twice (${c.sameUnitNo.length})`)}
                items={c.sameUnitNo.map((g) => `${g.building} ${g.unitNo}：${g.units.join("、")}`)}
                more={(n) => t(`还有 ${n} 组`, `${n} more`)}
              />
              <button type="button" onClick={onPlace} className="btn-soft mt-2.5 w-full py-2 text-[13px]">
                {t("去设定楼盘 / 单位号码 →", "Set buildings & unit numbers →")}
              </button>
            </section>
          )}

          {c.sameRoomCode.length > 0 && (
            <section className="rounded-xl border border-red-200 p-3">
              <h3 className="text-[13px] font-semibold text-gray-800">{t("Room code 重复", "Room codes used twice")}</h3>
              <ul className="mt-1 space-y-0.5 text-xs text-gray-700">
                {c.sameRoomCode.map((g) => (
                  <li key={g.key}>
                    <b className="font-mono">{g.ref}</b>：{g.rooms.join("、")}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[11.5px] text-gray-500">
                {t("请到「房间」页改其中一间的房号（还没有合同的那间）。", "Change one room's number on the Rooms page (the one with no contract).")}
              </p>
            </section>
          )}

          {c.roomsWithoutCode.length > 0 && (
            <section>
              <h3 className="mb-1 text-[13px] font-semibold text-gray-800">{t(`没有 Room code 的房间（${missingRooms}）`, `Rooms without a Room code (${missingRooms})`)}</h3>
              <ul className="space-y-1.5">
                {c.roomsWithoutCode.map((u) => (
                  <li key={u.propertyCode} className="rounded-lg bg-gray-50 px-2.5 py-1.5 text-xs">
                    <div className="font-medium text-gray-800">
                      {u.building ? `${u.building} · ` : ""}
                      {u.name}
                    </div>
                    <div className="text-gray-500">
                      {t("房", "Rooms")} {u.rooms.map((r) => roomLabel(r, u.propertyCode)).join("、")} ·{" "}
                      <span className="text-amber-700">{t(...REASON[u.reason])}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {c.testUnits.length > 0 && (
            <p className="text-[11.5px] text-gray-400">
              {t(`测试单位不用代号，没有检查：${c.testUnits.join("、")}`, `Test units need no codes and aren't checked: ${c.testUnits.join(", ")}`)}
            </p>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!asking}
        title={t("改楼盘代号？", "Change the building code?")}
        message={
          asking
            ? t(
                `${asking.name} 的代号 ${asking.code} 已经固定。改了以后，这栋楼 ${asking.rooms} 间房的 Room code 都会跟着变，${asking.contracts} 张合同、报销、维修显示的代号也会变。确定要改吗？`,
                `${asking.name}'s code ${asking.code} is fixed. Changing it changes the Room code of its ${asking.rooms} rooms, and what ${asking.contracts} contracts, claims and repairs show. Change it?`
              )
            : ""
        }
        danger
        confirmLabel={t("要改", "Change it")}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking) setUnlocked((s) => new Set(s).add(asking.id));
          setAsking(null);
        }}
      />
    </Sheet>
  );
}

function IssueList({ title, items, more }: { title: string; items: string[]; more: (n: number) => string }) {
  if (!items.length) return null;
  return (
    <div className="mt-2">
      <p className="text-xs font-medium text-amber-800">{title}</p>
      <ul className="mt-0.5 space-y-0.5 text-xs text-gray-600">
        {items.slice(0, SHOW).map((x, i) => (
          <li key={i} className="truncate">
            · {x}
          </li>
        ))}
        {items.length > SHOW && <li className="text-gray-400">· {more(items.length - SHOW)}</li>}
      </ul>
    </div>
  );
}
