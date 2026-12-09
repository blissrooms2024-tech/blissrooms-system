"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import ConfirmDialog from "@/components/ConfirmDialog";
import Sheet from "@/components/Sheet";
import { useLanguage } from "@/components/LanguageProvider";
import { PageTitle } from "@/components/PageUI";
import { IconBuilding, IconChart, IconChevronRight, IconPen, IconPlus, IconSearch, IconTrash } from "@/components/icons";
import { EMPTY_PICK, invalidateUnitTree, useUnitTree, type UnitRoomValue } from "@/components/UnitRoomSelect";
import { groupOf } from "@/lib/receiptMatch";
import PropertyEditModal from "./PropertyEditModal";
import UnitQuickFind from "./UnitQuickFind";
import PlacementSheet from "./PlacementSheet";
import CodeCheckSheet from "./CodeCheckSheet";
import DepositPlansSheet from "./DepositPlansSheet";
import { compareBuilding, compareUnitNo, needsPlacement } from "@/lib/buildingNames";
import { isSetupUnit, isTestUnit } from "@/lib/unitStatus";
import { BuildingCode, UnitRef, useCodeText } from "@/components/RoomRef";
import type { CodeCheck } from "@/lib/codeCheck";
import { codeKey, roomNo } from "@/lib/roomRef";
import { depositPlanOf, depositPlanSummary } from "@/lib/contractDefaults";
import { BuildingCard, GridLegend, StatusChips, addCounts, cellKind, countCells, type Cell, type CellCounts, type CellFilter, type UnitView } from "./UnitGrid";

interface PropertyRow {
  propertyCode: string;
  name: string;
  address: string | null;
  region: string | null;
  landlord: string | null;
  managementFeeRate: number | null;
  ownerRentalAmount: number | null;
  ownerDeposit: number | null;
  status: string | null;
  notes: string | null;
  roomCount: number;
  occupiedCount: number;
  vacantCount: number;
  /** The condo / apartment it's in, and how many 注意事项 it shows (its own + the building's). */
  building: string | null;
  noteCount: number;
  carparkCount: number;
}

export default function UnitsClient({ role }: { role: string }) {
  const toast = useToast();
  const { t, locale } = useLanguage();
  const codeText = useCodeText();
  const [properties, setProperties] = useState<PropertyRow[] | null>(null);
  const [error, setError] = useState("");
  const [editingProperty, setEditingProperty] = useState<PropertyRow | null>(null);
  const [deletingProperty, setDeletingProperty] = useState<PropertyRow | null>(null);
  /** The unit whose ⋯ sheet is open (Admin: open, report, edit, delete). */
  const [menuFor, setMenuFor] = useState<PropertyRow | null>(null);
  // 楼盘 → 单位号码 → 房间 at the top; a 楼盘 picked there narrows the list.
  const tree = useUnitTree();
  const [pick, setPick] = useState<UnitRoomValue>(EMPTY_PICK);
  // 设定楼盘 / 单位号码 for every unit at once (Boss / Admin).
  const canPlace = role === "ADMIN" || role === "BOSS";
  const [placing, setPlacing] = useState(false);
  const [coding, setCoding] = useState(false);
  const [planning, setPlanning] = useState(false);
  // Units the 楼盘 / 单位号码 sheet would fill in or tidy (an official condo name, a missing number…).
  const unplaced = (tree ?? []).filter((u) => !isTestUnit(u) && needsPlacement(u)).length;
  const canEdit = role === "ADMIN";
  // 代号检查 (docs/RULES.md §10): how many rooms still have no Room code, for the line at the top.
  const [codeCheck, setCodeCheck] = useState<CodeCheck | null>(null);
  const loadCodeCheck = useCallback(async () => {
    if (!canPlace) return;
    const d = await fetch("/api/properties/codes")
      .then((r) => r.json())
      .catch(() => null);
    if (d?.success) setCodeCheck(d.check);
  }, [canPlace]);
  const [depositCandidates, setDepositCandidates] = useState<
    { propertyCode: string; name: string; notes: string | null; parsedAmount: number }[] | null
  >(null);
  const [applyingDeposit, setApplyingDeposit] = useState(false);
  // Left: which 楼盘 ("" = all); top: which kind of room is lit; the search box; 找房间 (the old quick find).
  const [bld, setBld] = useState("");
  const [only, setOnly] = useState<CellFilter>("ALL");
  const [q, setQ] = useState("");
  const [finding, setFinding] = useState(false);
  const [expiring, setExpiring] = useState<Set<string>>(() => new Set());
  const [plans, setPlans] = useState<Map<string, string | null>>(() => new Map());
  useEffect(() => {
    fetch("/api/properties/expiring")
      .then((r) => r.json())
      .then((d) => d?.success && setExpiring(new Set(d.roomCodes as string[])))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!canPlace) return;
    fetch("/api/buildings")
      .then((r) => r.json())
      .then((d) => d?.success && setPlans(new Map((d.buildings as { name: string; depositPlan: string | null }[]).map((b) => [b.name, b.depositPlan]))))
      .catch(() => {});
  }, [canPlace]);

  async function load() {
    setError("");
    try {
      const res = await fetch("/api/properties");
      const data = await res.json();
      if (!data.success) {
        setError(data.message);
        return;
      }
      setProperties(data.properties);
    } catch {
      setError(t("出错，请稍后再试", "Something went wrong — please try again later"));
    }
  }

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadCodeCheck();
  }, [loadCodeCheck]);

  async function confirmDeleteProperty() {
    if (!deletingProperty) return;
    const res = await fetch(`/api/properties/${deletingProperty.propertyCode}`, { method: "DELETE" });
    const data = await res.json();
    if (data.success) {
      toast.success(data.message);
      load();
    } else {
      toast.danger(data.message);
    }
    setDeletingProperty(null);
  }

  async function loadDepositCandidates() {
    try {
      const res = await fetch("/api/properties/deposit-from-notes");
      const data = await res.json();
      if (!data.success) {
        toast.danger(data.message);
        return;
      }
      if (data.candidates.length === 0) {
        toast.success(t("检查完了，没有需要填的押金", "Checked — nothing needs filling in"));
        return;
      }
      setDepositCandidates(data.candidates);
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    }
  }

  async function applyDepositCandidates() {
    setApplyingDeposit(true);
    try {
      const res = await fetch("/api/properties/deposit-from-notes", { method: "POST" });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setDepositCandidates(null);
        load();
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setApplyingDeposit(false);
    }
  }

  // 楼盘页的房间格子 (docs/RULES.md 第 15 条): one cell per room, from the unit tree; 快到期 from
  // /api/properties/expiring (第 7 条); each 楼盘's 押金规则 for its heading (Boss / Admin).
  const unitNoOf = new Map((tree ?? []).map((u) => [u.propertyCode, u.unitNo]));
  const roomsOf = new Map((tree ?? []).map((u) => [u.propertyCode, u.rooms ?? []]));
  const views = new Map<string, UnitView & { hay: string }>();
  for (const p of properties ?? []) {
    const rs = [...(roomsOf.get(p.propertyCode) ?? [])].sort((a, b) => a.roomCode.localeCompare(b.roomCode, undefined, { numeric: true }));
    const cellOf = (r: { roomCode: string; status?: string; isCarpark?: boolean }): Cell => ({
      roomCode: r.roomCode,
      label: roomNo(r.roomCode, p.propertyCode, r.isCarpark),
      kind: cellKind(r.status, expiring.has(r.roomCode)),
    });
    const rooms = rs.filter((r) => !r.isCarpark).map(cellOf);
    const carparks = rs.filter((r) => r.isCarpark).map(cellOf);
    const unitNo = unitNoOf.get(p.propertyCode) ?? p.name;
    views.set(p.propertyCode, {
      propertyCode: p.propertyCode,
      unitNo,
      unitCode: codeText.unitLabel(p.propertyCode),
      noteCount: p.noteCount,
      test: isTestUnit(p),
      setup: isSetupUnit(p),
      rooms,
      carparks,
      counts: countCells(rooms, carparks),
      hay: [unitNo, p.name, groupOf(p), codeText.unitSearch(p.propertyCode), ...rs.map((r) => `${r.roomCode} ${codeText.roomSearch(r.roomCode)}`)].join(" "),
    });
  }
  // 楼盘 by 楼盘, like the dropdowns; units by number inside.
  const groups = [...new Set((properties ?? []).map(groupOf))].sort(compareBuilding).map((name) => {
    const units = (properties ?? [])
      .filter((p) => groupOf(p) === name)
      .sort((a, b) => compareUnitNo(unitNoOf.get(a.propertyCode) ?? a.name, unitNoOf.get(b.propertyCode) ?? b.name))
      .map((p) => views.get(p.propertyCode)!);
    return { name, units, counts: addCounts(units.map((u) => u.counts)) };
  });
  const allCounts = addCounts(groups.map((g) => g.counts));
  const current = groups.some((g) => g.name === bld) ? bld : "";
  const scope = current ? groups.filter((g) => g.name === current) : groups;
  const scopeCounts = current ? scope[0].counts : allCounts;
  // Search: unit number, name, 楼盘 or any Room code — with or without the dashes.
  const qLow = q.trim().toLowerCase();
  const qKey = codeKey(q);
  const hit = (u: UnitView & { hay: string }) => u.hay.toLowerCase().includes(qLow) || (qKey.length >= 2 && codeKey(u.hay).includes(qKey));
  const shown = scope.map((g) => ({ ...g, units: qLow ? g.units.filter(hit) : g.units })).filter((g) => g.units.length > 0);
  const pct = (c: CellCounts) => (c.rentable ? Math.round((c.let_ / c.rentable) * 100) : 0);
  const letLine = (c: CellCounts) =>
    t(`${c.let_} / ${c.rentable} 间房已出租`, `${c.let_} of ${c.rentable} rooms let`) +
    (c.carparks ? t(` · 车位 ${c.carparksLet} / ${c.carparks}`, ` · carparks ${c.carparksLet} of ${c.carparks}`) : "");
  const planText = (name: string) => {
    const plan = depositPlanOf(plans.get(name));
    const text = depositPlanSummary(plan, locale);
    return plan.key === "STANDARD" ? `${t("标准", "Standard")}：${text}` : text;
  };
  const missingCodes = codeCheck ? codeCheck.counts.rooms - codeCheck.counts.roomsWithCode : 0;

  const searchBox = (
    <label className="flex h-10 items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 text-gray-500">
      <IconSearch size={16} />
      <span className="sr-only">{t("搜单位号码或 Room code", "Search a unit number or Room code")}</span>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("搜单位、Room code", "Unit or Room code")}
        className="min-w-0 flex-1 bg-transparent text-[14px] text-gray-900 outline-none placeholder:text-gray-400"
      />
    </label>
  );
  const findButton = (cls: string) => (
    <button type="button" onClick={() => setFinding(true)} className={cls}>
      {t("找房间 · 看租客电话", "Find a room · tenant contact")}
    </button>
  );
  const tool = (label: string, onClick: () => void, note?: string, warn?: boolean) => (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13.5px] text-gray-800 hover:bg-gray-50">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {note && <span className={`shrink-0 text-[12px] font-semibold ${warn ? "text-amber-700" : "text-cyan-700"}`}>{note}</span>}
    </button>
  );
  const toolsCard = canPlace && (
    <nav aria-label={t("楼盘工具", "Building tools")} className="card space-y-0.5 p-3 sm:p-3">
      <p className="px-2.5 pb-1 text-[12.5px] font-semibold text-gray-600">{t("楼盘工具", "Building tools")}</p>
      {tool(
        t("代号检查", "Code check"),
        () => setCoding(true),
        !codeCheck ? undefined : codeCheck.ok ? t("都有 Room code", "All coded") : missingCodes > 0 ? t(`${missingCodes} 间没有`, `${missingCodes} missing`) : t("要整理", "Needs tidying"),
        !!codeCheck && !codeCheck.ok
      )}
      {tree && tree.length > 0 && tool(t("改楼盘 / 单位号码", "Buildings & unit numbers"), () => setPlacing(true), unplaced ? t(`${unplaced} 个要设`, `${unplaced} to set`) : undefined, unplaced > 0)}
      {tool(t("押金规则", "Deposit rules"), () => setPlanning(true))}
      {canEdit && tool(t("从备注填 Owner 押金", "Fill Owner deposit from notes"), loadDepositCandidates)}
    </nav>
  );

  return (
    <div className="app-type mx-auto max-w-6xl space-y-3">
      <PageTitle
        title={t("楼盘", "Properties")}
        count={properties?.length}
        subtitle={
          properties && allCounts.rentable > 0
            ? t(`${allCounts.let_} / ${allCounts.rentable} 间房已出租 · 一格一间房，实心红格是空房`, `${allCounts.let_} of ${allCounts.rentable} rooms let · one square per room, solid red = vacant`)
            : undefined
        }
        action={
          canEdit && (
            <Link href="/units/new" className="flex h-9 items-center gap-1 rounded-xl bg-brand px-3 text-[13px] font-semibold text-white hover:bg-brand-dark">
              <IconPlus size={16} />
              {t("新单位", "New unit")}
            </Link>
          )
        }
      />

      {coding && (
        <CodeCheckSheet
          onClose={() => setCoding(false)}
          onChanged={loadCodeCheck}
          onPlace={() => {
            setCoding(false);
            setPlacing(true);
          }}
        />
      )}
      {planning && <DepositPlansSheet onClose={() => setPlanning(false)} />}
      {placing && tree && (
        <PlacementSheet
          onClose={() => setPlacing(false)}
          onSaved={() => {
            setPlacing(false);
            invalidateUnitTree();
            load();
            loadCodeCheck();
          }}
        />
      )}
      <Sheet open={finding} onClose={() => setFinding(false)} title={t("找房间 · 看租客电话", "Find a room · tenant contact")}>
        {tree && tree.length > 0 ? (
          <UnitQuickFind units={tree} value={pick} onChange={setPick} />
        ) : (
          <p className="py-6 text-center text-sm text-gray-500">{t("载入中…", "Loading…")}</p>
        )}
      </Sheet>

      {/* Phone: the 楼盘 list becomes a dropdown at the top. */}
      <div className="space-y-2 md:hidden">
        <div className="flex gap-2">
          <select aria-label={t("楼盘", "Building")} value={current} onChange={(e) => setBld(e.target.value)} className="input min-w-0 flex-1 bg-white">
            <option value="">{t(`全部楼盘 · ${allCounts.let_}/${allCounts.rentable} 已出租`, `All buildings · ${allCounts.let_}/${allCounts.rentable} let`)}</option>
            {groups.map((g) => (
              <option key={g.name} value={g.name}>
                {g.name}
                {g.counts.VACANT ? t(` · ${g.counts.VACANT} 空`, ` · ${g.counts.VACANT} vacant`) : ""}
              </option>
            ))}
          </select>
        </div>
        {searchBox}
        {findButton("text-[13px] font-semibold text-brand")}
      </div>

      <div className="md:flex md:items-start md:gap-5">
        <aside className="hidden w-[260px] shrink-0 space-y-3 md:block">
          <nav aria-label={t("选楼盘", "Pick a building")} className="card space-y-0.5 p-3 sm:p-3">
            {searchBox}
            {findButton("mb-1 w-full rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-semibold text-brand hover:bg-brand-light/60")}
            {[{ name: "", units: properties?.length ?? 0, counts: allCounts }, ...groups.map((g) => ({ name: g.name, units: g.units.length, counts: g.counts }))].map((g, i) => (
              <Fragment key={g.name || "__all"}>
                {i === 1 && <div className="mx-2 my-1 h-px bg-gray-100" />}
                <button
                  type="button"
                  aria-pressed={current === g.name}
                  onClick={() => setBld(g.name)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left ${current === g.name ? "bg-brand-light ring-1 ring-inset ring-violet-300" : "hover:bg-gray-50"}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5 text-[14px] font-semibold text-gray-900">
                      <span className="truncate">{g.name || t("全部楼盘", "All buildings")}</span>
                      {g.name && <BuildingCode name={g.name} className="shrink-0" />}
                    </span>
                    <span className="mt-0.5 block text-[12px] tabular-nums text-gray-600">
                      {g.name
                        ? t(`${g.units} 个单位 · ${g.counts.let_}/${g.counts.rentable} 已出租`, `${g.units} unit${g.units === 1 ? "" : "s"} · ${g.counts.let_}/${g.counts.rentable} let`)
                        : t(`${groups.length} 个楼盘 · ${g.counts.let_}/${g.counts.rentable} 已出租`, `${groups.length} buildings · ${g.counts.let_}/${g.counts.rentable} let`)}
                    </span>
                  </span>
                  {g.counts.VACANT > 0 && (
                    <span className="shrink-0 rounded-full bg-red-600 px-2 text-[12px] font-bold text-white">{t(`${g.counts.VACANT} 空`, `${g.counts.VACANT} vacant`)}</span>
                  )}
                </button>
              </Fragment>
            ))}
          </nav>
          {toolsCard}
        </aside>

        <div className="min-w-0 flex-1 space-y-3">
          {/* Codes or 楼盘 to sort out: said at the top, on the phone too. */}
          {canPlace && codeCheck && !codeCheck.ok && (
            <button type="button" onClick={() => setCoding(true)} className="block w-full rounded-xl bg-amber-50 px-3 py-2 text-left text-[13px] font-medium text-amber-900 hover:bg-amber-100">
              {missingCodes > 0
                ? t(`代号检查：还有 ${missingCodes} 间房没有 Room code。点这里一次设好 →`, `Code check: ${missingCodes} room(s) have no Room code. Tap to fix →`)
                : t("代号检查：还有几个单位的代号要整理 →", "Code check: a few units' codes need tidying →")}
            </button>
          )}
          {canPlace && unplaced > 0 && (
            <button type="button" onClick={() => setPlacing(true)} className="block w-full rounded-xl bg-amber-50 px-3 py-2 text-left text-[13px] text-amber-900 hover:bg-amber-100">
              {t(
                `${unplaced} 个单位的楼盘或单位号码还没设好。点这里，系统会先帮你自动填好 →`,
                `${unplaced} unit(s) still need a building or unit number. Tap here — they're filled in for you to check →`
              )}
            </button>
          )}

          {error && <div className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
          {!properties && !error && (
            <ul className="space-y-2" aria-label={t("载入中", "Loading")}>
              {[0, 1, 2].map((i) => (
                <li key={i} className="h-16 animate-pulse rounded-2xl bg-white/80 motion-reduce:animate-none" />
              ))}
            </ul>
          )}
          {properties && properties.length === 0 && <p className="rounded-[20px] bg-white px-4 py-8 text-center text-sm text-gray-400">{t("还没有楼盘", "No properties yet")}</p>}

          {properties && properties.length > 0 && (
            <section className="card space-y-3" aria-label={current || t("全部楼盘", "All buildings")}>
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                <div className="min-w-0">
                  <h2 className="flex flex-wrap items-baseline gap-x-2 text-[20px] font-bold text-gray-900">
                    {current || t("全部楼盘", "All buildings")}
                    {current && <BuildingCode name={current} className="text-[15px]" />}
                    <span className="text-[13.5px] font-medium text-gray-500">
                      {current
                        ? t(`${scope[0].units.length} 个单位`, `${scope[0].units.length} unit${scope[0].units.length === 1 ? "" : "s"}`)
                        : t(`${groups.length} 个楼盘 · ${properties.length} 个单位`, `${groups.length} buildings · ${properties.length} units`)}
                    </span>
                  </h2>
                  {current && plans.has(current) && <p className="mt-1 text-[13px] text-gray-600">{t("押金规则：", "Deposit rules: ")}{planText(current)}</p>}
                </div>
                <p className="flex items-baseline gap-2.5">
                  <span className="text-[32px] font-bold leading-none tracking-tight text-gray-900 tabular-nums">{pct(scopeCounts)}%</span>
                  <span className="text-[13.5px] text-gray-600">{letLine(scopeCounts)}</span>
                </p>
              </div>
              <StatusChips counts={scopeCounts} only={only} onPick={setOnly} />
              <GridLegend staff={canPlace} />
            </section>
          )}

          {qLow && properties && shown.length === 0 && (
            <p className="rounded-[20px] bg-white px-4 py-8 text-center text-sm text-gray-500">{t(`找不到「${q.trim()}」`, `Nothing matches “${q.trim()}”`)}</p>
          )}
          <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr))]">
            {shown.map((g) => (
              <BuildingCard
                key={g.name}
                name={g.name}
                units={g.units}
                only={only}
                wide={g.units.length >= 4 || !!current}
                onMenu={canEdit ? (u) => setMenuFor(properties?.find((p) => p.propertyCode === u.propertyCode) ?? null) : undefined}
              />
            ))}
          </div>

          {/* Phone: the tools go at the bottom. */}
          {toolsCard && <div className="md:hidden">{toolsCard}</div>}
        </div>
      </div>

      <Sheet
        open={!!menuFor}
        onClose={() => setMenuFor(null)}
        title={
          menuFor ? (
            <>
              {menuFor.name} · <UnitRef propertyCode={menuFor.propertyCode} className="align-middle" fallback />
            </>
          ) : (
            ""
          )
        }
      >
        {menuFor && (
          <ul className="-mx-2">
            {[
              { key: "open", icon: IconBuilding, l: t("打开楼盘", "Open"), href: `/units/${menuFor.propertyCode}` },
              { key: "report", icon: IconChart, l: t("月报", "Monthly report"), href: `/units/${menuFor.propertyCode}?tab=report` },
              { key: "edit", icon: IconPen, l: t("编辑基本资料", "Edit basics"), run: () => setEditingProperty(menuFor) },
              { key: "delete", icon: IconTrash, l: t("删除楼盘", "Delete property"), run: () => setDeletingProperty(menuFor), danger: true },
            ].map((i) => {
              const body = (
                <>
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${i.danger ? "bg-rose-50 text-rose-600" : "bg-gray-100 text-gray-600"}`}>
                    <i.icon size={18} />
                  </span>
                  <span className={`min-w-0 flex-1 truncate text-sm ${i.danger ? "text-rose-600" : "text-gray-800"}`}>{i.l}</span>
                  <IconChevronRight size={16} className="shrink-0 text-gray-300" />
                </>
              );
              const cls = "flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-gray-50";
              return (
                <li key={i.key}>
                  {i.href ? (
                    <Link href={i.href} onClick={() => setMenuFor(null)} className={cls}>
                      {body}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuFor(null);
                        i.run?.();
                      }}
                      className={cls}
                    >
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Sheet>

      {editingProperty && (
        <PropertyEditModal property={editingProperty} onClose={() => setEditingProperty(null)} onSaved={load} />
      )}

      <ConfirmDialog
        open={!!deletingProperty}
        danger
        title={t("⚠️ 删除楼盘", "⚠️ Delete Property")}
        message={t(
          `确定要删除楼盘 ${deletingProperty?.name} 吗？此操作不能撤销。`,
          `Are you sure you want to delete property ${deletingProperty?.name}? This action cannot be undone.`
        )}
        confirmLabel={t("确定删除", "Confirm Delete")}
        onConfirm={confirmDeleteProperty}
        onCancel={() => setDeletingProperty(null)}
      />

      <ConfirmDialog
        open={!!depositCandidates}
        message={
          <div className="space-y-2">
            <p>
              {t(
                `以下 ${depositCandidates?.length ?? 0} 个楼盘会填入这些押金金额 (从备注自动算出):`,
                `These ${depositCandidates?.length ?? 0} properties will have this Owner Deposit filled in (parsed from their notes):`
              )}
            </p>
            <div className="max-h-[40vh] space-y-1 overflow-y-auto rounded-lg bg-gray-50 p-2 text-xs">
              {depositCandidates?.map((c) => (
                <div key={c.propertyCode} className="flex items-center justify-between gap-2 border-b border-gray-200 py-1 last:border-0">
                  <span className="truncate">
                    <UnitRef propertyCode={c.propertyCode} fallback /> · {c.name}
                  </span>
                  <span className="shrink-0 font-semibold text-brand">RM{c.parsedAmount.toFixed(2)}</span>
                </div>
              ))}
            </div>
          </div>
        }
        confirmLabel={applyingDeposit ? t("处理中...", "Processing...") : t("确定套用", "Confirm Apply")}
        onConfirm={applyDepositCandidates}
        onCancel={() => setDepositCandidates(null)}
      />
    </div>
  );
}
