"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { contractStatusLabel, contractStatusTone } from "@/lib/config";
import { PILL } from "@/components/Pill";
import { fmtDate, fmtMoney as fmt } from "@/lib/format";
import type { CommissionView } from "@/lib/commission";
import { useLanguage } from "@/components/LanguageProvider";
import UnitNotes from "@/components/UnitNotes";
import Breadcrumbs from "@/components/Breadcrumbs";
import ContractActions, { type ActionableContract } from "../ContractActions";
import StepTimeline from "@/components/StepTimeline";
import { buildContractSteps } from "@/lib/contractSteps";
import RoomRef, { useCodeText } from "@/components/RoomRef";
import { monthsBetween, myDay } from "@/lib/tenure";
import AmendmentsPanel from "./AmendmentsPanel";
import RemoveProrataNotice from "./RemoveProrataNotice";
import { prorataAllowed } from "@/lib/contractDefaults";
import { FollowUpPanel } from "@/components/RenewalFollowUps";
import { useToast } from "@/components/Toast";
import { OCCUPANTS_MAX } from "@/lib/occupants";

interface ContractDetail extends ActionableContract {
  room: { roomCode: string; propertyCode: string | null; propertyName: string; isCarpark?: boolean };
  carparkRoom: { roomCode: string; propertyName: string; carparkLotNumber: string | null } | null;
  propertyAddress: string | null;
  tenantIc: string | null;
  moveInDate: string | null;
  commencementDate: string | null;
  expiredDate: string | null;
  moveOutNoticeDate: string | null;
  /** 取消 + 没收 Booking. */
  bookingForfeitedAt: string | null;
  /** Pro-rata on the agreement (docs/RULES.md 第 3 条). */
  prorataAmount?: number | null;
  tenureMonths: number | null;
  roomRental: number;
  carparkRental: number;
  securityDeposit: number;
  utilitiesDeposit: number;
  accessCardDeposit: number;
  adminFee: number;
  nationality: string | null;
  contactNumber: string | null;
  email: string | null;
  occupation: string | null;
  company: string | null;
  carPlate: string | null;
  occupants: number;
  occupantsConfirmedAt: string | null;
  occupantsConfirmedBy: string | null;
  emergencyName: string | null;
  emergencyContact: string | null;
  emergencyRelationship: string | null;
  utilDryer: boolean;
  utilAircond: boolean;
  utilElectric: boolean;
  commAmount: number | null;
  commStatus: string | null;
  /** Staff only — the commission as the 佣金 page has it (automatic for new contracts). */
  _commission?: CommissionView | null;
  remarks: string | null;
  pdfLink: string | null;
  icFront: string | null;
  icBack: string | null;
  bookingReceiptLink?: string | null;
  renewedFromContractId: string | null;
  _due: number;
  _paid: number;
  _pendingReview: number;
  _outstanding: number;
  _moveInDone: boolean;
  _isLegacy: boolean;
  _expired: boolean;
  /** A signed 合同修改 moved the expiry date — the dates then differ from the 租期 on purpose. */
  _expiryAmended?: boolean;
}

export default function ContractDetailClient({ contractId, role, userId }: { contractId: string; role: string; userId?: string }) {
  const { locale, t } = useLanguage();
  const codeText = useCodeText();
  const [contract, setContract] = useState<ContractDetail | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/contracts/${contractId}`);
      const data = await res.json();
      if (!data.success) {
        setError(data.message);
        return;
      }
      setContract(data.contract);
    } catch {
      setError(t("出错，请稍后再试", "Something went wrong — please try again later"));
    }
  }, [contractId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (error) return <div className="rounded-xl bg-white p-5 text-sm text-red-600 shadow-sm">{error}</div>;
  if (!contract) return <div className="rounded-xl bg-white p-5 text-sm text-gray-500 shadow-sm">{t("载入中...", "Loading...")}</div>;

  const c = contract;
  // 租期 worked out from the dates by the one rule (lib/tenure.ts) — flags a contract whose
  // tenure was typed differently (e.g. saved before the month count was fixed).
  const startDay = myDay(c.commencementDate);
  const endDay = myDay(c.expiredDate);
  const tenureByDates = startDay && endDay ? monthsBetween(startDay, endDay) : 0;
  // A Pro-rata where there's no part month before the first full month (docs/RULES.md 第 3 条).
  const wrongProrata = role === "ADMIN" && Number(c.prorataAmount) > 0 && !prorataAllowed(startDay, myDay(c.moveInDate));
  const utils = [
    c.utilElectric && t("水电", "Electricity"),
    c.utilAircond && t("冷气", "Air-Con"),
    c.utilDryer && t("干衣机", "Dryer"),
  ].filter(Boolean);
  const flow = buildContractSteps(
    {
      status: c.status,
      agentSigned: !!c.agentSignature,
      tenantSigned: !!c.tenantSignature,
      icDone: !!c.icFront && !!c.icBack,
      moveInDone: c._moveInDone,
      outstanding: c._outstanding,
      isLegacy: c._isLegacy,
      isRenewal: !!c.renewedFromContractId,
      forfeited: !!c.bookingForfeitedAt,
    },
    t
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t("楼盘", "Properties"), href: "/units" },
          ...(contract.room.propertyCode
            ? [
                { label: contract.room.propertyName, href: `/units/${contract.room.propertyCode}?tab=contracts` },
                { label: codeText.roomLabel(contract.room.roomCode), href: `/rooms/${contract.room.roomCode}` },
              ]
            : [{ label: codeText.roomLabel(contract.room.roomCode), href: `/rooms/${contract.room.roomCode}` }]),
          { label: c.contractCode },
        ]}
      />
      {contract.room.propertyCode && <UnitNotes propertyCode={contract.room.propertyCode} variant="compact" />}
      <div className="rounded-xl bg-white p-5 shadow-sm">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-brand">
            📄 {c.contractCode}{" "}
            {c._expired ? (
              <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-600 align-middle">
                ⛔ {t("已过期", "Expired")}
              </span>
            ) : (
              <span className={`rounded-full px-2.5 py-0.5 align-middle text-xs font-semibold ${PILL[contractStatusTone(c.status)]}`}>
                {contractStatusLabel(c.status, locale)}
              </span>
            )}
          </h3>
        </div>

        {c._rentEscalated && (
          <div className="mb-3.5 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-600">
            ⚠️ {t("租金逾期超10天", "Rent overdue 10+ days")}
          </div>
        )}
        {c.bookingForfeitedAt && (
          <div className="mb-3.5 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
            🚫{" "}
            {t(
              `租客取消，Booking 已没收（${fmtDate(c.bookingForfeitedAt)}）。不用再收钱；Agent 佣金是半个月租金（房租 + 车位）。`,
              `Tenant cancelled — booking kept (${fmtDate(c.bookingForfeitedAt)}). Nothing more to collect; the agent's commission is half a month's rent.`
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <Info label={t("房间", "Room")}>
            <Link href={`/rooms/${c.room.roomCode}`} className="text-brand hover:underline">
              <RoomRef roomCode={c.room.roomCode} fallback />
            </Link>
          </Info>
          <Info label={t("楼盘地址", "Property Address")}>{c.propertyAddress || c.room.propertyName}</Info>
          <Info label={t("车位", "Carpark")}>
            {c.carparkRoom ? (
              <Link href={`/rooms/${c.carparkRoom.roomCode}`} className="text-brand hover:underline">
                <RoomRef roomCode={c.carparkRoom.roomCode} fallback />
                {c.carparkRoom.carparkLotNumber ? ` (${c.carparkRoom.carparkLotNumber})` : ""}
              </Link>
            ) : (
              "-"
            )}
          </Info>
          <Info label="Agent">{c.agentName}</Info>
          <Info label={t("Move-in 日期", "Move-in Date")}>{fmtDate(c.moveInDate)}</Info>
          <Info label={t("租约开始日", "Tenancy Start Date")}>{fmtDate(c.commencementDate)}</Info>
          <Info label={t("到期日", "Expiry Date")}>{fmtDate(c.expiredDate)}</Info>
          <Info label={t("租期", "Tenure")}>
            {c.tenureMonths ? `${c.tenureMonths} ${t("个月", "months")}` : "-"}
            {role !== "TENANT" && c._expiryAmended && (
              <span className="block text-xs text-gray-500">{t("到期日按合同修改改过（租期、佣金照原本）", "Expiry changed by an amendment (tenure and commission as signed)")}</span>
            )}
            {role !== "TENANT" && !c._expiryAmended && tenureByDates > 0 && tenureByDates !== c.tenureMonths && (
              <span className="block text-xs font-medium text-amber-700">
                {t(
                  `⚠️ 按开始日和到期日算是 ${tenureByDates} 个月，跟租期不一样 — 请在「编辑合同」改对（佣金也按租期算）`,
                  `⚠️ The start and expiry dates make it ${tenureByDates} months, not the tenure above — fix it in Edit Contract (commission follows the tenure)`
                )}
              </span>
            )}
          </Info>
          <Info label={t("佣金", "Commission")}>
            {c._commission ? (
              <>
                {fmt(c._commission.amount)}{" "}
                <span className={c._commission.state === "PAID" ? "text-green-700" : c._commission.state === "READY" ? "text-amber-600" : "text-gray-500"}>
                  ({c._commission.state === "PAID" ? t("已发", "Paid") : c._commission.state === "READY" ? t("待发", "To pay") : t("等入住/押金", "Waiting")})
                </span>
                {c._commission.auto && c._commission.forfeited && (
                  <span className="block text-xs text-gray-500">
                    {t("租客取消，Booking 没收：半个月租金（房租 + 车位）", "Tenant cancelled, booking kept: half a month's rent")}
                  </span>
                )}
                {c._commission.auto && !c._commission.forfeited && c._commission.months && (
                  <span className="block text-xs text-gray-500">
                    {t(
                      `自动：${c._commission.months} 个月合约 = ${c._commission.months}/12 个月租金（房租 + 车位）`,
                      `Automatic: ${c._commission.months}-month contract = ${c._commission.months}/12 of a month's rent (room + carpark)`
                    )}
                  </span>
                )}
              </>
            ) : (
              "-"
            )}
          </Info>
        </div>
      </div>

      <div className="rounded-xl bg-white p-5 shadow-sm">
        <h3 className="mb-3.5 text-base font-semibold text-brand">📋 {t("合同 & 付款流程", "Contract & Payment Progress")}</h3>
        {c.moveOutNoticeDate && (
          <div className="mb-3.5 rounded-lg bg-violet-50 px-3.5 py-2.5 text-sm text-violet-800">
            <span className="font-semibold">📤 {t("租客不续约", "Tenant Not Renewing")}:</span>{" "}
            {t(`登记搬出日期 ${fmtDate(c.moveOutNoticeDate)}，请跟进安排`, `Registered move-out date ${fmtDate(c.moveOutNoticeDate)} — please follow up on arrangements`)}
          </div>
        )}
        {flow.nextAction && (
          <div
            className={`mb-3.5 rounded-lg px-3.5 py-2.5 text-sm ${
              flow.nextAction.who.toUpperCase() === role ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"
            }`}
          >
            {flow.nextAction.who.toUpperCase() === role ? (
              <>
                <span className="font-semibold">⏭️ {t("下一个步骤", "Next Step")}:</span> {flow.nextAction.text}
              </>
            ) : (
              <>
                <span className="font-semibold">
                  ⏳ {t("下一个步骤", "Next Step")} ({t("等", "waiting on")} {flow.nextAction.who}):
                </span>{" "}
                {flow.nextAction.text}
              </>
            )}
          </div>
        )}
        <StepTimeline steps={flow.steps} />
      </div>

      <div className="rounded-xl bg-white p-5 shadow-sm">
        <h3 className="mb-3.5 text-base font-semibold text-brand">💰 {t("财务", "Finance")}</h3>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <Info label={t("房租", "Rent")}>{fmt(c.roomRental)}</Info>
          <Info label={t("车位租金", "Carpark Rental")}>{fmt(c.carparkRental)}</Info>
          <Info label={t("押金", "Deposit")}>{fmt(c.securityDeposit)}</Info>
          <Info label={t("水电押金", "Utilities Deposit")}>{fmt(c.utilitiesDeposit)}</Info>
          <Info label={t("门卡押金", "Access Card Deposit")}>{fmt(c.accessCardDeposit)}</Info>
          <Info label="Admin Fee">{fmt(c.adminFee)}</Info>
          <Info label={t("总款", "Total")}>{fmt(c._due)}</Info>
          <Info label={t("已收", "Paid")}>
            {fmt(c._paid)}
            {c._pendingReview > 0 && (
              <span className="ml-1 text-xs font-normal text-amber-600">
                ({t("含待审核", "incl. pending review")} {fmt(c._pendingReview)})
              </span>
            )}
          </Info>
          <Info label={t("还欠", "Owing")}>
            {c._outstanding > 0 ? (
              <span className="font-semibold text-red-600">{fmt(c._outstanding)}</span>
            ) : (
              <span className="text-green-700">✅{t("清", "Settled")}</span>
            )}
          </Info>
        </div>
        {c.bookingReceiptLink && (
          <a
            href={c.bookingReceiptLink}
            target="_blank"
            rel="noreferrer"
            className="mt-3.5 flex items-center gap-3 rounded-lg border border-gray-200 p-2.5 text-sm hover:bg-gray-50"
          >
            {/\.pdf(\?|$|%)/i.test(c.bookingReceiptLink) ? (
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-md bg-red-50 text-xs font-bold text-red-600">PDF</span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.bookingReceiptLink} alt="" className="h-12 w-12 shrink-0 rounded-md object-cover" />
            )}
            <span className="flex-1">
              <span className="block font-semibold text-gray-800">🧾 {t("Booking 收据", "Booking Receipt")}</span>
              <span className="text-xs text-gray-500">{t("Agent 开合同时上传 · 点开看大图", "Uploaded by the Agent when opening the contract · tap to view")}</span>
            </span>
          </a>
        )}
      </div>

      {wrongProrata && (
        <RemoveProrataNotice
          contractCode={c.contractCode}
          commencementDate={c.commencementDate}
          moveInDate={c.moveInDate}
          prorataAmount={Number(c.prorataAmount)}
          onDone={load}
        />
      )}

      <AmendmentsPanel contractCode={c.contractCode} role={role} onChanged={load} />

      {/* 续约跟进 (docs/RULES.md 第 18 条): the team's own notes — Boss / Admin only. */}
      {(role === "ADMIN" || role === "BOSS") && <FollowUpPanel contractCode={c.contractCode} />}

      <div className="rounded-xl bg-white p-5 shadow-sm">
        <h3 className="mb-3.5 text-base font-semibold text-brand">👤 {t("租客资料", "Tenant Information")}</h3>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <Info label={t("姓名", "Name")}>{c.tenantName}</Info>
          <Info label="IC">{c.tenantIc || "-"}</Info>
          <Info label={t("国籍", "Nationality")}>{c.nationality || "-"}</Info>
          <Info label={t("电话", "Phone")}>{c.contactNumber || "-"}</Info>
          <Info label="Email">{c.email || "-"}</Info>
          <Info label={t("职业", "Occupation")}>{c.occupation || "-"}</Info>
          <Info label={t("公司/大学", "Company/University")}>{c.company || "-"}</Info>
          <Info label={t("车牌", "Car Plate")}>{c.carPlate || "-"}</Info>
          {!c.room.isCarpark && (
            <Info label={t("几个人住", "Occupants")}>
              <OccupantsField c={c} canEdit={role === "ADMIN"} onSaved={load} />
            </Info>
          )}
          <Info label={t("水电设施", "Utilities")}>{utils.length ? utils.join(", ") : t("无勾选", "None checked")}</Info>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <Info label={t("紧急联络人", "Emergency Contact Name")}>{c.emergencyName || "-"}</Info>
          <Info label={t("联络人电话", "Emergency Contact Phone")}>{c.emergencyContact || "-"}</Info>
          <Info label={t("关系", "Relationship")}>{c.emergencyRelationship || "-"}</Info>
        </div>

        {c.remarks && <div className="mt-3.5 rounded-lg bg-gray-50 p-3 text-sm text-gray-600">📝 {c.remarks}</div>}
      </div>

      <div className="rounded-xl bg-white p-5 shadow-sm">
        <h3 className="mb-3.5 text-base font-semibold text-brand">🔧 {t("操作", "Actions")}</h3>
        <ContractActions contract={c} role={role} userId={userId} onChanged={load} variant="full" />
      </div>
    </div>
  );
}

/** 几个人住 (docs/RULES.md 第 22 条): Admin can change it here; amber 未确认 until someone confirms. */
function OccupantsField({ c, canEdit, onSaved }: { c: ContractDetail; canEdit: boolean; onSaved: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  async function save(n: number) {
    setSaving(true);
    try {
      const d = await fetch(`/api/contracts/${c.contractCode}/occupants`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ occupants: n }) })
        .then((r) => r.json())
        .catch(() => ({ success: false, message: t("系统出错，请稍后再试", "System error — please try again later") }));
      if (d.success) {
        toast.success(d.message);
        onSaved();
      } else toast.warning(d.message);
    } finally {
      setSaving(false);
    }
  }
  const unconfirmed = !c.occupantsConfirmedAt;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {canEdit ? (
        <select className="input !w-auto !py-1 text-sm" value={unconfirmed ? "" : c.occupants} disabled={saving} onChange={(e) => e.target.value && save(Number(e.target.value))}>
          {unconfirmed && <option value="">{t(`${c.occupants} 人（默认）`, `${c.occupants} (default)`)}</option>}
          {Array.from({ length: OCCUPANTS_MAX }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {t(`${n} 人`, `${n} ${n === 1 ? "person" : "people"}`)}
            </option>
          ))}
        </select>
      ) : (
        <span>{t(`${c.occupants} 人`, `${c.occupants} ${c.occupants === 1 ? "person" : "people"}`)}</span>
      )}
      {unconfirmed ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800">{t("未确认 · 等租客填", "Unconfirmed · waiting for tenant")}</span>
      ) : (
        c.occupantsConfirmedBy && <span className="text-[11px] text-gray-400">{t(`${c.occupantsConfirmedBy} 填`, `by ${c.occupantsConfirmedBy}`)}</span>
      )}
    </span>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-gray-400">{label}</div>
      <div>{children}</div>
    </div>
  );
}
