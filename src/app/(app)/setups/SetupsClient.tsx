"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import Lightbox from "@/components/Lightbox";
import FilePicker from "@/components/FilePicker";
import Pill from "@/components/Pill";
import {
  CARD,
  CardTitle,
  PageNote,
  PageTitle,
  PillSwitch,
} from "@/components/PageUI";
import RoomRef, { UnitRef, useCodeText } from "@/components/RoomRef";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { todayMY } from "@/lib/tenure";
import {
  currentStep,
  isSetupLate,
  LAST_STEP,
  MAX_STEP_PHOTOS,
  SETUP_STEPS,
  type SetupStep,
} from "@/lib/unitSetup";
import { PURCHASE_STATUS_LABELS, type PurchaseStatus } from "@/lib/purchases";
import { FileThumb, uploadClaimFile } from "../claims/claimFiles";
import type { SetupView } from "@/lib/setupServer";
import type { PurchaseView } from "@/lib/purchaseServer";

type Unit = { propertyCode: string; name: string };
type Person = { id: string; name: string };
type Room = {
  roomCode: string;
  roomType: string | null;
  isCarpark: boolean;
  hasAircon: boolean;
  furnitureConfirmedAt: string | null;
};
type Tab = "open" | "done" | "all";

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return (await res
    .json()
    .catch(() => ({ success: false, message: "网络错误" }))) as {
    success: boolean;
    message: string;
  };
}

function StatusPill({ s }: { s: SetupView }) {
  const { t } = useLanguage();
  if (s.status === "DONE")
    return <Pill tone="teal">{t("已开放出租", "Open for rent")}</Pill>;
  if (isSetupLate(s, todayMY()))
    return <Pill tone="rose">{t("过了预计日期", "Late")}</Pill>;
  return <Pill tone="amber">{t("进行中", "In progress")}</Pill>;
}

function Progress({ s }: { s: SetupView }) {
  const pct = Math.round((s.progress.done / s.progress.total) * 100);
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
        <div
          className={`h-full rounded-full ${s.status === "DONE" ? "bg-teal-500" : "bg-brand"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-xs tabular-nums text-gray-500">
        {s.progress.done}/{s.progress.total}
      </span>
    </div>
  );
}

const stepLabel = (key: string, t: (zh: string, en: string) => string) => {
  const s = SETUP_STEPS.find((x) => x.key === key);
  return s ? t(s.zh, s.en) : key;
};

export default function SetupsClient({
  canManage,
  canPurchase,
  initialOpen,
}: {
  canManage: boolean;
  canPurchase: boolean;
  initialOpen: string;
}) {
  const { t } = useLanguage();
  const [list, setList] = useState<SetupView[] | null>(null);
  const [units, setUnits] = useState<Unit[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("open");
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState(initialOpen);

  const load = useCallback(async () => {
    const res = await fetch("/api/setups");
    const data = await res
      .json()
      .catch(() => ({ success: false, message: "网络错误" }));
    if (!data.success) return setError(data.message);
    setList(data.setups);
    setUnits(data.units);
    setPeople(data.people);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set after the fetch resolves
    void load();
  }, [load]);

  const shown = useMemo(
    () =>
      (list ?? []).filter(
        (s) =>
          tab === "all" ||
          (tab === "open" ? s.status !== "DONE" : s.status === "DONE"),
      ),
    [list, tab],
  );
  const openCount = (list ?? []).filter((s) => s.status !== "DONE").length;

  return (
    <div className="space-y-4">
      <PageTitle
        title={t("新单位进度", "New Unit Setup")}
        count={openCount}
        subtitle={t(
          "新单位从拿钥匙到开放出租，每一步打勾。还没开放出租之前，Agent 看不到这个单位。",
          "Tick each step from keys to open for rent. Agents don't see the unit until it's open.",
        )}
        action={
          canManage && (
            <button onClick={() => setCreating(true)} className="btn-primary">
              {t("开新单位进度", "New setup")}
            </button>
          )
        }
      />

      <PillSwitch
        value={tab}
        onChange={setTab}
        items={[
          { key: "open", label: `${t("进行中", "In progress")} ${openCount}` },
          { key: "done", label: t("已开放", "Open") },
          { key: "all", label: t("全部", "All") },
        ]}
      />

      {error ? (
        <PageNote tone="error">{error}</PageNote>
      ) : !list ? (
        <PageNote>{t("加载中…", "Loading…")}</PageNote>
      ) : !shown.length ? (
        <PageNote>
          {tab === "open"
            ? t("没有进行中的新单位", "No unit being set up")
            : t("没有记录", "Nothing here")}
        </PageNote>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {shown.map((s) => {
            const next = currentStep(s.steps);
            const late = isSetupLate(s, todayMY());
            return (
              <button
                key={s.setupCode}
                onClick={() => setOpen(s.setupCode)}
                className={`${CARD} block w-full text-left`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 font-semibold text-gray-900">
                      <UnitRef propertyCode={s.propertyCode} fallback />
                    </p>
                    <p className="truncate text-xs text-gray-500">
                      {s.propertyName} · {s.setupCode}
                    </p>
                  </div>
                  <StatusPill s={s} />
                </div>
                <div className="mt-3">
                  <Progress s={s} />
                </div>
                <p className="mt-2 text-xs text-gray-600">
                  {next ? (
                    <>
                      {t("下一步", "Next")}：
                      <b className="text-gray-800">{stepLabel(next.key, t)}</b>
                    </>
                  ) : (
                    t(
                      `${fmtDate(s.doneAt)} 开放出租`,
                      `Opened ${fmtDate(s.doneAt)}`,
                    )
                  )}
                  {s.targetDate && s.status !== "DONE" && (
                    <span className={late ? "font-medium text-rose-600" : ""}>
                      {" "}
                      · {t("预计开放", "Target")} {fmtDate(s.targetDate)}
                    </span>
                  )}
                  {s.ownerName && <span> · {s.ownerName}</span>}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {creating && (
        <NewSetupSheet
          units={units}
          people={people}
          onClose={() => setCreating(false)}
          onSaved={async (code) => {
            setCreating(false);
            await load();
            setOpen(code);
          }}
        />
      )}

      {open && (
        <SetupSheet
          setupCode={open}
          canManage={canManage}
          canPurchase={canPurchase}
          people={people}
          onClose={() => setOpen("")}
          onChanged={load}
        />
      )}
    </div>
  );
}

function NewSetupSheet({
  units,
  people,
  onClose,
  onSaved,
}: {
  units: Unit[];
  people: Person[];
  onClose: () => void;
  onSaved: (code: string) => void;
}) {
  const { t } = useLanguage();
  const codeText = useCodeText();
  const toast = useToast();
  const [f, setF] = useState({
    propertyCode: "",
    targetDate: "",
    ownerId: "",
    notes: "",
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    if (!f.propertyCode) return toast.danger(t("请选单位", "Pick a unit"));
    setBusy(true);
    try {
      const res = await fetch("/api/setups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(f),
      });
      const data = await res
        .json()
        .catch(() => ({ success: false, message: "网络错误" }));
      if (!data.success) return toast.danger(data.message);
      toast.success(data.message);
      onSaved(data.setup.setupCode);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={t("开新单位进度", "New unit setup")}
      footer={
        <button disabled={busy} onClick={save} className="btn-primary w-full">
          {t("开始", "Start")}
        </button>
      }
    >
      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block text-gray-600">{t("单位", "Unit")}</span>
          <select
            className="input"
            value={f.propertyCode}
            onChange={(e) => set("propertyCode", e.target.value)}
          >
            <option value="">{t("— 请选择 —", "— Choose —")}</option>
            {units.map((u) => (
              <option key={u.propertyCode} value={u.propertyCode}>
                {codeText.unitLabel(u.propertyCode)} · {u.name}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-gray-500">
            {t(
              "只列出没有租客的单位。新单位要先由 Admin 在「楼盘」开好（楼盘代号、单位号码）。",
              "Only units with no tenancy. Admin adds a new unit under Properties first.",
            )}
          </span>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">
              {t("预计开放出租", "Target open date")}
            </span>
            <input
              type="date"
              className="input"
              value={f.targetDate}
              onChange={(e) => set("targetDate", e.target.value)}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">
              {t("负责人", "In charge")}
            </span>
            <select
              className="input"
              value={f.ownerId}
              onChange={(e) => set("ownerId", e.target.value)}
            >
              <option value="">{t("— 不指定 —", "— None —")}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-gray-600">
            {t("备注（可不填）", "Notes (optional)")}
          </span>
          <textarea
            className="input min-h-20"
            value={f.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </label>
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {t(
            "开始后单位会变「装修中」，开放出租之前 Agent 看不到。",
            "The unit turns 'Setting up' and is hidden from Agents until it's open.",
          )}
        </p>
      </div>
    </Sheet>
  );
}

function SetupSheet({
  setupCode,
  canManage,
  canPurchase,
  people,
  onClose,
  onChanged,
}: {
  setupCode: string;
  canManage: boolean;
  canPurchase: boolean;
  people: Person[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useLanguage();
  const codeText = useCodeText();
  const toast = useToast();
  const [data, setData] = useState<{
    setup: SetupView;
    rooms: Room[];
    purchases: PurchaseView[];
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticking, setTicking] = useState<{
    step: SetupStep;
    mode: "tick" | "note";
  } | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<
    { kind: "untick"; step: SetupStep } | { kind: "delete" } | null
  >(null);
  const [view, setView] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/setups/${setupCode}`);
    const d = await res
      .json()
      .catch(() => ({ success: false, message: "网络错误" }));
    if (!d.success) return setError(d.message);
    setData(d);
  }, [setupCode]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set after the fetch resolves
    void load();
  }, [load]);

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const d = await send(`/api/setups/${setupCode}`, "PATCH", body);
      if (!d.success) {
        toast.danger(d.message);
        return false;
      }
      toast.success(d.message);
      await load();
      onChanged();
      return true;
    } finally {
      setBusy(false);
    }
  }

  const s = data?.setup;
  const rooms = data?.rooms.filter((r) => !r.isCarpark) ?? [];
  const carparks = data?.rooms.filter((r) => r.isCarpark) ?? [];
  const spent = (data?.purchases ?? [])
    .filter((p) => p.status === "BOUGHT")
    .reduce((n, p) => n + (p.amount ?? 0), 0);
  const approved = (data?.purchases ?? [])
    .filter((p) => p.status === "APPROVED")
    .reduce((n, p) => n + p.estAmount, 0);

  return (
    <>
      <Sheet
        open
        tall
        onClose={onClose}
        title={s ? `${codeText.unitLabel(s.propertyCode)} · ${s.setupCode}` : setupCode}
      >
        {error ? (
          <p className="text-sm text-rose-600">{error}</p>
        ) : !s ? (
          <p className="text-sm text-gray-500">{t("加载中…", "Loading…")}</p>
        ) : (
          <div className="space-y-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 font-semibold text-gray-900">
                    {s.propertyName}
                    <UnitRef propertyCode={s.propertyCode} />
                  </p>
                  {s.address && (
                    <p className="text-xs text-gray-500">{s.address}</p>
                  )}
                </div>
                <StatusPill s={s} />
              </div>
              <div className="mt-3">
                <Progress s={s} />
              </div>
              <p className="mt-2 text-xs text-gray-600">
                {t("预计开放", "Target")}：
                {s.targetDate ? fmtDate(s.targetDate) : t("没写", "not set")} ·{" "}
                {t("负责人", "In charge")}：{s.ownerName ?? t("没指定", "none")}
                {canManage && (
                  <button
                    onClick={() => setEditing(true)}
                    className="ml-2 font-medium text-brand"
                  >
                    {t("改", "Edit")}
                  </button>
                )}
              </p>
              {s.notes && (
                <p className="mt-1 whitespace-pre-wrap text-sm text-gray-700">
                  {s.notes}
                </p>
              )}
            </div>

            <ol className="space-y-2">
              {s.steps.map((step, i) => {
                const done = !!step.doneAt;
                return (
                  <li
                    key={step.key}
                    className={`rounded-2xl border p-3 ${done ? "border-teal-100 bg-teal-50/40" : "border-gray-200"}`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${done ? "bg-teal-500 text-white" : "bg-gray-100 text-gray-500"}`}
                      >
                        {done ? "✓" : i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-gray-900">
                          {stepLabel(step.key, t)}
                        </p>
                        {done && (
                          <p className="text-xs text-gray-500">
                            {fmtDateTime(step.doneAt)} · {step.doneByName}
                          </p>
                        )}
                        {step.note && (
                          <p className="mt-1 whitespace-pre-wrap text-sm text-gray-700">
                            {step.note}
                          </p>
                        )}
                        {step.photos.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {step.photos.map((u) => (
                              <FileThumb key={u} url={u} onView={setView} />
                            ))}
                          </div>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {done ? (
                            <>
                              <button
                                disabled={busy}
                                onClick={() =>
                                  setTicking({ step, mode: "note" })
                                }
                                className="text-xs font-medium text-brand"
                              >
                                {t("备注/照片", "Note")}
                              </button>
                              <button
                                disabled={busy}
                                onClick={() =>
                                  setConfirm({ kind: "untick", step })
                                }
                                className="text-xs text-gray-500"
                              >
                                {t("取消", "Undo")}
                              </button>
                            </>
                          ) : (
                            <button
                              disabled={busy}
                              onClick={() => setTicking({ step, mode: "tick" })}
                              className={
                                step.key === LAST_STEP
                                  ? "btn-primary px-3 py-1.5"
                                  : "btn-soft px-3 py-1.5"
                              }
                            >
                              {t("完成", "Done")}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>

            <div className={CARD + " !p-4 !shadow-none ring-1 ring-gray-100"}>
              <CardTitle
                title={t(`房间 ${rooms.length}`, `Rooms ${rooms.length}`)}
                sub={t(
                  "在「楼盘」加房间、改资料（Admin）",
                  "Rooms are added under Properties (Admin)",
                )}
              />
              {!rooms.length ? (
                <p className="text-sm text-gray-500">
                  {t(
                    "还没有房间（开放出租之前一定要有）",
                    "No rooms yet (needed before opening)",
                  )}
                </p>
              ) : (
                <ul className="divide-y divide-gray-100 text-sm">
                  {rooms.map((r) => (
                    <li
                      key={r.roomCode}
                      className="flex items-center justify-between gap-2 py-1.5"
                    >
                      <span className="flex items-center gap-1.5">
                        <RoomRef roomCode={r.roomCode} fallback />
                      </span>
                      <span className="text-xs text-gray-500">
                        {[
                          r.roomType,
                          r.hasAircon ? t("冷气", "Aircon") : null,
                          r.furnitureConfirmedAt
                            ? t("家具已确认", "Furniture ✓")
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {carparks.length > 0 && (
                <p className="mt-1 text-xs text-gray-500">
                  {t(
                    `车位 ${carparks.length} 个`,
                    `${carparks.length} carpark(s)`,
                  )}
                </p>
              )}
            </div>

            <div className={CARD + " !p-4 !shadow-none ring-1 ring-gray-100"}>
              <CardTitle
                title={t(
                  `采购 ${data.purchases.length}`,
                  `Purchases ${data.purchases.length}`,
                )}
                sub={t(
                  `已买 ${fmtMoney(spent)} · 已批准待买 ${fmtMoney(approved)}`,
                  `Bought ${fmtMoney(spent)} · approved ${fmtMoney(approved)}`,
                )}
                action={
                  canPurchase && s.status !== "DONE" ? (
                    <Link
                      href={`/purchases?new=1&setup=${s.setupCode}`}
                      className="text-sm font-medium text-brand"
                    >
                      {t("+ 申请采购", "+ Request")}
                    </Link>
                  ) : undefined
                }
              />
              {!data.purchases.length ? (
                <p className="text-sm text-gray-500">
                  {t("还没有采购", "None yet")}
                </p>
              ) : (
                <ul className="divide-y divide-gray-100 text-sm">
                  {data.purchases.map((p) => {
                    const st =
                      PURCHASE_STATUS_LABELS[p.status as PurchaseStatus];
                    return (
                      <li
                        key={p.purchaseCode}
                        className="flex items-center justify-between gap-2 py-1.5"
                      >
                        <span className="min-w-0 truncate">
                          {p.title}{" "}
                          <span className="text-xs text-gray-400">
                            {p.purchaseCode}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-gray-500">
                          {fmtMoney(p.amount ?? p.estAmount)} ·{" "}
                          {st ? t(st.zh, st.en) : p.status}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <p className="text-xs text-gray-400">
              {t(
                `${s.createdByName} 在 ${fmtDateTime(s.createdAt)} 开`,
                `Opened by ${s.createdByName} on ${fmtDateTime(s.createdAt)}`,
              )}
              {canManage && (
                <button
                  onClick={() => setConfirm({ kind: "delete" })}
                  className="ml-3 text-rose-500"
                >
                  {t("删除这个进度", "Delete")}
                </button>
              )}
            </p>
          </div>
        )}
      </Sheet>

      {ticking && s && (
        <TickSheet
          step={ticking.step}
          mode={ticking.mode}
          busy={busy}
          onClose={() => setTicking(null)}
          onSubmit={async (note, photos) => {
            if (
              await patch({
                action: ticking.mode,
                key: ticking.step.key,
                note,
                photos,
              })
            )
              setTicking(null);
          }}
        />
      )}

      {editing && s && (
        <EditSetupSheet
          s={s}
          people={people}
          busy={busy}
          onClose={() => setEditing(false)}
          onSubmit={async (body) => {
            if (await patch({ action: "edit", ...body })) setEditing(false);
          }}
        />
      )}

      <ConfirmDialog
        open={!!confirm}
        danger
        title={
          confirm?.kind === "delete"
            ? t("删除新单位进度", "Delete setup")
            : t("取消这一步", "Undo step")
        }
        message={
          confirm?.kind === "delete"
            ? t(
                "删除这个进度表？还没开放出租的话，单位会改回 Active（Agent 看得到）。",
                "Delete this sheet? An unfinished one puts the unit back to Active.",
              )
            : confirm
              ? t(
                  `取消「${stepLabel(confirm.step.key, t)}」的打勾？`,
                  `Take back "${stepLabel(confirm.step.key, t)}"?`,
                )
              : ""
        }
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const c = confirm!;
          setConfirm(null);
          if (c.kind === "untick")
            await patch({ action: "untick", key: c.step.key });
          else {
            setBusy(true);
            const d = await send(`/api/setups/${setupCode}`, "DELETE");
            setBusy(false);
            if (!d.success) return toast.danger(d.message);
            onChanged();
            onClose();
          }
        }}
      />
      {view && <Lightbox src={view} onClose={() => setView("")} />}
    </>
  );
}

function TickSheet({
  step,
  mode,
  busy,
  onClose,
  onSubmit,
}: {
  step: SetupStep;
  mode: "tick" | "note";
  busy: boolean;
  onClose: () => void;
  onSubmit: (note: string, photos: string[]) => void;
}) {
  const { t } = useLanguage();
  const toast = useToast();
  const [note, setNote] = useState(mode === "note" ? (step.note ?? "") : "");
  const [photos, setPhotos] = useState<string[]>(
    mode === "note" ? step.photos : [],
  );
  const [uploading, setUploading] = useState(false);

  async function addFiles(files: File[]) {
    setUploading(true);
    try {
      for (const file of files.slice(0, MAX_STEP_PHOTOS - photos.length)) {
        const url = await uploadClaimFile(file);
        setPhotos((p) => [...p, url]);
      }
    } catch (e) {
      toast.danger((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={
        mode === "tick"
          ? t(
              `完成「${stepLabel(step.key, t)}」`,
              `Done: ${stepLabel(step.key, t)}`,
            )
          : t(
              `「${stepLabel(step.key, t)}」备注`,
              `${stepLabel(step.key, t)} — note`,
            )
      }
      footer={
        <button
          disabled={busy || uploading}
          onClick={() => onSubmit(note.trim(), photos)}
          className="btn-primary w-full"
        >
          {mode === "tick"
            ? step.key === LAST_STEP
              ? t("确定开放出租", "Open for rent")
              : t("打勾完成", "Mark done")
            : t("保存", "Save")}
        </button>
      }
    >
      <div className="space-y-3">
        {mode === "tick" && step.key === LAST_STEP && (
          <p className="rounded-lg bg-teal-50 px-3 py-2 text-xs text-teal-800">
            {t(
              "开放出租后单位改回 Active，Agent 就看得到、可以开合同了。",
              "The unit goes back to Active — Agents can see it and sign tenants.",
            )}
          </p>
        )}
        <label className="block text-sm">
          <span className="mb-1 block text-gray-600">
            {t("备注（可不填）", "Note (optional)")}
          </span>
          <textarea
            className="input min-h-20"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <div>
          <p className="mb-1 text-sm text-gray-600">
            {t("照片（可不填）", "Photos (optional)")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {photos.map((u) => (
              <div key={u} className="relative">
                <FileThumb url={u} onView={() => window.open(u, "_blank")} />
                <button
                  type="button"
                  onClick={() => setPhotos((p) => p.filter((x) => x !== u))}
                  className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full bg-gray-700 text-xs text-white"
                >
                  ×
                </button>
              </div>
            ))}
            {photos.length < MAX_STEP_PHOTOS && (
              <FilePicker
                multiple
                accept="image/*"
                onFiles={addFiles}
                disabled={uploading}
                showName={false}
                label={
                  uploading
                    ? t("上传中…", "Uploading…")
                    : t("加照片", "Add photo")
                }
              />
            )}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

function EditSetupSheet({
  s,
  people,
  busy,
  onClose,
  onSubmit,
}: {
  s: SetupView;
  people: Person[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (body: {
    targetDate: string;
    ownerId: string;
    notes: string;
  }) => void;
}) {
  const { t } = useLanguage();
  const [f, setF] = useState({
    targetDate: s.targetDate ?? "",
    ownerId: s.ownerId ?? "",
    notes: s.notes ?? "",
  });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const owners =
    s.ownerId && !people.some((p) => p.id === s.ownerId)
      ? [{ id: s.ownerId, name: s.ownerName ?? "?" }, ...people]
      : people;
  return (
    <Sheet
      open
      onClose={onClose}
      title={t("改进度资料", "Edit setup")}
      footer={
        <button
          disabled={busy}
          onClick={() => onSubmit(f)}
          className="btn-primary w-full"
        >
          {t("保存", "Save")}
        </button>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">
              {t("预计开放出租", "Target open date")}
            </span>
            <input
              type="date"
              className="input"
              value={f.targetDate}
              onChange={(e) => set("targetDate", e.target.value)}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">
              {t("负责人", "In charge")}
            </span>
            <select
              className="input"
              value={f.ownerId}
              onChange={(e) => set("ownerId", e.target.value)}
            >
              <option value="">{t("— 不指定 —", "— None —")}</option>
              {owners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-gray-600">{t("备注", "Notes")}</span>
          <textarea
            className="input min-h-20"
            value={f.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </label>
      </div>
    </Sheet>
  );
}
