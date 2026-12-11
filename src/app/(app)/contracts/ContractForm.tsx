"use client";

import { useCallback, useMemo, useRef, useState, FormEvent } from "react";
import { monthsBetween } from "@/lib/tenure";
import { computeContractDefaults, numText, CONTRACT_DEFAULT_RULES, depositPlanLines, depositPlanOf, prorataAllowed } from "@/lib/contractDefaults";
import { fmtMoney } from "@/lib/format";
import { isOversized, readAsDataURL } from "@/lib/imageUpload";
import { useToast } from "@/components/Toast";
import { useT } from "@/components/LanguageProvider";
import TenantPicker, { TenantOption } from "./TenantPicker";
import { useRoomRefs } from "@/components/RoomRef";
import UnitRoomSelect, { EMPTY_PICK, roomLabel, useUnitTree, type PickRoom, type UnitRoomValue } from "@/components/UnitRoomSelect";
import { isTestUnit } from "@/lib/unitStatus";
import { PillSwitch } from "@/components/PageUI";
import { OCCUPANT_CHOICES, occupantsError } from "@/lib/occupants";

/** What's being rented: a room with a carpark, a room only, or a carpark only. On 只租车位 the
 * contract's room is the carpark itself, and it owes only 车位租金 + 门卡押 (lib/billBreakdown.ts). */
type RentKind = "ROOM_CARPARK" | "ROOM" | "CARPARK";

interface VacantRoom {
  roomCode: string;
  propertyName: string;
  roomRental?: number;
  carparkRental?: number;
  /** The building's 押金规则 (none = 标准). */
  depositPlan?: string | null;
  buildingName?: string | null;
  /** 水电勾选默认值 — 跟单位走 (docs/RULES.md 第 19 条). */
  utilDefaults?: { electric: boolean; aircond: boolean; dryer: boolean };
}
interface Agent {
  userCode: string;
  name: string;
}

/** Fields the system fills in by itself; the Agent types over one only when the deal differs. */
type AutoKey =
  | "roomRental"
  | "carparkRental"
  | "tenureMonths"
  | "expiredDate"
  | "securityDeposit"
  | "utilitiesDeposit"
  | "accessCardDeposit"
  | "adminFee"
  | "prorataAmount"
  | "prorataDueDate";

const initialForm = {
  roomCode: "",
  carparkRoomCode: "",
  agentId: "",
  moveInDate: "",
  remarks: "",
  // Manual values for the auto fields — only used once that field is in `manual`.
  roomRental: "",
  carparkRental: "",
  commencementDate: "",
  tenureMonths: "",
  expiredDate: "",
  securityDeposit: "",
  utilitiesDeposit: "",
  accessCardDeposit: "",
  adminFee: "",
  prorataDays: "",
  prorataAmount: "",
  prorataDueDate: "",
  // Not agent-editable here — nationality/occupation/company/carPlate/emergency contact are
  // secondary personal info the tenant fills in themselves after signup (my-tenancy → 个人资料),
  // same as bank details (我的资料). contactNumber/email are still silently pre-filled from the
  // tenant's account below so they're not lost, just no longer shown as agent input fields.
  contactNumber: "",
  email: "",
  // The booking payment shown on the receipt — recorded as the tenant's first payment.
  bookingAmount: "",
  bookingPaidDate: "",
  bookingMethod: "Bank Transfer",
  // 几个人住 — must be picked (no default) so shared electricity can be split by headcount.
  occupants: "",
};
type FormState = typeof initialForm;

interface Receipt {
  name: string;
  dataUrl: string;
  isPdf: boolean;
}

export default function ContractForm({
  role,
  vacantRooms,
  vacantCarparks,
  agents,
  defaultAgentId = "",
  onCreated,
}: {
  role: string;
  vacantRooms: VacantRoom[];
  vacantCarparks: VacantRoom[];
  agents: Agent[];
  /** Admin who also works as an Agent: themselves, unless they pick someone else. */
  defaultAgentId?: string;
  onCreated: () => void;
}) {
  const toast = useToast();
  const t = useT();
  const [form, setForm] = useState<FormState>({ ...initialForm, agentId: defaultAgentId });
  const [manual, setManual] = useState<Set<AutoKey>>(new Set());
  // Pro-rata only when the Agent ticks it and types the days (move-in dates often shift, so
  // the days aren't guessed from the dates); the amount is then worked out.
  const [hasProrata, setHasProrata] = useState(false);
  const [kind, setKind] = useState<RentKind>("ROOM");
  const carparkOnly = kind === "CARPARK";
  // Moving in inside the first full month (e.g. start on the 1st, move in on the 2nd) has no
  // Pro-rata — that month is already the advance (docs/RULES.md 第 3 条).
  const prorataOk = prorataAllowed(form.commencementDate, form.moveInDate);
  // A carpark has no Pro-rata (the Pro-rata bill is room rent).
  const prorataOn = hasProrata && prorataOk && !carparkOnly;
  // 楼盘 → 单位号码 → 空房; the room chosen is form.roomCode.
  const tree = useUnitTree();
  const refs = useRoomRefs();
  const [roomPick, setRoomPick] = useState<UnitRoomValue>(EMPTY_PICK);
  const vacantSet = useMemo(() => new Set(vacantRooms.map((r) => r.roomCode)), [vacantRooms]);
  // The picker lists rooms, or on 只租车位 the carparks.
  const isVacant = useCallback((r: PickRoom) => vacantSet.has(r.roomCode) && !!r.isCarpark === carparkOnly, [vacantSet, carparkOnly]);
  const [tenant, setTenant] = useState<TenantOption | null>(null);
  // The Agent's own ticks; an item not touched follows the unit (docs/RULES.md 第 19 条).
  const [utilPicks, setUtilPicks] = useState<Partial<Record<"electric" | "aircond" | "dryer", boolean>>>({});
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [readingReceipt, setReadingReceipt] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ roomCode?: boolean; carpark?: boolean; tenant?: boolean; rent?: boolean; receipt?: boolean; prorata?: boolean; start?: boolean; booking?: boolean; occupants?: boolean }>({});

  // ---------------------------------------------------------------- automatic figures
  const listing = useMemo(() => vacantRooms.find((r) => r.roomCode === form.roomCode), [vacantRooms, form.roomCode]);
  const utils = useMemo(() => {
    const d = listing?.utilDefaults ?? { electric: false, aircond: false, dryer: false };
    return {
      electric: utilPicks.electric ?? d.electric,
      aircond: utilPicks.aircond ?? d.aircond,
      dryer: utilPicks.dryer ?? d.dryer,
    };
  }, [listing, utilPicks]);
  const carparkListing = useMemo(
    () => (carparkOnly ? listing : kind === "ROOM_CARPARK" ? vacantCarparks.find((r) => r.roomCode === form.carparkRoomCode) : undefined),
    [carparkOnly, kind, listing, vacantCarparks, form.carparkRoomCode]
  );

  const values = useMemo(() => {
    const isManual = (k: AutoKey) => manual.has(k);
    const num = (s: string) => (s.trim() === "" ? 0 : Number(s));

    const autoRoom = carparkOnly ? "0" : listing?.roomRental && listing.roomRental > 0 ? numText(listing.roomRental) : "";
    const autoCarpark = carparkListing
      ? numText((carparkListing.roomRental || 0) > 0 ? carparkListing.roomRental! : carparkListing.carparkRental || 0)
      : "0";
    const roomRental = carparkOnly ? "0" : isManual("roomRental") ? form.roomRental : autoRoom;
    const carparkRental = isManual("carparkRental") ? form.carparkRental : autoCarpark;

    // First pass for the start date (needs only move-in).
    const base = computeContractDefaults({
      roomRental: num(roomRental),
      carparkRental: num(carparkRental),
      moveInDate: form.moveInDate,
      commencementDate: form.commencementDate,
      tenureMonths: isManual("tenureMonths") ? num(form.tenureMonths) : CONTRACT_DEFAULT_RULES.tenureMonths,
    });
    const commencementDate = base.commencementDate;

    let tenureMonths: string;
    if (isManual("tenureMonths")) tenureMonths = form.tenureMonths;
    else if (isManual("expiredDate") && commencementDate && form.expiredDate) {
      const m = monthsBetween(commencementDate, form.expiredDate);
      tenureMonths = m > 0 ? String(m) : String(CONTRACT_DEFAULT_RULES.tenureMonths);
    } else tenureMonths = String(CONTRACT_DEFAULT_RULES.tenureMonths);

    const d = computeContractDefaults({
      roomRental: num(roomRental),
      carparkRental: num(carparkRental),
      moveInDate: form.moveInDate,
      commencementDate,
      tenureMonths: num(tenureMonths),
      prorata: prorataOn,
      // Deposits and fees by the room's building's 押金规则 (docs/RULES.md).
      depositPlan: listing?.depositPlan,
    });

    const pick = (k: AutoKey, auto: string) => (isManual(k) ? form[k] : auto);
    // 只租车位: no 水电押. 押金 and Admin Fee start at 0 — fill them in if this carpark has them.
    const roomOnly = (k: AutoKey, auto: string) => (carparkOnly ? "0" : pick(k, auto));
    const carparkStartsAt0 = (k: AutoKey, auto: string) => (carparkOnly ? pick(k, "0") : pick(k, auto));
    return {
      roomRental,
      carparkRental,
      commencementDate,
      tenureMonths,
      expiredDate: pick("expiredDate", d.expiredDate),
      securityDeposit: carparkStartsAt0("securityDeposit", numText(d.securityDeposit)),
      utilitiesDeposit: roomOnly("utilitiesDeposit", numText(d.utilitiesDeposit)),
      accessCardDeposit: pick("accessCardDeposit", numText(d.accessCardDeposit)),
      adminFee: carparkStartsAt0("adminFee", numText(d.adminFee)),
      prorataAmount: !prorataOn ? "0" : pick("prorataAmount", d.prorataDays > 0 ? numText(d.prorataAmount) : "0"),
      prorataDueDate: !prorataOn ? "" : pick("prorataDueDate", d.prorataDueDate),
      prorataMonthDays: d.prorataMonthDays,
      prorataDays: d.prorataDays,
      prorataEnd: d.prorataEnd,
      monthlyRent: num(roomRental) + num(carparkRental),
    } satisfies Record<AutoKey, string> & { commencementDate: string; prorataMonthDays: number; prorataDays: number; prorataEnd: string; monthlyRent: number };
  }, [form, manual, listing, carparkListing, prorataOn, carparkOnly]);

  const total = useMemo(() => {
    const n = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);
    // Same sum the server stores as totalOutstanding: 1st month rent (booking) + carpark +
    // deposits + access card + admin fee + pro-rata.
    return (
      n(values.roomRental) +
      n(values.carparkRental) +
      n(values.securityDeposit) +
      n(values.utilitiesDeposit) +
      n(values.accessCardDeposit) +
      n(values.adminFee) +
      n(values.prorataAmount)
    );
  }, [values]);

  // ---------------------------------------------------------------- handlers
  function selectTenant(tn: TenantOption | null) {
    setTenant(tn);
    if (tn) {
      setErrors((e) => ({ ...e, tenant: false }));
      setForm((f) => ({
        ...f,
        email: f.email || tn.email,
        contactNumber: f.contactNumber || tn.phone || "",
      }));
    }
  }

  function set<K extends keyof FormState>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    if (key === "roomCode" && value) setErrors((e) => ({ ...e, roomCode: false }));
  }

  /** Agent types over an automatic figure → that field stops following the automatic value. */
  function setManualValue(key: AutoKey, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    setManual((m) => (m.has(key) ? m : new Set(m).add(key)));
    if (key === "roomRental" || key === "carparkRental") setErrors((e) => ({ ...e, rent: false }));
  }

  /** Switching what's rented starts the room / carpark pick over (a room isn't a carpark). */
  function pickKind(k: RentKind) {
    if (k === kind) return;
    setKind(k);
    setRoomPick(EMPTY_PICK);
    setForm((f) => ({ ...f, roomCode: "", carparkRoomCode: "" }));
    setManual((m) => {
      const next = new Set(m);
      for (const key of ["roomRental", "carparkRental", "securityDeposit", "utilitiesDeposit", "adminFee"] as const) next.delete(key);
      return next;
    });
    setUtilPicks({});
    setErrors((e) => ({ ...e, roomCode: false, carpark: false, rent: false }));
  }
  function backToAuto(key: AutoKey) {
    setManual((m) => {
      const next = new Set(m);
      next.delete(key);
      return next;
    });
  }

  async function pickReceipt(file: File | undefined) {
    if (!file) return;
    if (!/^image\//i.test(file.type) && file.type !== "application/pdf") {
      toast.warning(t("只能上传照片或 PDF", "Only a photo or PDF can be uploaded"));
      return;
    }
    if (isOversized(file)) {
      toast.warning(t("文件太大 (最多 3MB)，请换一张", "File too large (max 3MB) — please pick another"));
      return;
    }
    setReadingReceipt(true);
    try {
      const dataUrl = await readAsDataURL(file);
      setReceipt({ name: file.name, dataUrl, isPdf: file.type === "application/pdf" });
      setErrors((e) => ({ ...e, receipt: false }));
    } catch {
      toast.danger(t("读取文件失败，请再试一次", "Couldn't read the file — please try again"));
    } finally {
      setReadingReceipt(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  // No Room code, no contract (docs/RULES.md §10) — test units excepted.
  const pickedUnit = form.roomCode ? tree?.find((u) => (u.rooms ?? []).some((r) => r.roomCode === form.roomCode)) : undefined;
  const noRoomCode = !!form.roomCode && !!refs && !refs[form.roomCode] && !isTestUnit(pickedUnit);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (noRoomCode) {
      toast.warning(t("这间房还没有 Room code，不能开合同。请通知 Admin 先设好楼盘代号或单位号码。", "This room has no Room code yet — a contract can't be opened. Ask Admin to set the building code or unit number first."));
      return;
    }
    const rentOk = carparkOnly ? Number(values.carparkRental) > 0 : Number(values.roomRental) > 0;
    const prorataBad = prorataOn && !(form.moveInDate && Number(values.prorataAmount) > 0 && values.prorataDueDate);
    const nextErrors = {
      roomCode: !form.roomCode,
      carpark: kind === "ROOM_CARPARK" && !form.carparkRoomCode,
      tenant: !tenant,
      rent: !rentOk,
      receipt: !receipt,
      prorata: prorataBad,
      start: !form.commencementDate,
      booking: !(Number(form.bookingAmount) > 0),
      occupants: !carparkOnly && !!occupantsError(form.occupants),
    };
    if (Object.values(nextErrors).some(Boolean)) {
      setErrors(nextErrors);
      const missing = [
        nextErrors.roomCode && (carparkOnly ? t("车位", "carpark") : t("房间", "room")),
        nextErrors.carpark && t("车位", "carpark"),
        nextErrors.tenant && t("租客", "tenant"),
        nextErrors.occupants && t("几个人住", "number of occupants"),
        nextErrors.start && t("租约开始日", "tenancy start"),
        nextErrors.rent && (carparkOnly ? t("车位租金", "carpark rent") : t("房租", "rent")),
        nextErrors.receipt && t("Booking 收据", "booking receipt"),
        nextErrors.booking && t("Booking 金额", "booking amount"),
        nextErrors.prorata && t("Pro-rata 要先填 Move-in 入住日", "move-in date for pro-rata"),
      ].filter(Boolean);
      toast.warning(t(`还没填：${missing.join("、")}`, `Still missing: ${missing.join(", ")}`));
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/contracts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomCode: form.roomCode,
          carparkRoomCode: kind === "ROOM_CARPARK" ? form.carparkRoomCode : "",
          agentId: form.agentId,
          moveInDate: form.moveInDate,
          commencementDate: values.commencementDate,
          expiredDate: values.expiredDate,
          tenureMonths: values.tenureMonths,
          roomRental: values.roomRental,
          carparkRental: values.carparkRental || "0",
          securityDeposit: values.securityDeposit || "0",
          utilitiesDeposit: values.utilitiesDeposit || "0",
          accessCardDeposit: values.accessCardDeposit || "0",
          adminFee: values.adminFee || "0",
          prorataAmount: values.prorataAmount || "0",
          prorataDueDate: Number(values.prorataAmount) > 0 ? values.prorataDueDate : "",
          remarks: form.remarks,
          contactNumber: form.contactNumber,
          email: form.email,
          tenantCode: tenant!.userCode,
          occupants: carparkOnly ? "" : form.occupants,
          utilElectric: !carparkOnly && utils.electric,
          utilAircond: !carparkOnly && utils.aircond,
          utilDryer: !carparkOnly && utils.dryer,
          bookingReceipt: receipt!.dataUrl,
          bookingAmount: form.bookingAmount,
          bookingPaidDate: form.bookingPaidDate || new Date().toLocaleDateString("en-CA"),
          bookingMethod: form.bookingMethod,
        }),
      });
      const data = await res.json().catch(() => ({ success: false, message: t("系统出错，请稍后再试", "System error — please try again later") }));
      if (data.success) {
        toast.success(data.message);
        setForm({ ...initialForm, agentId: defaultAgentId });
        setManual(new Set());
        setHasProrata(false);
        setKind("ROOM");
        setRoomPick(EMPTY_PICK);
        setTenant(null);
        setReceipt(null);
        setUtilPicks({});
        onCreated();
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setLoading(false);
    }
  }

  // Small helper so every automatic field looks and behaves the same.
  const auto = (key: AutoKey, label: string, type: "number" | "date" = "number", extra?: { hint?: string; invalid?: boolean }) => (
    <AutoField
      label={label}
      type={type}
      value={values[key]}
      isManual={manual.has(key)}
      onChange={(v) => setManualValue(key, v)}
      onReset={() => backToAuto(key)}
      hint={extra?.hint}
      invalid={extra?.invalid}
      t={t}
    />
  );

  return (
    <form onSubmit={submit} className="space-y-3" data-tour="contract-form">
      <h2 className="px-1 text-base font-semibold text-brand">📝 {t("开新合同", "New Contract")}</h2>

      {/* 1. Room & tenant */}
      <Section n={1} title={t("房间 & 租客", "Room & Tenant")} tour="contract-room">
        <div className="space-y-1">
          <div className="text-xs text-gray-600">{t("租什么", "Renting")}</div>
          <PillSwitch<RentKind>
            label={t("租什么", "Renting")}
            value={kind}
            onChange={pickKind}
            items={[
              { key: "ROOM", label: t("只租房间", "Room only") },
              { key: "ROOM_CARPARK", label: t("房间 + 车位", "Room + carpark") },
              { key: "CARPARK", label: t("只租车位", "Carpark only") },
            ]}
          />
          {carparkOnly && (
            <p className="text-[11px] leading-snug text-gray-500">
              {t(
                "只租车位：选车位当作合同的「房间」。收车位租金、押金、Admin Fee、门卡押（押金、Admin Fee 默认 0，要收就自己填）；没有水电押、Pro-rata、水电项目。",
                "Carpark only: the carpark is the contract's \"room\". Carpark rent, security deposit, admin fee and access card (deposit and admin fee start at 0 — fill them in if charged); no utilities deposit, pro-rata or utilities."
              )}
            </p>
          )}
        </div>
        <UnitRoomSelect
          units={tree ?? []}
          value={roomPick}
          onChange={(v) => {
            setRoomPick(v);
            set("roomCode", v.room);
          }}
          rooms="required"
          roomFilter={isVacant}
          hideEmpty
          showEmptyGroups
          emptyGroupText={carparkOnly ? t("暂时没有空车位", "no vacant carpark now") : t("暂时没有空房", "no vacant room now")}
          invalid={!!errors.roomCode}
          roomLabelText={carparkOnly ? t("空车位", "Vacant carpark") : t("空房", "Vacant room")}
          roomText={(r, u) => `${roomLabel(r.roomCode, u.propertyCode)}${r.isCarpark ? ` · ${t("车位", "carpark")}` : ""}`}
        />
        <Grid>
          {role === "ADMIN" && (
            <Field label={t("负责 Agent", "Assigned Agent")}>
              <select className="input" value={form.agentId} onChange={(e) => set("agentId", e.target.value)}>
                <option value="">-- {t("公司（没有佣金）", "Company (no commission)")} --</option>
                {agents.map((a) => (
                  <option key={a.userCode} value={a.userCode}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {/* Room code is made by the system (building code + unit + room) — Agents can't type it. */}
          <Field label="Room code" wide>
            <div className="relative">
              <input
                readOnly
                tabIndex={-1}
                aria-readonly="true"
                value={form.roomCode ? (refs?.[form.roomCode] ?? "") : ""}
                placeholder={form.roomCode ? (refs ? "—" : t("读取中...", "Loading...")) : carparkOnly ? t("选了车位就会自动显示", "Shows once a carpark is picked") : t("选了房间就会自动显示", "Shows once a room is picked")}
                className="input cursor-not-allowed bg-gray-100 pr-9 font-mono font-semibold tracking-wide text-indigo-700 placeholder:font-sans placeholder:font-normal placeholder:tracking-normal"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm" aria-hidden>🔒</span>
            </div>
            {noRoomCode && (
              <div className="mt-0.5 text-[11px] font-medium text-red-600">
                {t(
                  "这间房还没有 Room code（楼盘代号或单位号码还没设），不能开合同。请通知 Admin 先设好。",
                  "This room has no Room code yet (building code or unit number not set) — a contract can't be opened. Please tell Admin."
                )}
              </div>
            )}
          </Field>
          <Field label={t("租客", "Tenant")} wide>
            <TenantPicker value={tenant} onChange={selectTenant} error={errors.tenant} />
          </Field>
          {!carparkOnly && (
            <Field label={t("几个人住", "Occupants")}>
              <select
                className={`input ${errors.occupants ? "border-red-400 ring-1 ring-red-300" : ""}`}
                value={form.occupants}
                onChange={(e) => {
                  set("occupants", e.target.value);
                  setErrors((x) => ({ ...x, occupants: false }));
                }}
              >
                <option value="">— {t("请选择", "Please choose")} —</option>
                {OCCUPANT_CHOICES.map((n) => (
                  <option key={n} value={n}>
                    {t(`${n} 人`, `${n} ${n === 1 ? "person" : "people"}`)}
                  </option>
                ))}
              </select>
              <div className="mt-1 text-[11px] leading-snug text-gray-400">{t("这间房住几个人（电费按人数分时用）", "How many people live in the room (used when electricity is split by headcount)")}</div>
            </Field>
          )}
        </Grid>
      </Section>

      {/* 2. Dates */}
      <Section n={2} title={t("日期", "Dates")} tour="contract-dates">
        <Grid>
          <Field label={t("Move-in 入住日", "Move-in Date")}>
            <input type="date" className="input" value={form.moveInDate} onChange={(e) => set("moveInDate", e.target.value)} />
          </Field>
          <Field label={t("租约开始日", "Tenancy Start")}>
            <input
              type="date"
              className={`input ${errors.start ? "border-red-400 ring-1 ring-red-300" : ""}`}
              value={form.commencementDate}
              onChange={(e) => {
                set("commencementDate", e.target.value);
                setErrors((x) => ({ ...x, start: false }));
              }}
            />
            <div className="mt-1 text-[11px] leading-snug text-gray-400">{t("请自己选，不会跟入住日自动变", "Pick it yourself — it doesn't follow the move-in date")}</div>
          </Field>
          {auto("tenureMonths", t("租期 (月)", "Tenure (months)"))}
          {auto("expiredDate", t("到期日", "Expiry Date"), "date", {
            hint: t("开始日 + 租期，一定到月尾 (例 15/10/2026 → 31/10/2027)", "Start + tenure, always to the month end (e.g. 15/10/2026 → 31/10/2027)"),
          })}
        </Grid>
      </Section>

      {/* 3. Money */}
      <Section n={3} title={t("租金 & 押金", "Rent & Deposits")} tour="contract-money">
        <p className="-mt-1 mb-1 rounded-lg bg-teal-50 px-3 py-2 text-xs text-teal-800">
          ✨{" "}
          {t(
            "标「✓ 自动计算」的格子，系统已经帮你算好，不用填。Pro-rata 要先打勾，系统按入住日算到月尾，金额自动计算。",
            "Fields marked \"✓ Auto-calculated\" are worked out for you. For pro-rata, tick it — it's counted from the move-in day to the month end automatically."
          )}
        </p>
        <Grid>
          {!carparkOnly &&
            auto("roomRental", t("房租 (Advance Rental) RM", "Rent (Advance Rental) RM"), "number", {
              invalid: errors.rent,
              hint: listing && !(listing.roomRental && listing.roomRental > 0) ? t("这间房还没设定租金，请自己填", "No listed rent for this room — please enter it") : undefined,
            })}
          {kind === "ROOM_CARPARK" && (
            <Field label={t("车位", "Carpark")}>
              <select
                className={`input ${errors.carpark ? "border-red-400 ring-1 ring-red-300" : ""}`}
                value={form.carparkRoomCode}
                onChange={(e) => {
                  set("carparkRoomCode", e.target.value);
                  setErrors((x) => ({ ...x, carpark: false }));
                }}
              >
                <option value="">-- {t("请选车位", "Pick a carpark")} --</option>
                {vacantCarparks.map((r) => (
                  <option key={r.roomCode} value={r.roomCode}>
                    {refs?.[r.roomCode] ?? r.roomCode} ({r.propertyName})
                  </option>
                ))}
              </select>
            </Field>
          )}
          {kind !== "ROOM" &&
            auto("carparkRental", carparkOnly ? t("车位租金 (Advance Rental) RM", "Carpark Rent (Advance Rental) RM") : t("车位租金 RM", "Carpark RM"), "number", {
              invalid: carparkOnly && errors.rent,
              hint:
                carparkOnly && listing && !(Number(values.carparkRental) > 0) && !manual.has("carparkRental")
                  ? t("这个车位还没设定租金，请自己填", "No listed rent for this carpark — please enter it")
                  : undefined,
            })}
          {auto("securityDeposit", t("押金 Security RM", "Security Deposit RM"))}
          {!carparkOnly && auto("utilitiesDeposit", t("水电押 Utilities RM", "Utilities Deposit RM"))}
          {auto("accessCardDeposit", t("门卡押 RM", "Access Card RM"))}
          {auto("adminFee", "Admin Fee RM")}
        </Grid>
        {/* Pro-rata: off unless ticked — only then does a pro-rata bill go into the payments. */}
        {!carparkOnly && (
        <div className={`rounded-lg border px-3 py-2.5 ${prorataOn ? "border-brand/40 bg-brand-light/30" : "border-gray-200"}`} data-tour="contract-prorata">
          <label className={`flex items-start gap-2.5 text-sm ${prorataOk ? "cursor-pointer" : "cursor-not-allowed opacity-70"}`}>
            <input
              type="checkbox"
              className="mt-0.5 h-5 w-5 shrink-0"
              checked={prorataOn}
              disabled={!prorataOk}
              onChange={(e) => {
                setHasProrata(e.target.checked);
                setErrors((x) => ({ ...x, prorata: false }));
              }}
            />
            <span>
              <b className="text-gray-800">{t("有 Pro-rata（提早入住）", "Pro-rata (early move-in)")}</b>
              <span className="block text-xs text-gray-500">
                {t("打勾才会把 Pro-rata 租金加进账单。从入住日算到那个月尾，金额自动计算。", "Only when ticked is a pro-rata rent bill added. Counted from the move-in day to the end of that month, automatically.")}
              </span>
              {!prorataOk && (
                <span className="mt-1 block text-xs font-medium text-amber-700">
                  {t(
                    "入住日在第一个完整的月里面（例如 1 号开始、2 号入住），那个月已经是预付租金，不用 Pro-rata。",
                    "The move-in falls inside the first full month (e.g. starts on the 1st, moves in on the 2nd) — that month is the advance already, so there is no pro-rata."
                  )}
                </span>
              )}
            </span>
          </label>
          {prorataOn && (
            <div className="mt-2.5">
              <Grid>
                <Field label={t("Pro-rata 期间", "Pro-rata Period")} wide>
                  <div
                    className={`rounded-lg border bg-white px-3 py-2 text-sm ${errors.prorata ? "border-red-400 ring-1 ring-red-300" : "border-gray-200"}`}
                  >
                    {form.moveInDate && values.prorataDays > 0 ? (
                      <>
                        <b className="text-gray-800">
                          {fmtDay(form.moveInDate)} – {fmtDay(values.prorataEnd)}
                        </b>
                        <span className="ml-1.5 text-gray-500">· {values.prorataDays} {t("天", "days")}</span>
                      </>
                    ) : (
                      <span className="text-amber-700">{t("请先在上面填 Move-in 入住日", "Fill in the move-in date above first")}</span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] leading-snug text-gray-400">
                    {t("从入住日算到那个月尾，系统自动计算", "From the move-in day to the end of that month — calculated for you")}
                  </div>
                </Field>
                {auto("prorataAmount", t("Pro-rata 租金 RM", "Pro-rata Rent RM"), "number", {
                  hint:
                    values.prorataDays > 0 && !manual.has("prorataAmount") && values.monthlyRent > 0
                      ? `RM${numText(values.monthlyRent)} ÷ ${values.prorataMonthDays} ${t("天", "days")} × ${values.prorataDays} ${t("天", "days")}`
                      : undefined,
                })}
                {auto("prorataDueDate", t("Pro-rata 到期日", "Pro-rata Due Date"), "date")}
              </Grid>
            </div>
          )}
        </div>
        )}
        {!carparkOnly && (
        <div className="mt-1 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2.5 text-xs leading-relaxed text-gray-700">
          <div className="mb-1 font-semibold text-gray-800">
            {listing
              ? t(`${listing.buildingName ?? listing.propertyName} 的押金默认为：`, `Default deposits for ${listing.buildingName ?? listing.propertyName}:`)
              : t("押金默认为（选了房间会按那个楼盘的规则）：", "Default deposits (they follow the building once a room is picked):")}
          </div>
          <ul className="list-disc space-y-0.5 pl-4">
            {depositPlanLines(depositPlanOf(listing?.depositPlan)).map((l) => (
              <li key={l.en}>
                {l.en}
                {t(` · ${l.zh}`, "")}
              </li>
            ))}
          </ul>
          <div className="mt-1.5 font-semibold text-amber-800">
            ⚠️ {t("如果金额不对，请自行更改。", "If an amount is wrong, please change it yourself.")}
          </div>
        </div>
        )}
        <div className="mt-1 flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2.5 text-sm">
          <span className="text-gray-600">{t("交钥匙前总共要收", "Total to collect before key handover")}</span>
          <b className="text-base text-brand">{fmtMoney(total)}</b>
        </div>
      </Section>

      {/* 4. Booking receipt — required */}
      <Section n={4} title={t("Booking 收据 (一定要)", "Booking Receipt (required)")} tour="contract-receipt">
        <p className="-mt-1 text-xs text-gray-500">
          {t(
            "上传租客付 Booking 的收据 / 转账截图，再填收据上的金额。没有收据，系统不会让你建立合同。建立后这笔钱会直接记成已收（先扣押金），还欠的金额会自动减少。",
            "Upload the tenant's booking receipt / transfer screenshot and enter its amount. The contract can't be created without it. Once created, this amount is recorded as paid (deposit first) and the balance owing goes down."
          )}
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          className="hidden"
          onChange={(e) => pickReceipt(e.target.files?.[0])}
        />
        {receipt ? (
          <div className="flex items-center gap-3 rounded-lg border border-teal-200 bg-teal-50/60 p-2.5">
            {receipt.isPdf ? (
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-md bg-white text-xs font-bold text-red-600">PDF</span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={receipt.dataUrl} alt="" className="h-14 w-14 shrink-0 rounded-md object-cover" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-gray-800">✅ {receipt.name}</div>
              <div className="text-xs text-teal-700">{t("收据已选好", "Receipt attached")}</div>
            </div>
            <button type="button" onClick={() => fileRef.current?.click()} className="btn-soft shrink-0 px-3 py-1.5 text-xs">
              {t("换一张", "Replace")}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={readingReceipt}
            className={`flex w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-3 py-5 text-sm ${
              errors.receipt ? "border-red-400 bg-red-50 text-red-600" : "border-gray-300 text-gray-500 hover:border-brand hover:text-brand"
            }`}
          >
            <span className="text-2xl">📷</span>
            <span className="font-semibold">{readingReceipt ? t("读取中...", "Reading...") : t("拍照 / 选收据", "Take photo / choose receipt")}</span>
            <span className="text-xs">{t("照片或 PDF", "Photo or PDF")}</span>
          </button>
        )}
        <Grid>
          <Field label={t("收据金额 RM", "Receipt Amount RM")}>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min={0}
              className={`input ${errors.booking ? "border-red-400 ring-1 ring-red-300" : ""}`}
              value={form.bookingAmount}
              placeholder={t("收据上的金额", "Amount on receipt")}
              onChange={(e) => {
                set("bookingAmount", e.target.value);
                setErrors((x) => ({ ...x, booking: false }));
              }}
            />
          </Field>
          <Field label={t("付款日期", "Paid On")}>
            <input type="date" className="input" value={form.bookingPaidDate} onChange={(e) => set("bookingPaidDate", e.target.value)} />
          </Field>
          <Field label={t("方式", "Method")}>
            <select className="input" value={form.bookingMethod} onChange={(e) => set("bookingMethod", e.target.value)}>
              <option>Bank Transfer</option>
              <option>Cash</option>
              <option>Cheque</option>
            </select>
          </Field>
        </Grid>
        {Number(form.bookingAmount) > 0 && (
          <div className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-sm">
            <span className="text-gray-600">{t("建立后还欠", "Still owing after this")}</span>
            <b className={total - Number(form.bookingAmount) > 0 ? "text-red-600" : "text-teal-700"}>
              {fmtMoney(Math.max(0, total - Number(form.bookingAmount)))}
            </b>
          </div>
        )}
      </Section>

      {/* 5. Utilities + remarks */}
      <Section n={5} title={t("水电项目 & 备注", "Utilities & Remarks")} tour="contract-utils">
        {carparkOnly ? (
          <div className="text-xs text-gray-500">{t("只租车位没有水电项目", "A carpark-only contract has no utilities")}</div>
        ) : (
        <>
        <div className="text-xs text-gray-500">{t("勾了才写进合同", "Only checked items go into the contract")}</div>
        <div className="flex flex-col gap-1">
          {(
            [
              ["electric", t("Electricity 电费 (RM0.50/kWh)", "Electricity (RM0.50/kWh)")],
              ["aircond", t("Air-Con 冷气 (RM0.75/kWh)", "Air-Conditioner (RM0.75/kWh)")],
              ["dryer", t("Dryer 烘干机 (RM0.50/kWh)", "Dryer (RM0.50/kWh)")],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex cursor-pointer items-center gap-2.5 rounded-lg py-1.5 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={utils[k]}
                onChange={(e) => setUtilPicks({ ...utilPicks, [k]: e.target.checked })}
              />
              {label}
              {listing?.utilDefaults?.[k] && utilPicks[k] === undefined && (
                <span className="text-xs text-gray-400">{t("（这个单位默认要付）", "(charged by default in this unit)")}</span>
              )}
            </label>
          ))}
        </div>
        </>
        )}
        <Field label={t("备注", "Remarks")} wide>
          <input className="input" value={form.remarks} onChange={(e) => set("remarks", e.target.value)} />
        </Field>
        <p className="text-xs text-gray-400">
          {t(
            "国籍/职业/公司/车牌/紧急联络人等资料，租客签名前会自己在「我的租约」补填；银行资料（退押金用）在「我的资料」自己填。",
            "Nationality/occupation/company/car plate/emergency contact will be filled in by the tenant themselves under \"My Tenancy\" before signing; bank details (for deposit refunds) are filled in under \"My Profile\"."
          )}
        </p>
      </Section>

      <div className="px-1 pb-2">
        <button type="submit" disabled={loading || readingReceipt} className="btn-primary w-full py-3 text-base sm:w-auto sm:px-8 sm:py-2.5 sm:text-sm">
          {loading ? t("建立中...", "Creating...") : t("建立合同", "Create Contract")}
        </button>
      </div>
    </form>
  );
}

/** "2026-10-15" → "15/10/2026" */
function fmtDay(iso: string) {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

function Section({ n, title, tour, children }: { n: number; title: string; tour?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5 rounded-xl bg-white p-3.5 shadow-sm sm:p-5" data-tour={tour}>
      <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-800">
        <span className="grid h-5 w-5 place-items-center rounded-full bg-brand text-[11px] font-bold text-white">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-2.5 gap-y-2.5 lg:grid-cols-4">{children}</div>;
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? "col-span-2" : "col-span-1"}`}>
      <label className="mb-1 block text-xs text-gray-600">{label}</label>
      {children}
    </div>
  );
}

function AutoField({
  label,
  type,
  value,
  isManual,
  onChange,
  onReset,
  hint,
  invalid,
  t,
}: {
  label: string;
  type: "number" | "date";
  value: string;
  isManual: boolean;
  onChange: (v: string) => void;
  onReset: () => void;
  hint?: string;
  invalid?: boolean;
  t: (zh: string, en: string) => string;
}) {
  return (
    <div className="col-span-1 min-w-0">
      <label className="mb-1 block truncate text-xs text-gray-600">{label}</label>
      <input
        type={type}
        inputMode={type === "number" ? "decimal" : undefined}
        step={type === "number" ? "any" : undefined}
        className={`input ${isManual ? "border-amber-300 bg-amber-50/50" : ""} ${invalid ? "border-red-400 ring-1 ring-red-300" : ""}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {/* Tells the Agent whether the system worked this figure out or they typed it themselves. */}
      <div className="mt-1">
        {isManual ? (
          <button type="button" onClick={onReset} className="text-[11px] font-semibold leading-snug text-amber-700 hover:underline">
            ✎ {t("已手动改 · ↺ 恢复自动计算", "Edited · ↺ back to auto-calculated")}
          </button>
        ) : (
          <span className="inline-block rounded bg-teal-50 px-1.5 py-px text-[11px] font-semibold text-teal-700">
            ✓ {t("自动计算", "Auto-calculated")}
          </span>
        )}
      </div>
      {hint && <div className="mt-0.5 text-[11px] leading-snug text-gray-400">{hint}</div>}
    </div>
  );
}
