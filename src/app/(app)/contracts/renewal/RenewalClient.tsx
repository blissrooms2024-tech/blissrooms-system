"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import ConfirmDialog from "@/components/ConfirmDialog";
import { PageTitle, PillSwitch } from "@/components/PageUI";
import { FollowUpModal, followUpLine, NextFollowUp, RenewalStatePill, type FollowUpRow } from "@/components/RenewalFollowUps";
import { fmtDate } from "@/lib/format";
import { FEES, RULES } from "@/lib/config";
import { renewalDates } from "@/lib/tenure";
import { waNumber } from "@/lib/quote";
import { defaultNextOn, type RenewalState } from "@/lib/renewalFollowUp";
import RoomRef, { useCodeText } from "@/components/RoomRef";

interface Candidate {
  contractCode: string;
  tenantName: string;
  roomCode: string;
  agentName: string;
  contactNumber: string | null;
  expiredDate: string | null;
  daysToExpiry: number | null;
  renewalRequestedAt: string | null;
  renewalRequestedMonths: number | null;
  moveOutNoticeDate: string | null;
  /** Where it stands and the newest follow-up (docs/RULES.md 第 18 条). */
  state: RenewalState;
  latestFollowUp: FollowUpRow | null;
  due: { daysLate: number } | null;
  roomRental: number;
  carparkRental: number;
  securityDeposit: number;
  utilitiesDeposit: number;
  accessCardDeposit: number;
}

/** The message the 📱 WhatsApp button opens with, asking the tenant whether they want to renew
 * (wording from Chloe, 2 Dec 2026). */
function renewalWhatsAppText(tenantName: string) {
  return [
    `Hi ${tenantName}`,
    "We would like to inform you that your current tenancy agreement is approaching its expiry date.",
    "May we know if you are interested in renewing your tenancy for another term?",
    "Kindly let us know your decision. Thank you! 😊",
  ].join("\n\n");
}

function toWhatsAppLink(phone: string | null, tenantName: string) {
  const wa = waNumber(phone);
  if (!wa) return null;
  return `https://wa.me/${wa}?text=${encodeURIComponent(renewalWhatsAppText(tenantName))}`;
}

type Filter = "all" | "due" | "none" | "following" | "renewing" | "leaving";
const FILTERS: { key: Filter; zh: string; en: string; test: (c: Candidate) => boolean }[] = [
  { key: "all", zh: "全部", en: "All", test: () => true },
  { key: "due", zh: "要跟进", en: "Follow up now", test: (c) => !!c.due },
  { key: "none", zh: "未联系", en: "Not contacted", test: (c) => c.state === "UNDECIDED" },
  { key: "following", zh: "跟进中", en: "Following up", test: (c) => c.state === "FOLLOWING_UP" },
  { key: "renewing", zh: "要续约", en: "Renewing", test: (c) => c.state === "RENEW_REQUESTED" },
  { key: "leaving", zh: "不续约", en: "Not renewing", test: (c) => c.state === "MOVING_OUT" },
];

export default function RenewalClient() {
  const codeText = useCodeText();
  const toast = useToast();
  const { locale, t } = useLanguage();
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [today, setToday] = useState("");
  const [me, setMe] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [followUp, setFollowUp] = useState<Candidate | null>(null);
  /** Just opened WhatsApp for this contract — ask whether it was really sent before recording it. */
  const [asked, setAsked] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [commencementDate, setCommencementDate] = useState("");
  const [newDate, setNewDate] = useState("");
  const [roomRental, setRoomRental] = useState("");
  const [carparkRental, setCarparkRental] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [movingOut, setMovingOut] = useState<Candidate | null>(null);
  const [movingOutSaving, setMovingOutSaving] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/contracts/renewal-candidates");
      const data = await res.json();
      if (!data.success) {
        setError(data.message);
        return;
      }
      setCandidates(data.contracts);
      setToday(data.today);
      setMe(data.me);
    } catch {
      setError(t("出错，请稍后再试", "Something went wrong — please try again later"));
    }
  }, [t]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const shown = useMemo(() => {
    const f = FILTERS.find((x) => x.key === filter) ?? FILTERS[0];
    return (candidates ?? []).filter(f.test);
  }, [candidates, filter]);

  /** 发了 → recorded as 等回复, follow up again in 3 days, same 负责人 as before (or me). */
  async function recordSent(c: Candidate) {
    setRecording(true);
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}/follow-ups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "WAITING",
          method: "WHATSAPP",
          contactedOn: today,
          nextOn: defaultNextOn(today),
          ownerId: c.latestFollowUp?.ownerId ?? me,
        }),
      }).then((r) => r.json());
      if (res.success) {
        toast.success(res.message);
        setAsked(null);
        load();
      } else {
        toast.danger(res.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setRecording(false);
    }
  }

  function openRow(c: Candidate) {
    setOpenId(c.contractCode);
    // Day after the old expiry, for the months the tenant asked for, to a month end — same rule
    // as a new contract.
    const dates = renewalDates(c.expiredDate, c.renewalRequestedMonths ?? 12);
    setCommencementDate(dates.start);
    setNewDate(dates.end);
    setRoomRental(String(c.roomRental));
    setCarparkRental(String(c.carparkRental));
  }

  async function confirmRenew() {
    if (!openId) return;
    setConfirming(false);
    setSaving(true);
    try {
      const res = await fetch(`/api/contracts/${openId}/renew`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          commencementDate,
          newExpiredDate: newDate,
          roomRental: Number(roomRental) || 0,
          carparkRental: Number(carparkRental) || 0,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setOpenId(null);
        load();
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setSaving(false);
    }
  }

  async function confirmMoveOut() {
    if (!movingOut) return;
    setMovingOutSaving(true);
    try {
      const res = await fetch(`/api/contracts/${movingOut.contractCode}/move-out`, { method: "POST" });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setMovingOut(null);
        load();
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setMovingOutSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageTitle
        title={t("续约管理", "Renewals")}
        count={candidates?.length}
        subtitle={t(
          `${RULES.EXPIRING_SOON_DAYS} 天内到期、过期 ${RULES.RENEWAL_LIST_HIDE_AFTER_DAYS} 天内的合同，和还在跟进的`,
          `Contracts ending within ${RULES.EXPIRING_SOON_DAYS} days or up to ${RULES.RENEWAL_LIST_HIDE_AFTER_DAYS} days ago, and any still being followed up`
        )}
        action={
          <Link href="/contracts" className="text-sm text-gray-500 hover:underline">
            ← {t("合同", "Contracts")}
          </Link>
        }
      />
      <p className="text-xs leading-relaxed text-gray-500">
        {t(
          `先 WhatsApp 问租客要不要续约，按「跟进」记下答复和下次跟进的日期，跟进日到了首页「今日待办」和负责人的早上 email 会提醒。要续约就按「续约（开新合同）」：系统开一笔 RM${FEES.RENEWAL.toFixed(2)} 续约行政费，押金带过去不用重新交，Agent 和租客签了新合同才生效。`,
          `WhatsApp the tenant first, then press "Follow up" to note the answer and when to follow up next — on that day 今日待办 and the owner's morning email remind you. To renew, press "Renew": a RM${FEES.RENEWAL.toFixed(2)} renewal fee bill is opened, deposits carry over, and the new contract takes effect once the Agent and tenant sign it.`
        )}
      </p>

      {candidates && candidates.length > 0 && (
        <PillSwitch
          label={t("筛选", "Filter")}
          value={filter}
          onChange={setFilter}
          items={FILTERS.map((f) => ({
            key: f.key,
            label: (
              <>
                {locale === "en" ? f.en : f.zh} <span className="opacity-70">{candidates.filter(f.test).length}</span>
              </>
            ),
          }))}
        />
      )}

      {error && <div className="text-sm text-red-600">{error}</div>}
      {!candidates && !error && <div className="text-sm text-gray-500">{t("载入中...", "Loading...")}</div>}
      {candidates && shown.length === 0 && (
        <div className="card py-6 text-center text-sm text-gray-400">
          {candidates.length === 0 ? t("目前没有快到期或已到期的合同", "No contracts expiring soon or already expired") : t("这一栏没有合同", "Nothing here")}
        </div>
      )}

      {shown.length > 0 && (
        <div className="space-y-2.5">
          {shown.map((c) => {
            const wa = toWhatsAppLink(c.contactNumber, c.tenantName);
            const f = c.latestFollowUp;
            return (
              <div key={c.contractCode} className="card">
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <Link href={`/contracts/${c.contractCode}`} className="font-semibold text-brand hover:underline">
                      {c.contractCode}
                    </Link>{" "}
                    · {c.tenantName} · <RoomRef roomCode={c.roomCode} fallback /> · {c.agentName}
                    <div className="text-xs text-gray-500">
                      {t("到期日", "Expiry Date")}: {fmtDate(c.expiredDate)}{" "}
                      {c.daysToExpiry !== null && c.daysToExpiry < 0 ? (
                        <span className="font-semibold text-red-600">
                          ({t(`已过期 ${Math.abs(c.daysToExpiry)} 天`, `${Math.abs(c.daysToExpiry)} days overdue`)})
                        </span>
                      ) : (
                        c.daysToExpiry !== null && (
                          <span className="font-semibold text-amber-600">({t(`还剩 ${c.daysToExpiry} 天`, `${c.daysToExpiry} days left`)})</span>
                        )
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
                      <RenewalStatePill state={c.state} latest={f} tenantAsked={!!c.renewalRequestedAt} />
                      {f ? (
                        <span>{followUpLine(f, locale)}</span>
                      ) : c.renewalRequestedAt ? (
                        <span>
                          {t(
                            `租客已申请续约 ${c.renewalRequestedMonths} 个月 (${fmtDate(c.renewalRequestedAt)})`,
                            `Tenant requested a ${c.renewalRequestedMonths}-month renewal (${fmtDate(c.renewalRequestedAt)})`
                          )}
                        </span>
                      ) : c.moveOutNoticeDate ? (
                        <span>{t(`租客登记 ${fmtDate(c.moveOutNoticeDate)} 搬出`, `Tenant moving out ${fmtDate(c.moveOutNoticeDate)}`)}</span>
                      ) : null}
                    </div>
                    {f?.note && <p className="mt-1 line-clamp-2 text-sm text-gray-700">{f.note}</p>}
                    {f && (
                      <div className="mt-0.5 text-xs">
                        <NextFollowUp f={f} due={c.due} />
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {wa && (
                      <a href={wa} target="_blank" rel="noopener noreferrer" className="btn-soft text-sm" onClick={() => setAsked(c.contractCode)}>
                        📱 WhatsApp
                      </a>
                    )}
                    <button onClick={() => setFollowUp(c)} className="btn-soft text-sm">
                      📝 {t("跟进", "Follow up")}
                    </button>
                    {openId !== c.contractCode && (
                      <button onClick={() => openRow(c)} className="btn-primary text-sm">
                        🔄 {t("续约 (开新合同)", "Renew (New Contract)")}
                      </button>
                    )}
                    <button
                      onClick={() => setMovingOut(c)}
                      className="rounded-lg bg-red-50 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-100"
                    >
                      🚪 {t("搬出", "Move Out")}
                    </button>
                  </div>
                </div>

                {asked === c.contractCode && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-2.5 text-sm">
                    <span className="font-medium text-amber-900">{t("WhatsApp 发了吗？", "Did the WhatsApp go out?")}</span>
                    <button type="button" className="btn-primary text-sm" disabled={recording} onClick={() => recordSent(c)}>
                      {recording
                        ? t("记录中...", "Saving...")
                        : t(`发了，记「等回复」，${fmtDate(defaultNextOn(today))} 提醒`, `Sent — mark "waiting", remind me ${fmtDate(defaultNextOn(today))}`)}
                    </button>
                    <button type="button" className="btn-soft text-sm" onClick={() => setAsked(null)}>
                      {t("没发", "Not sent")}
                    </button>
                  </div>
                )}

                {openId === c.contractCode && (
                  <div className="mt-3 space-y-2.5 border-t border-gray-100 pt-3">
                    <div className="flex flex-wrap items-end gap-2.5">
                      <div>
                        <label className="mb-1.5 block text-sm text-gray-600">{t("新合同生效日期", "New Contract Start Date")}</label>
                        <input
                          type="date"
                          value={commencementDate}
                          onChange={(e) => setCommencementDate(e.target.value)}
                          className="input"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-sm text-gray-600">{t("新到期日", "New Expiry Date")}</label>
                        <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} className="input" />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-sm text-gray-600">{t("新房租 RM", "New Rent RM")}</label>
                        <input
                          type="number"
                          step="1"
                          value={roomRental}
                          onChange={(e) => setRoomRental(e.target.value)}
                          className="input w-[110px]"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-sm text-gray-600">{t("新车位租金 RM", "New Carpark RM")}</label>
                        <input
                          type="number"
                          step="1"
                          value={carparkRental}
                          onChange={(e) => setCarparkRental(e.target.value)}
                          className="input w-[110px]"
                        />
                      </div>
                    </div>
                    <p className="text-xs text-gray-500">
                      {t(
                        `押金会直接带过去 (押金 RM${c.securityDeposit.toFixed(2)} / 水电押 RM${c.utilitiesDeposit.toFixed(2)} / 门卡押 RM${c.accessCardDeposit.toFixed(2)})，不用租客重新交。`,
                        `Deposits carry over as-is (Security RM${c.securityDeposit.toFixed(2)} / Utilities RM${c.utilitiesDeposit.toFixed(2)} / Access Card RM${c.accessCardDeposit.toFixed(2)}) — the tenant doesn't pay them again.`
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2.5">
                      <button onClick={() => setConfirming(true)} disabled={saving} className="btn-primary text-sm">
                        {saving
                          ? t("处理中...", "Processing...")
                          : t(`确认, 开新合同 (开 RM${FEES.RENEWAL.toFixed(2)} 行政费)`, `Confirm — Create New Contract (creates a RM${FEES.RENEWAL.toFixed(2)} admin fee bill)`)}
                      </button>
                      <button onClick={() => setOpenId(null)} className="btn-soft text-sm">
                        {t("取消", "Cancel")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {followUp && (
        <FollowUpModal
          contractCode={followUp.contractCode}
          heading={`${followUp.tenantName} · ${codeText.roomLabel(followUp.roomCode)}`}
          onClose={() => setFollowUp(null)}
          onSaved={load}
        />
      )}

      <ConfirmDialog
        open={confirming}
        message={t(
          `确定帮 ${openId} 开一份新合同吗？新合同期限 ${commencementDate} ~ ${newDate}，房租 RM${roomRental}。旧合同会在新合同双方签完名后自动结束，押金带过去，并开一笔 RM${FEES.RENEWAL.toFixed(2)} 续约行政费账单给租客。`,
          `Create a new contract for ${openId}? The new term runs ${commencementDate} ~ ${newDate} at RM${roomRental}/month. The old contract will close automatically once both the Agent and tenant sign the new one; deposits carry over, and a RM${FEES.RENEWAL.toFixed(2)} renewal admin fee bill will be created for the tenant.`
        )}
        confirmLabel={t("确定, 开新合同", "Confirm — Create New Contract")}
        onConfirm={confirmRenew}
        onCancel={() => setConfirming(false)}
      />

      <ConfirmDialog
        open={!!movingOut}
        danger
        message={t(
          `确定 ${movingOut?.tenantName} (${movingOut?.contractCode}) 已经搬出吗？这会把合同标记为已搬出，房间 ${codeText.roomLabel(movingOut?.roomCode)} 马上变回空房，可以租给新租客。`,
          `Confirm ${movingOut?.tenantName} (${movingOut?.contractCode}) has moved out? This marks the contract as moved out and immediately frees up room ${codeText.roomLabel(movingOut?.roomCode)} for a new tenant.`
        )}
        confirmLabel={movingOutSaving ? t("处理中...", "Processing...") : t("确定搬出", "Confirm Move Out")}
        onConfirm={confirmMoveOut}
        onCancel={() => setMovingOut(null)}
      />
    </div>
  );
}
