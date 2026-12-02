"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { RULES, contractStatusLabel, contractStatusTone } from "@/lib/config";
import { PILL } from "@/components/Pill";
import { PageNote, PageTitle } from "@/components/PageUI";
import { fmtDate } from "@/lib/format";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import ICUploadModal from "../contracts/ICUploadModal";
import TenantInfoEditModal from "./TenantInfoEditModal";
import TenantSetup, { tenantSetupPending, infoComplete, icDone as icDoneOf } from "@/components/TenantSetup";
import { useRouter } from "next/navigation";
import WarningLettersModal from "./WarningLettersModal";
import StepTimeline from "@/components/StepTimeline";
import { buildContractSteps } from "@/lib/contractSteps";
import TenantWifiCard from "@/components/TenantWifiCard";
import TenantAmendments from "@/components/TenantAmendments";

interface Card {
  contractCode: string;
  roomCode: string;
  carparkRoomCode: string | null;
  carparkLotNumber: string | null;
  status: string;
  agentSigned: boolean;
  tenantSigned: boolean;
  isLegacy: boolean;
  isRenewal: boolean;
  expiredDate: string | null;
  daysToExpiry: number | null;
  moveOutNoticeDate: string | null;
  renewalRequestedAt: string | null;
  renewalRequestedMonths: number | null;
  warningLetterCount: number;
  hasICFront: boolean;
  hasICBack: boolean;
  moveInDone: boolean;
  outstanding: number;
  nationality: string | null;
  contactNumber: string | null;
  email: string | null;
  occupation: string | null;
  company: string | null;
  carPlate: string | null;
  emergencyName: string | null;
  emergencyContact: string | null;
  emergencyRelationship: string | null;
  pdfLink: string | null;
}

function Pill({ tone, children }: { tone: "done" | "wait" | "lock" | "due"; children: React.ReactNode }) {
  const cls: Record<string, string> = {
    done: "bg-green-50 text-green-700",
    wait: "bg-yellow-50 text-yellow-800",
    lock: "bg-gray-100 text-gray-500",
    due: "bg-red-50 text-red-700",
  };
  return <span className={`rounded-full px-3 py-1 text-xs font-semibold ${cls[tone]}`}>{children}</span>;
}

export default function MyTenancyClient({
  userCode,
  guideStep = null,
  guideContract = null,
}: {
  userCode: string;
  guideStep?: "ic" | "info" | null;
  guideContract?: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const { locale, t } = useLanguage();
  const [cards, setCards] = useState<Card[] | null>(null);
  const [error, setError] = useState("");
  const [icUploading, setIcUploading] = useState<string | null>(null);
  const [editingInfo, setEditingInfo] = useState<Card | null>(null);
  const [viewingLetters, setViewingLetters] = useState<string | null>(null);
  const [movingOutId, setMovingOutId] = useState<string | null>(null);
  const [moveOutDate, setMoveOutDate] = useState("");
  const [movingOutSaving, setMovingOutSaving] = useState(false);
  const [renewingId, setRenewingId] = useState<string | null>(null);
  const [renewMonths, setRenewMonths] = useState("12");
  const [renewingSaving, setRenewingSaving] = useState(false);
  // 入住手续 guide: open the requested step once cards are in, then walk on to the next one.
  const [guided, setGuided] = useState(!!guideStep);
  const [guideHandled, setGuideHandled] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/contracts/my-cards");
      const data = await res.json();
      if (!data.success) return setError(data.message);
      setCards(data.cards);
    } catch {
      setError(t("出错，请稍后再试", "Something went wrong — please try again later"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  useEffect(() => {
    if (!cards || guideHandled || !guideStep) return;
    const c = cards.find((x) => x.contractCode === guideContract) ?? cards.find(tenantSetupPending);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGuideHandled(true);
    if (!c) return;
    if (guideStep === "ic") setIcUploading(c.contractCode);
    else setEditingInfo(c);
  }, [cards, guideHandled, guideStep, guideContract]);

  /** After a guided step finishes, move to the next unfinished one for that contract. */
  async function nextGuideStep(contractCode: string) {
    if (!guided) return load();
    const res = await fetch("/api/contracts/my-cards").then((r) => r.json()).catch(() => null);
    if (!res?.success) return;
    setCards(res.cards);
    const c: Card | undefined = res.cards.find((x: Card) => x.contractCode === contractCode);
    if (!c) return;
    // Closed the IC window without both sides — stop guiding; the 入住手续 card still shows it.
    if (!icDoneOf(c)) return setGuided(false);
    if (!infoComplete(c)) {
      toast.success(t("下一步：填写个人资料", "Next: fill in your personal info"));
      return setEditingInfo(c);
    }
    if (!c.tenantSigned && c.agentSigned) {
      toast.success(t("下一步：阅读并签名合同", "Next: read & sign the agreement"));
      setGuided(false);
      return router.push(`/agreement/${c.contractCode}?sign=1`);
    }
    setGuided(false);
    toast.success(
      c.tenantSigned
        ? t("✅ 入住手续都完成了", "✅ Paperwork all done")
        : t("✅ 资料齐了，等 Agent 签好合同，我们会通知你签名", "✅ All set — we'll let you know once the Agent has signed so you can sign")
    );
  }

  async function submitMoveOutNotice(contractCode: string) {
    if (!moveOutDate) {
      toast.warning(t("请选日期", "Please pick a date"));
      return;
    }
    setMovingOutSaving(true);
    try {
      const res = await fetch(`/api/contracts/${contractCode}/move-out-notice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: moveOutDate }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setMovingOutId(null);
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

  async function submitRenewalRequest(contractCode: string) {
    const months = Number(renewMonths);
    if (!months || months < 1) {
      toast.warning(t("请填要续约的月数", "Please enter how many months to renew"));
      return;
    }
    setRenewingSaving(true);
    try {
      const res = await fetch(`/api/contracts/${contractCode}/renewal-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ months }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setRenewingId(null);
        load();
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setRenewingSaving(false);
    }
  }

  const title = <PageTitle title={t("我的租约", "My tenancy")} subtitle={t("合同、IC、个人资料、续约或搬出", "Your agreement, IC, personal info, renewal or moving out")} />;
  if (error) return <div className="app-type space-y-3">{title}<PageNote tone="error">{error}</PageNote></div>;
  if (!cards) return <div className="app-type space-y-3">{title}<PageNote>{t("载入中...", "Loading...")}</PageNote></div>;
  if (cards.length === 0) return <div className="app-type space-y-3">{title}<PageNote>{t("你还没有租约", "You don't have a tenancy yet")}</PageNote></div>;

  return (
    <div className="app-type space-y-4">
      {title}
      <TenantSetup
        cards={cards}
        userCode={userCode}
        onIc={(code) => {
          setGuided(true);
          setIcUploading(code);
        }}
        onInfo={(code) => {
          setGuided(true);
          setEditingInfo(cards.find((x) => x.contractCode === code) ?? null);
        }}
      />
      <TenantAmendments onSigned={load} />
      <TenantWifiCard />
      {cards.map((c) => {
        const icDone = c.hasICFront && c.hasICBack;
        const canSign = c.agentSigned && (c.isRenewal || icDone) && !c.tenantSigned;
        const flow = buildContractSteps(
          {
            status: c.status,
            agentSigned: c.agentSigned,
            tenantSigned: c.tenantSigned,
            icDone,
            moveInDone: c.moveInDone,
            outstanding: c.outstanding,
            isLegacy: c.isLegacy,
            isRenewal: c.isRenewal,
          },
          t
        );

        return (
          <div key={c.contractCode} className="overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgba(30,27,46,0.04),0_12px_28px_-18px_rgba(76,29,149,0.22)]">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-gray-50 px-4 pb-3 pt-4 sm:px-5">
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-gray-900">{c.contractCode}</div>
                <div className="text-xs text-gray-500">
                  {c.roomCode}
                  {c.carparkRoomCode && ` · ${t("车位", "Carpark")} ${c.carparkRoomCode}${c.carparkLotNumber ? ` (Lot ${c.carparkLotNumber})` : ""}`}
                </div>
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${PILL[contractStatusTone(c.status)]}`}>{contractStatusLabel(c.status, locale)}</span>
            </div>

            <div className="border-b border-gray-50 px-4 py-4 sm:px-5">
              <h2 className="mb-2.5 text-[15px] font-semibold text-gray-900">{t("合同 & 付款流程", "Contract & payment progress")}</h2>
              {flow.nextAction && (
                <div
                  className={`mb-2.5 rounded-lg px-3.5 py-2.5 text-sm ${
                    flow.nextAction.who === "Tenant" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"
                  }`}
                >
                  {flow.nextAction.who === "Tenant" ? (
                    <>
                      <span className="font-semibold">{t("⏭️ 下一个步骤:", "⏭️ Next step:")}</span> {flow.nextAction.text}
                    </>
                  ) : (
                    <>
                      <span className="font-semibold">
                        {t(`⏳ 下一个步骤 (等 ${flow.nextAction.who}):`, `⏳ Next step (waiting on ${flow.nextAction.who}):`)}
                      </span>{" "}
                      {flow.nextAction.text}
                    </>
                  )}
                </div>
              )}
              <StepTimeline steps={flow.steps} />
            </div>

            <div className="px-4 py-1 sm:px-5">
              <Row
                icon="📄"
                name={t("合同 Agreement", "Agreement")}
                desc={t("查看完整合同与条款", "View the full agreement and terms")}
                status={<Pill tone={c.status === "ACTIVE" ? "done" : "wait"}>{contractStatusLabel(c.status, locale)}</Pill>}
                action={
                  <Link href={`/agreement/${c.contractCode}`} className="btn-soft px-3.5 py-2.5 text-xs sm:py-1.5">
                    {t("查看合同", "View Agreement")}
                  </Link>
                }
              />

              {c.expiredDate && c.status === "ACTIVE" && (
                <Row
                  icon="📅"
                  name={t("租约到期 Lease Expiry", "Lease Expiry")}
                  desc={
                    c.renewalRequestedAt
                      ? t(
                          `${fmtDate(c.expiredDate)} · 已申请续约 ${c.renewalRequestedMonths} 个月 (${fmtDate(c.renewalRequestedAt)})，等 Admin 处理`,
                          `${fmtDate(c.expiredDate)} · Requested renewal for ${c.renewalRequestedMonths} months (${fmtDate(c.renewalRequestedAt)}), pending Admin`
                        )
                      : c.moveOutNoticeDate
                        ? t(
                            `${fmtDate(c.expiredDate)} · 已登记搬出日期: ${fmtDate(c.moveOutNoticeDate)}`,
                            `${fmtDate(c.expiredDate)} · Registered move-out date: ${fmtDate(c.moveOutNoticeDate)}`
                          )
                        : c.daysToExpiry !== null && c.daysToExpiry <= RULES.EXPIRING_SOON_DAYS
                          ? t(
                              `${fmtDate(c.expiredDate)} · 要续约或搬出，请选一个`,
                              `${fmtDate(c.expiredDate)} · Please choose to renew or move out`
                            )
                          : (fmtDate(c.expiredDate) as string)
                  }
                  status={
                    c.renewalRequestedAt ? (
                      <Pill tone="wait">{t("🔄 已申请续约", "🔄 Renewal Requested")}</Pill>
                    ) : c.moveOutNoticeDate ? (
                      <Pill tone="done">{t("📤 不续约", "📤 Not Renewing")}</Pill>
                    ) : c.daysToExpiry !== null && c.daysToExpiry < 0 ? (
                      <Pill tone="due">{t(`⚠️ 已过期 ${Math.abs(c.daysToExpiry)} 天`, `⚠️ Expired ${Math.abs(c.daysToExpiry)} days ago`)}</Pill>
                    ) : c.daysToExpiry !== null && c.daysToExpiry <= RULES.EXPIRING_SOON_DAYS ? (
                      <Pill tone="wait">{t(`⏰ 还剩 ${c.daysToExpiry} 天`, `⏰ ${c.daysToExpiry} days left`)}</Pill>
                    ) : (
                      <Pill tone="done">{t(`还剩 ${c.daysToExpiry} 天`, `${c.daysToExpiry} days left`)}</Pill>
                    )
                  }
                  action={
                    !c.renewalRequestedAt &&
                    !c.moveOutNoticeDate &&
                    c.daysToExpiry !== null &&
                    c.daysToExpiry <= RULES.EXPIRING_SOON_DAYS &&
                    movingOutId !== c.contractCode &&
                    renewingId !== c.contractCode && (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          onClick={() => {
                            setRenewingId(c.contractCode);
                            setRenewMonths("12");
                          }}
                          className="btn-primary px-3.5 py-2.5 text-xs sm:py-1.5"
                        >
                          {t("🔄 我要续约", "🔄 I Want to Renew")}
                        </button>
                        <button
                          onClick={() => {
                            setMovingOutId(c.contractCode);
                            setMoveOutDate("");
                          }}
                          className="btn-soft px-3.5 py-2.5 text-xs sm:py-1.5"
                        >
                          {t("不续约, 我要搬出", "Not Renewing, I'm Moving Out")}
                        </button>
                      </div>
                    )
                  }
                />
              )}

              {renewingId === c.contractCode && (
                <div className="flex flex-wrap items-end gap-2.5 border-b border-gray-50 px-1 py-3.5 sm:px-5">
                  <div className="w-full sm:w-auto">
                    <label className="mb-1.5 block text-sm text-gray-600">{t("要续约几个月？", "How many months?")}</label>
                    <select value={renewMonths} onChange={(e) => setRenewMonths(e.target.value)} className="input">
                      <option value="6">{t("6 个月", "6 months")}</option>
                      <option value="12">{t("12 个月", "12 months")}</option>
                      <option value="24">{t("24 个月", "24 months")}</option>
                    </select>
                  </div>
                  <button
                    onClick={() => submitRenewalRequest(c.contractCode)}
                    disabled={renewingSaving}
                    className="btn-primary px-3.5 py-2.5 text-xs sm:py-1.5"
                  >
                    {renewingSaving ? t("提交中...", "Submitting...") : t("确认申请续约", "Confirm Renewal Request")}
                  </button>
                  <button onClick={() => setRenewingId(null)} className="btn-soft px-3.5 py-2.5 text-xs sm:py-1.5">
                    {t("取消", "Cancel")}
                  </button>
                </div>
              )}

              {movingOutId === c.contractCode && (
                <div className="flex flex-wrap items-end gap-2.5 border-b border-gray-50 px-1 py-3.5 sm:px-5">
                  <div className="w-full sm:w-auto">
                    <label className="mb-1.5 block text-sm text-gray-600">{t("预计搬出日期", "Expected Move-out Date")}</label>
                    <input
                      type="date"
                      value={moveOutDate}
                      onChange={(e) => setMoveOutDate(e.target.value)}
                      className="input"
                    />
                  </div>
                  <button
                    onClick={() => submitMoveOutNotice(c.contractCode)}
                    disabled={movingOutSaving}
                    className="btn-primary px-3.5 py-2.5 text-xs sm:py-1.5"
                  >
                    {movingOutSaving ? t("提交中...", "Submitting...") : t("确认登记", "Confirm")}
                  </button>
                  <button onClick={() => setMovingOutId(null)} className="btn-soft px-3.5 py-2.5 text-xs sm:py-1.5">
                    {t("取消", "Cancel")}
                  </button>
                </div>
              )}

              {c.pdfLink && (
                <Row
                  icon="📎"
                  name={t("旧合同 PDF", "Legacy Contract PDF")}
                  desc={t("Admin 上传的签名版扫描件", "Signed scan uploaded by Admin")}
                  status={<Pill tone="done">{t("✅ 已上传", "✅ Uploaded")}</Pill>}
                  action={
                    <a href={c.pdfLink} target="_blank" rel="noopener noreferrer" className="btn-soft px-3.5 py-2.5 text-xs sm:py-1.5">
                      {t("查看 / 下载", "View / Download")}
                    </a>
                  }
                />
              )}

              <Row
                icon="✍️"
                name={t("合同签名 Signature", "Signature")}
                status={
                  c.isLegacy ? (
                    <Pill tone="done">{t("✅ 旧合同 (纸本已签)", "✅ Legacy Contract (Signed on Paper)")}</Pill>
                  ) : c.tenantSigned ? (
                    <Pill tone="done">{t("✅ 已签", "✅ Signed")}</Pill>
                  ) : !c.agentSigned ? (
                    <Pill tone="lock">{t("🔒 等 Agent 先签", "🔒 Waiting on Agent to sign first")}</Pill>
                  ) : !c.isRenewal && !icDone ? (
                    <Pill tone="wait">{t("⚠️ 先上传 IC", "⚠️ Upload IC first")}</Pill>
                  ) : (
                    <Pill tone="wait">{t("待签名", "Awaiting Signature")}</Pill>
                  )
                }
                action={
                  canSign && (
                    <Link href={`/agreement/${c.contractCode}?sign=1`} className="btn-primary px-3.5 py-2.5 text-xs sm:py-1.5">
                      {t("阅读并签名", "Read & Sign")}
                    </Link>
                  )
                }
              />

              <Row
                icon="🪪"
                name={t("IC / 护照", "IC / Passport")}
                desc={t("正反面副本", "Front and back copy")}
                status={
                  icDone ? (
                    <Pill tone="done">{t("✅ 已上传", "✅ Uploaded")}</Pill>
                  ) : c.hasICFront || c.hasICBack ? (
                    <Pill tone="wait">{t("⚠️ 差一面", "⚠️ Missing one side")}</Pill>
                  ) : (
                    <Pill tone="wait">{t("⚠️ 未上传", "⚠️ Not uploaded")}</Pill>
                  )
                }
                action={
                  <button onClick={() => setIcUploading(c.contractCode)} className="btn-soft px-3.5 py-2.5 text-xs sm:py-1.5">
                    {icDone ? t("查看", "View") : t("上传", "Upload")}
                  </button>
                }
              />

              <Row
                icon="📇"
                name={t("个人资料 Personal Info", "Personal Info")}
                desc={t("国籍/职业/公司/车牌/紧急联络人", "Nationality/Occupation/Company/Car Plate/Emergency Contact")}
                status={null}
                action={
                  <button onClick={() => setEditingInfo(c)} className="btn-soft px-3.5 py-2.5 text-xs sm:py-1.5">
                    {t("✏️ 编辑", "✏️ Edit")}
                  </button>
                }
              />

              {c.warningLetterCount > 0 && (
                <Row
                  icon="⚠️"
                  name={t("警告信 Warning Letter", "Warning Letter")}
                  status={<Pill tone="due">{t(`${c.warningLetterCount} 封`, `${c.warningLetterCount}`)}</Pill>}
                  action={
                    <button onClick={() => setViewingLetters(c.contractCode)} className="btn-soft px-3.5 py-2.5 text-xs sm:py-1.5">
                      {t("查看", "View")}
                    </button>
                  }
                />
              )}
            </div>
          </div>
        );
      })}

      {icUploading && (
        <ICUploadModal
          contractCode={icUploading}
          onClose={() => {
            const code = icUploading;
            setIcUploading(null);
            // Both sides in → carry on to the next step of the guide.
            if (guided) nextGuideStep(code);
          }}
          onUploaded={load}
        />
      )}
      {editingInfo && (
        <TenantInfoEditModal
          contractCode={editingInfo.contractCode}
          info={editingInfo}
          onClose={() => setEditingInfo(null)}
          onSaved={() => {
            const code = editingInfo.contractCode;
            setEditingInfo(null);
            nextGuideStep(code);
          }}
        />
      )}
      {viewingLetters && (
        <WarningLettersModal contractCode={viewingLetters} onClose={() => setViewingLetters(null)} />
      )}
    </div>
  );
}

function Row({
  icon,
  name,
  desc,
  status,
  action,
}: {
  icon: string;
  name: string;
  desc?: string;
  status: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-50 py-3.5 last:border-none">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light text-lg">
          {icon}
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-gray-800">{name}</div>
          {desc && <div className="text-xs text-gray-400">{desc}</div>}
        </div>
      </div>
      {/* Phone: status + buttons drop under the title (indented to line up with it). */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2.5 pl-12 sm:w-auto sm:justify-end sm:pl-0">
        {status}
        {action}
      </div>
    </div>
  );
}
