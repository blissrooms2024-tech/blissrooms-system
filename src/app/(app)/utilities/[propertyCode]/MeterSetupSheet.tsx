"use client";

import { useState } from "react";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { IconPen, IconPlus, IconTrash } from "@/components/icons";
import { KIND_LABELS, type UtilityKind } from "@/lib/utilitySplit";
import { BILLED_KINDS } from "@/lib/features";
import type { UnitBilling } from "@/lib/utilityBilling";
import RoomRef, { UnitRef, useCodeText } from "@/components/RoomRef";

type Meter = UnitBilling["meters"][number];

const segBtn = (on: boolean) =>
  `flex-1 rounded-[10px] px-2 py-2 text-sm font-medium ${on ? "bg-white text-brand shadow-sm" : "text-gray-500"}`;
const thisMonthMY = () =>
  new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);
const dayOfMonthMY = () =>
  Number(new Date(Date.now() + 8 * 3600_000).toISOString().slice(8, 10));
const shiftMonth = (period: string, n: number) => {
  const d = new Date(`${period}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const monthZh = (period: string) => `${Number(period.slice(5, 7))}月`;

/** 电表设定 — which meters this unit has, where each one is, and how it's read. */
export default function MeterSetupSheet({
  open,
  onClose,
  data,
  initialKind,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  data: UnitBilling;
  initialKind?: UtilityKind;
  onChanged: () => void;
}) {
  const codeText = useCodeText();
  const { t } = useLanguage();
  const toast = useToast();
  // First month to bill: last month, this month or next month. Starts on the month being
  // viewed when that's one of them (adding a meter while billing that month).
  const thisMonth = thisMonthMY();
  const startChoices = [
    shiftMonth(thisMonth, -1),
    thisMonth,
    shiftMonth(thisMonth, 1),
  ];
  // An aircon meter is usually added when a room moves from top-up to monthly billing at a month
  // end: late in the month that means next month, early in the month this one.
  const acStart = dayOfMonthMY() >= 20 ? startChoices[2] : thisMonth;
  const defaultStart = (kind: UtilityKind) =>
    kind === "AC"
      ? acStart
      : startChoices.includes(data.period)
        ? data.period
        : thisMonth;
  const allMeters = [...data.meters, ...data.upcoming];
  const roomsWithAc = new Set(
    allMeters.filter((m) => m.kind === "AC" && m.roomId).map((m) => m.roomId),
  );
  // Aircon meters belong to a room (an aircon room without one first); electricity and
  // washer + dryer are usually one per unit.
  const firstRoomFor = (kind: UtilityKind, used = roomsWithAc) =>
    kind === "AC"
      ? ((
          data.rooms.find((r) => r.hasAircon && !used.has(r.id)) ??
          data.rooms.find((r) => !used.has(r.id))
        )?.id ?? "")
      : "";
  const blank = (kind: UtilityKind = "ELECTRIC") => ({
    kind,
    roomId: firstRoomFor(kind),
    inputMode: kind === "ELECTRIC" ? "USAGE" : "READING",
    startReading: "",
    startPeriod: defaultStart(kind),
    credit: "",
    meterNo: "",
    label: "",
  });
  const [form, setForm] = useState(() => blank(initialKind));
  // Who lives in the chosen room now — a leftover top-up balance is theirs.
  const roomTenant = form.roomId
    ? (data.tenancies.find(
        (x) =>
          x.roomId === form.roomId && ["ACTIVE", "EXPIRING"].includes(x.status),
      )?.tenantName ?? null)
    : null;
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<Meter | null>(null);
  // Editing one meter in place: meter no., name, where it is, how it's read; the starting
  // reading only while it hasn't been billed (after that each month starts from last month's).
  const [editing, setEditing] = useState<{
    id: string;
    roomId: string;
    meterNo: string;
    label: string;
    inputMode: "READING" | "USAGE";
    startReading: string;
    billed: boolean;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  function startEdit(m: Meter) {
    setEditing({
      id: m.id,
      roomId: m.roomId ?? "",
      meterNo: m.meterNo ?? "",
      label: m.label ?? "",
      inputMode: m.inputMode,
      startReading: m.startReading === null ? "" : String(m.startReading),
      billed: m.previousPeriod !== null,
    });
  }

  async function saveEdit() {
    if (!editing) return;
    setSavingEdit(true);
    try {
      const body: Record<string, unknown> = {
        roomId: editing.roomId || null,
        meterNo: editing.meterNo.trim() || null,
        label: editing.label.trim() || null,
        inputMode: editing.inputMode,
      };
      if (!editing.billed && editing.inputMode === "READING")
        body.startReading =
          editing.startReading === "" ? null : Number(editing.startReading);
      const d = await fetch(`/api/utilities/meters/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then((r) => r.json());
      if (!d.success) return toast.danger(d.message);
      toast.success(d.message);
      setEditing(null);
      onChanged();
    } finally {
      setSavingEdit(false);
    }
  }

  function pickKind(kind: UtilityKind) {
    setForm(blank(kind));
  }

  async function add() {
    setSaving(true);
    try {
      const body = {
        kind: form.kind,
        roomId: form.roomId || null,
        inputMode: form.inputMode,
        startReading:
          form.inputMode === "READING" && form.startReading !== ""
            ? Number(form.startReading)
            : null,
        startPeriod: form.startPeriod,
        credit:
          form.kind === "AC" && form.roomId && form.credit !== ""
            ? Number(form.credit)
            : undefined,
        meterNo: form.meterNo || null,
        label: form.label || null,
      };
      const d = await fetch(`/api/utilities/${data.unit.propertyCode}/meters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then((r) => r.json());
      if (!d.success) return toast.danger(d.message);
      toast.success(d.message);
      // Ready for the next one: an aircon meter moves on to the next room without one, same month.
      const kind = form.kind as UtilityKind;
      setForm({
        ...blank(kind),
        roomId: firstRoomFor(kind, new Set([...roomsWithAc, form.roomId])),
        startPeriod: form.startPeriod,
      });
      onChanged();
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!removing) return;
    const d = await fetch(`/api/utilities/meters/${removing.id}`, {
      method: "DELETE",
    }).then((r) => r.json());
    setRemoving(null);
    if (!d.success) return toast.danger(d.message);
    toast.success(d.message);
    onChanged();
  }

  const where = (m: Meter) => m.roomCode ?? t("整个单位共用", "Whole unit");

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={
          <>
            {data.unit.propertyCode}{" "}
            <UnitRef
              propertyCode={data.unit.propertyCode}
              className="align-middle"
            />{" "}
            {t("的电表", "meters")}
          </>
        }
        tall
      >
        {allMeters.length > 0 ? (
          <ul className="mb-4 divide-y divide-gray-100 rounded-2xl border border-gray-100">
            {allMeters.map((m) => (
              <li key={m.id} className="px-3 py-2.5">
                <div className="flex items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-gray-900">
                      {t(KIND_LABELS[m.kind].zh, KIND_LABELS[m.kind].en)} ·{" "}
                      {where(m)} <RoomRef roomCode={m.roomCode} />
                    </span>
                    <span className="block text-xs text-gray-500">
                      {t(
                        `${monthZh(m.startPeriod)}起`,
                        `From ${m.startPeriod}`,
                      )}{" "}
                      ·{" "}
                      {m.inputMode === "READING"
                        ? t("抄读数", "Reading")
                        : t("直接填度数", "kWh entered directly")}
                      {m.previous !== null && m.inputMode === "READING"
                        ? t(
                            ` · 上次读数 ${m.previous}`,
                            ` · last ${m.previous}`,
                          )
                        : ""}
                      {m.meterNo
                        ? t(` · 电表号码 ${m.meterNo}`, ` · No. ${m.meterNo}`)
                        : ""}
                      {m.label ? ` · ${m.label}` : ""}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      editing?.id === m.id ? setEditing(null) : startEdit(m)
                    }
                    aria-label={t("编辑电表", "Edit meter")}
                    className={`grid h-9 w-9 place-items-center rounded-xl hover:bg-gray-100 hover:text-brand ${editing?.id === m.id ? "bg-gray-100 text-brand" : "text-gray-400"}`}
                  >
                    <IconPen size={17} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoving(m)}
                    aria-label={t("删除电表", "Remove meter")}
                    className="grid h-9 w-9 place-items-center rounded-xl text-gray-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <IconTrash size={18} />
                  </button>
                </div>
                {editing?.id === m.id && (
                  <div className="mt-2.5 space-y-3 rounded-xl bg-gray-50 p-3">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="mb-1 block text-sm text-gray-600">
                          {t("电表号码", "Meter no.")}
                        </span>
                        <input
                          value={editing.meterNo}
                          onChange={(e) =>
                            setEditing({ ...editing, meterNo: e.target.value })
                          }
                          className="input"
                          maxLength={60}
                          autoFocus
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-sm text-gray-600">
                          {t("备注名称", "Name")}
                        </span>
                        <input
                          value={editing.label}
                          onChange={(e) =>
                            setEditing({ ...editing, label: e.target.value })
                          }
                          className="input"
                          maxLength={60}
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="mb-1 block text-sm text-gray-600">
                        {t("电表在哪里", "Where")}
                      </span>
                      <select
                        value={editing.roomId}
                        onChange={(e) =>
                          setEditing({ ...editing, roomId: e.target.value })
                        }
                        className="input"
                      >
                        <option value="">
                          {t("整个单位共用（大家平分）", "Whole unit (shared)")}
                        </option>
                        {data.rooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.roomCode}
                            {codeText.room(r.roomCode)
                              ? ` ${codeText.room(r.roomCode)}`
                              : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div>
                      <span className="mb-1 block text-sm text-gray-600">
                        {t("每个月怎么填", "Each month you enter")}
                      </span>
                      <div className="flex rounded-xl bg-gray-200/70 p-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({ ...editing, inputMode: "READING" })
                          }
                          className={segBtn(editing.inputMode === "READING")}
                        >
                          {t("电表读数", "The reading")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({ ...editing, inputMode: "USAGE" })
                          }
                          className={segBtn(editing.inputMode === "USAGE")}
                        >
                          {t("用了多少度", "kWh used")}
                        </button>
                      </div>
                    </div>
                    {!editing.billed && editing.inputMode === "READING" && (
                      <label className="block">
                        <span className="mb-1 block text-sm text-gray-600">
                          {t(
                            `起始读数（${monthZh(m.startPeriod)}1号）`,
                            `Starting reading (on 1 ${m.startPeriod})`,
                          )}
                        </span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={editing.startReading}
                          onChange={(e) =>
                            setEditing({
                              ...editing,
                              startReading: e.target.value,
                            })
                          }
                          className="input"
                          placeholder="0"
                        />
                      </label>
                    )}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        className="btn-soft flex-1 py-2"
                      >
                        {t("取消", "Cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={saveEdit}
                        disabled={savingEdit}
                        className="btn-primary flex-1 py-2"
                      >
                        {savingEdit
                          ? t("保存中…", "Saving…")
                          : t("保存", "Save")}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 rounded-2xl bg-gray-50 px-4 py-3 text-sm text-gray-600">
            {t(
              "这个单位还没有电表。按单位的情况加：不包电费的加一个电费电表，洗衣机烘干机加一个，冷气有独立电表的每间房加一个。",
              "No meters yet. Add one electricity meter if rent excludes electricity, one for the washer & dryer, and one per room for aircon on its own meter.",
            )}
          </p>
        )}

        <h3 className="mb-2 text-sm font-semibold text-gray-900">
          {t("加一个电表", "Add a meter")}
        </h3>
        <div className="space-y-3">
          <div className="flex rounded-xl bg-gray-100 p-0.5">
            {BILLED_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => pickKind(k)}
                className={segBtn(form.kind === k)}
              >
                {t(KIND_LABELS[k].zh, KIND_LABELS[k].en)}
              </button>
            ))}
          </div>
          <label className="block">
            <span className="mb-1 block text-sm text-gray-600">
              {t("电表在哪里", "Where")}
            </span>
            <select
              value={form.roomId}
              onChange={(e) => setForm({ ...form, roomId: e.target.value })}
              className="input"
            >
              <option value="">
                {t("整个单位共用（大家平分）", "Whole unit (shared)")}
              </option>
              {data.rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.roomCode}
                  {codeText.room(r.roomCode)
                    ? ` ${codeText.room(r.roomCode)}`
                    : ""}
                  {roomsWithAc.has(r.id) && form.kind === "AC"
                    ? t("（已有冷气电表）", " (has an aircon meter)")
                    : ""}
                </option>
              ))}
            </select>
          </label>
          <div>
            <span className="mb-1 block text-sm text-gray-600">
              {t("每个月怎么填", "Each month you enter")}
            </span>
            <div className="flex rounded-xl bg-gray-100 p-0.5">
              <button
                type="button"
                onClick={() => setForm({ ...form, inputMode: "READING" })}
                className={segBtn(form.inputMode === "READING")}
              >
                {t("电表读数", "The reading")}
              </button>
              <button
                type="button"
                onClick={() => setForm({ ...form, inputMode: "USAGE" })}
                className={segBtn(form.inputMode === "USAGE")}
              >
                {t("用了多少度", "kWh used")}
              </button>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              {form.inputMode === "READING"
                ? t(
                    "填电表上的数字，系统自动减掉上个月的读数。",
                    "Type the number on the meter; last month's reading is subtracted for you.",
                  )
                : t(
                    "直接填这个月用了多少度（例如看 TNB 账单）。",
                    "Type the kWh used this month (e.g. from the TNB bill).",
                  )}
            </p>
          </div>
          <div>
            <span className="mb-1 block text-sm text-gray-600">
              {t("从几月开始收", "First month billed")}
            </span>
            <div className="flex rounded-xl bg-gray-100 p-0.5">
              {startChoices.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setForm({ ...form, startPeriod: p })}
                  className={segBtn(form.startPeriod === p)}
                >
                  {t(monthZh(p), p)}
                </button>
              ))}
            </div>
            {form.kind === "AC" && (
              <p className="mt-1 text-xs text-gray-500">
                {t(
                  "冷气从预付充值改成月结：选下个月，起始读数填这个月底抄的读数。",
                  "Aircon moving from top-up to monthly billing: pick next month and enter this month-end's reading.",
                )}
              </p>
            )}
          </div>
          {form.inputMode === "READING" && (
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">
                {t(
                  `起始读数（${monthZh(form.startPeriod)}1号 / ${monthZh(shiftMonth(form.startPeriod, -1))}底）`,
                  `Starting reading (on 1 ${form.startPeriod})`,
                )}
              </span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                value={form.startReading}
                onChange={(e) =>
                  setForm({ ...form, startReading: e.target.value })
                }
                className="input"
                placeholder="0"
              />
              <span className="mt-1 block text-xs text-gray-500">
                {t(
                  `${monthZh(form.startPeriod)}的账单从这个读数开始算。`,
                  `The ${form.startPeriod} bill counts from this reading.`,
                )}
              </span>
            </label>
          )}
          {form.kind === "AC" && roomTenant && (
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">
                {t(
                  `Smart Meter 还剩多少钱（${roomTenant}，可不填）`,
                  `Left on the smart meter (${roomTenant}, optional)`,
                )}
              </span>
              <span className="flex items-center gap-2 text-sm text-gray-500">
                RM
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={form.credit}
                  onChange={(e) => setForm({ ...form, credit: e.target.value })}
                  className="input"
                  placeholder="0.00"
                />
              </span>
              <span className="mt-1 block text-xs text-gray-500">
                {t(
                  "以前充值还没用完的钱，会从这位租客的冷气账单扣，扣完为止。",
                  "Unused top-up; it comes off this tenant's aircon bills until it runs out.",
                )}
              </span>
            </label>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">
                {t("电表号码（可不填）", "Meter no. (optional)")}
              </span>
              <input
                value={form.meterNo}
                onChange={(e) => setForm({ ...form, meterNo: e.target.value })}
                className="input"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">
                {t("备注名称（可不填）", "Name (optional)")}
              </span>
              <input
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
                className="input"
              />
            </label>
          </div>
          <button
            type="button"
            onClick={add}
            disabled={
              saving ||
              (form.inputMode === "READING" && form.startReading === "")
            }
            className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5"
          >
            <IconPlus size={18} />
            {saving ? t("保存中…", "Saving…") : t("加这个电表", "Add meter")}
          </button>
        </div>
      </Sheet>
      <ConfirmDialog
        open={!!removing}
        danger
        title={t("删除电表", "Remove meter")}
        message={
          removing
            ? t(
                `删除 ${KIND_LABELS[removing.kind].zh}电表（${where(removing)}）？开过账单的电表只会停用，以前的记录还在。`,
                `Remove the ${KIND_LABELS[removing.kind].en} meter (${where(removing)})? A meter that has been billed is only switched off; past records stay.`,
              )
            : ""
        }
        confirmLabel={t("删除", "Remove")}
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}
