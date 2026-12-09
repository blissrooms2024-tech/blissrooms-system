"use client";
import Link from "next/link";
import { useLanguage } from "@/components/LanguageProvider";
import { BuildingCode } from "@/components/RoomRef";
import { IconDots } from "@/components/icons";
import { ROOM_CELL, RULES, roomStatusLabel } from "@/lib/config";

/**
 * The 楼盘 page's room grid (docs/RULES.md 第 15 条): one cell per room, coloured like the room
 * status badges and each with a mark of its own (ROOM_CELL), so 空房 stands out at a glance.
 */

export type CellKind = "OCCUPIED" | "EXPIRING" | "VACANT" | "RESERVED" | "MAINTENANCE" | "STORE";
export type CellFilter = "ALL" | "VACANT" | "EXPIRING" | "RESERVED" | "MAINTENANCE" | "OCCUPIED";

export interface Cell {
  roomCode: string;
  /** What the cell shows: the room's own number (01, CP1). */
  label: string;
  kind: CellKind;
}

export interface CellCounts {
  /** Rooms that can be let (储藏室 and carparks left out), as the dashboard's occupancy. */
  rentable: number;
  let_: number;
  VACANT: number;
  EXPIRING: number;
  RESERVED: number;
  MAINTENANCE: number;
  carparks: number;
  carparksLet: number;
  carparksVacant: number;
}

export interface UnitView {
  propertyCode: string;
  /** 08-07, or the unit's name when it has no unit number. */
  unitNo: string;
  /** The unit code people read (PXC-0807). */
  unitCode: string;
  noteCount: number;
  test: boolean;
  setup: boolean;
  rooms: Cell[];
  carparks: Cell[];
  counts: CellCounts;
}

export function cellKind(status: string | null | undefined, expiring: boolean): CellKind {
  if (status === "OCCUPIED") return expiring ? "EXPIRING" : "OCCUPIED";
  if (status === "VACANT" || status === "RESERVED" || status === "MAINTENANCE" || status === "STORE") return status;
  return "MAINTENANCE";
}

const LET: CellKind[] = ["OCCUPIED", "EXPIRING"];
const RENTABLE: CellKind[] = ["OCCUPIED", "EXPIRING", "VACANT", "RESERVED", "MAINTENANCE"];

export function countCells(rooms: Cell[], carparks: Cell[]): CellCounts {
  const n = (cells: Cell[], kinds: CellKind[]) => cells.filter((c) => kinds.includes(c.kind)).length;
  return {
    rentable: n(rooms, RENTABLE),
    let_: n(rooms, LET),
    VACANT: n(rooms, ["VACANT"]),
    EXPIRING: n(rooms, ["EXPIRING"]),
    RESERVED: n(rooms, ["RESERVED"]),
    MAINTENANCE: n(rooms, ["MAINTENANCE"]),
    carparks: n(carparks, RENTABLE),
    carparksLet: n(carparks, LET),
    carparksVacant: n(carparks, ["VACANT"]),
  };
}

export function addCounts(list: CellCounts[]): CellCounts {
  const zero: CellCounts = { rentable: 0, let_: 0, VACANT: 0, EXPIRING: 0, RESERVED: 0, MAINTENANCE: 0, carparks: 0, carparksLet: 0, carparksVacant: 0 };
  return list.reduce((a, c) => {
    const out = { ...a };
    for (const k of Object.keys(zero) as (keyof CellCounts)[]) out[k] = a[k] + c[k];
    return out;
  }, zero);
}

export const cellMatches = (only: CellFilter, k: CellKind) => only === "ALL" || k === only || (only === "OCCUPIED" && k === "EXPIRING");

const cellStyle = (k: CellKind) => ROOM_CELL[k === "EXPIRING" ? "OCCUPIED" : k] ?? ROOM_CELL.MAINTENANCE;

function AmberDot({ small = false }: { small?: boolean }) {
  return <span className={`absolute rounded-full bg-amber-600 ring-2 ring-white ${small ? "-right-1 -top-1 h-[7px] w-[7px]" : "-right-[3px] -top-[3px] h-[9px] w-[9px]"}`} />;
}

/** A small sample of a cell, for the filter buttons (they double as the legend). */
export function CellSwatch({ kind }: { kind: CellKind }) {
  return (
    <span className={`relative box-border h-4 w-4 shrink-0 rounded ${cellStyle(kind)}`}>
      {kind === "EXPIRING" && <AmberDot small />}
    </span>
  );
}

function RoomCell({ cell, dim, carpark }: { cell: Cell; dim: boolean; carpark?: boolean }) {
  return (
    <span
      className={`relative box-border grid place-items-center font-bold ${
        carpark ? "h-6 min-w-[38px] rounded-full px-1.5 text-[11px]" : "h-[30px] min-w-[30px] rounded-[7px] px-1 text-[11.5px]"
      } ${cellStyle(cell.kind)} ${dim ? "opacity-20" : ""}`}
    >
      {cell.label}
      {cell.kind === "EXPIRING" && <AmberDot />}
    </span>
  );
}

const ON: Record<CellFilter, string> = {
  ALL: "bg-brand-light text-brand ring-2 ring-inset ring-brand",
  VACANT: "bg-red-50 text-red-700 ring-2 ring-inset ring-red-600",
  EXPIRING: "bg-amber-50 text-amber-800 ring-2 ring-inset ring-amber-600",
  RESERVED: "bg-yellow-50 text-yellow-800 ring-2 ring-inset ring-yellow-700",
  MAINTENANCE: "bg-gray-100 text-gray-700 ring-2 ring-inset ring-gray-500",
  OCCUPIED: "bg-cyan-50 text-cyan-700 ring-2 ring-inset ring-cyan-700",
};

/** 全部 · 空房 · 快到期 · 已订 · 维修中 · 已出租 — picking one lights only those cells. */
export function StatusChips({ counts, only, onPick }: { counts: CellCounts; only: CellFilter; onPick: (f: CellFilter) => void }) {
  const { t, locale } = useLanguage();
  const chips: { f: CellFilter; n: number; text: string }[] = [
    { f: "ALL", n: 1, text: t("全部", "All") },
    {
      f: "VACANT",
      n: counts.VACANT + counts.carparksVacant,
      text:
        `${roomStatusLabel("VACANT", locale)} ${counts.VACANT}` +
        (counts.carparksVacant ? t(` · 车位 ${counts.carparksVacant}`, ` · carparks ${counts.carparksVacant}`) : ""),
    },
    { f: "EXPIRING", n: counts.EXPIRING, text: t(`${RULES.EXPIRING_SOON_DAYS} 天内到期 ${counts.EXPIRING}`, `Ending in ${RULES.EXPIRING_SOON_DAYS} days ${counts.EXPIRING}`) },
    { f: "RESERVED", n: counts.RESERVED, text: `${roomStatusLabel("RESERVED", locale)} ${counts.RESERVED}` },
    { f: "MAINTENANCE", n: counts.MAINTENANCE, text: `${roomStatusLabel("MAINTENANCE", locale)} ${counts.MAINTENANCE}` },
    { f: "OCCUPIED", n: counts.let_, text: `${roomStatusLabel("OCCUPIED", locale)} ${counts.let_}` },
  ];
  return (
    <div role="group" aria-label={t("只看某一种房间", "Show one kind of room")} className="flex flex-wrap gap-2">
      {chips
        .filter((c) => c.f === "ALL" || c.n > 0 || c.f === only)
        .map((c) => (
          <button
            key={c.f}
            type="button"
            aria-pressed={only === c.f}
            onClick={() => onPick(c.f)}
            className={`flex h-9 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold ${only === c.f ? ON[c.f] : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}
          >
            {c.f !== "ALL" && <CellSwatch kind={c.f} />}
            {c.text}
          </button>
        ))}
    </div>
  );
}

/** 单位旁边的标签 and the shapes the filter buttons don't show (储藏室, 车位). */
/** `staff` = Boss / Admin: only they ever see 装修中 / 测试用 units (Agent can't — 第 9 条). */
export function GridLegend({ staff }: { staff: boolean }) {
  const { t, locale } = useLanguage();
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-gray-100 pt-3 text-[12px] text-gray-600">
      <span>{t("单位旁边：", "Next to a unit:")}</span>
      <span className="flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 font-semibold text-gray-700">
        <NoteIcon />
        {t("注意事项", "Notes")}
      </span>
      {staff && (
        <>
          <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">{t("装修中 · Agent 看不到", "Setting up · hidden from agents")}</span>
          <span className="rounded-full bg-gray-100 px-2 py-0.5 font-semibold text-gray-600">{t("测试用 · Agent 看不到", "Test · hidden from agents")}</span>
        </>
      )}
      <span className="ml-1 flex items-center gap-1.5">
        <CellSwatch kind="STORE" />
        {roomStatusLabel("STORE", locale)}
      </span>
      <span className="flex items-center gap-1.5">
        <span className={`box-border h-4 w-[26px] rounded-full ${ROOM_CELL.OCCUPIED}`} />
        {t("车位", "Carpark")}
      </span>
    </div>
  );
}

function NoteIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M5 4h14v12l-4 4H5z" />
      <path d="M9 9h6M9 13h4" />
    </svg>
  );
}

/** One unit: the whole row opens it; the ⋯ (Admin) has the rest. */
function UnitRow({ unit, only, onMenu }: { unit: UnitView; only: CellFilter; onMenu?: () => void }) {
  const { t, locale } = useLanguage();
  const c = unit.counts;
  const numbers = (k: CellKind) => unit.rooms.filter((r) => r.kind === k).map((r) => r.label);
  const said = [
    t(`${c.rentable} 间房，${c.let_} 间已出租`, `${c.rentable} rooms, ${c.let_} let`),
    ...(["VACANT", "EXPIRING", "RESERVED", "MAINTENANCE"] as CellKind[])
      .filter((k) => numbers(k).length)
      .map((k) => `${k === "EXPIRING" ? t("快到期", "ending soon") : roomStatusLabel(k, locale)} ${numbers(k).join(locale === "en" ? ", " : "、")}`),
    ...unit.carparks.filter((p) => p.kind === "VACANT").map((p) => t(`车位 ${p.label} 空`, `carpark ${p.label} vacant`)),
    ...(unit.noteCount ? [t(`${unit.noteCount} 条注意事项`, `${unit.noteCount} notes`)] : []),
    ...(unit.setup ? [t("装修中", "setting up")] : []),
    ...(unit.test ? [t("测试用", "test unit")] : []),
  ];
  return (
    <li className="flex min-w-0 items-start gap-1 border-t border-gray-100">
      <Link
        href={`/units/${unit.propertyCode}`}
        aria-label={`${t("打开", "Open")} ${unit.unitCode}：${said.join(locale === "en" ? "; " : "；")}`}
        title={unit.unitCode}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-[10px] px-1.5 py-2 hover:bg-gray-50"
      >
        <b className="w-[58px] shrink-0 truncate text-[14.5px] font-bold text-gray-900">{unit.unitNo}</b>
        {unit.rooms.length > 0 && (
          <span className="flex flex-wrap gap-1" aria-hidden="true">
            {unit.rooms.map((r) => (
              <RoomCell key={r.roomCode} cell={r} dim={!cellMatches(only, r.kind)} />
            ))}
          </span>
        )}
        {unit.carparks.length > 0 && (
          <span className="flex flex-wrap gap-1 border-l border-gray-200 pl-2" aria-hidden="true">
            {unit.carparks.map((r) => (
              <RoomCell key={r.roomCode} cell={r} carpark dim={!cellMatches(only, r.kind)} />
            ))}
          </span>
        )}
        <span className="ml-auto flex items-center gap-2 whitespace-nowrap text-[12.5px] font-semibold tabular-nums">
          {unit.setup && <span className="rounded-full bg-amber-50 px-1.5 text-amber-700">{t("装修中 · Agent 看不到", "Setting up · hidden from agents")}</span>}
          {unit.test && <span className="rounded-full bg-gray-100 px-1.5 text-gray-600">{t("测试用 · Agent 看不到", "Test · hidden from agents")}</span>}
          {unit.noteCount > 0 && (
            <span className="flex items-center gap-0.5 text-gray-700" title={t("注意事项", "Notes")}>
              <NoteIcon />
              {unit.noteCount}
            </span>
          )}
          {c.VACANT > 0 ? (
            <span className="text-red-700">{t(`${c.VACANT} 空`, `${c.VACANT} vacant`)}</span>
          ) : (
            <span className="font-medium text-gray-600">{c.rentable ? `${c.let_}/${c.rentable}` : "—"}</span>
          )}
        </span>
      </Link>
      {onMenu && (
        <button
          type="button"
          onClick={onMenu}
          aria-label={t(`${unit.unitCode} 更多操作`, `More for ${unit.unitCode}`)}
          className="mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-gray-600 hover:bg-gray-100"
        >
          <IconDots size={18} />
        </button>
      )}
    </li>
  );
}

/** One 楼盘: its name and code, how full it is, and its units. A big one takes the whole row. */
export function BuildingCard({
  name,
  units,
  only,
  wide,
  onMenu,
}: {
  name: string;
  units: UnitView[];
  only: CellFilter;
  wide: boolean;
  onMenu?: (u: UnitView) => void;
}) {
  const { t } = useLanguage();
  const c = addCounts(units.map((u) => u.counts));
  return (
    <section aria-label={name} className={`card min-w-0 px-3 pb-1.5 pt-3 sm:px-4 sm:pt-3.5 ${wide ? "col-span-full" : ""}`}>
      <div className="flex items-center gap-2 px-1.5 pb-2">
        <h3 className="min-w-0 truncate text-[16px] font-semibold text-gray-900">{name}</h3>
        <BuildingCode name={name} className="shrink-0" />
        <span className="ml-auto shrink-0 text-[13px] font-semibold tabular-nums text-gray-600">{`${c.let_}/${c.rentable}`}</span>
        {c.VACANT > 0 && <span className="shrink-0 rounded-full bg-red-600 px-2 text-[12px] font-bold text-white">{t(`${c.VACANT} 空`, `${c.VACANT} vacant`)}</span>}
      </div>
      <ul className={wide ? "grid gap-x-7 [grid-template-columns:repeat(auto-fill,minmax(min(460px,100%),1fr))]" : "flex flex-col"}>
        {units.map((u) => (
          <UnitRow key={u.propertyCode} unit={u} only={only} onMenu={onMenu ? () => onMenu(u) : undefined} />
        ))}
      </ul>
    </section>
  );
}
