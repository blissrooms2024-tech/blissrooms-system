"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "./LanguageProvider";
import { CARD } from "@/components/PageUI";

/**
 * 入住手续 — the tenant's first jobs, in order: ① upload IC ② fill in personal info ③ read & sign
 * the agreement. Shown on 首页 and 我的租约 until done; the first time a tenant logs in with
 * something pending, a welcome card sends them straight to step ①. The feature tour waits
 * until this is finished.
 */

export interface SetupCard {
  contractCode: string;
  roomCode: string;
  status: string;
  agentSigned: boolean;
  tenantSigned: boolean;
  isLegacy: boolean;
  isRenewal: boolean;
  hasICFront: boolean;
  hasICBack: boolean;
  nationality: string | null;
  contactNumber: string | null;
  occupation: string | null;
  emergencyName: string | null;
  emergencyContact: string | null;
}

const ENDED = ["TERMINATED", "MOVED_OUT", "RENEWED", "EXPIRED"];

/** Personal info the agreement's 个人资料 page needs. */
export function infoComplete(c: SetupCard): boolean {
  return [c.nationality, c.contactNumber, c.occupation, c.emergencyName, c.emergencyContact].every((v) => !!v && v.trim() !== "");
}
/** A renewal reuses the IC from the contract it replaces. */
export function icDone(c: SetupCard): boolean {
  return c.isRenewal || (c.hasICFront && c.hasICBack);
}
/** Something on this contract is still waiting for the tenant's paperwork. Legacy (paper) contracts never are. */
export function tenantSetupPending(c: SetupCard): boolean {
  if (c.isLegacy || ENDED.includes(c.status)) return false;
  return !icDone(c) || !infoComplete(c) || !c.tenantSigned;
}

type StepKey = "ic" | "info" | "sign";

export default function TenantSetup({
  cards,
  userCode,
  onIc,
  onInfo,
}: {
  cards: SetupCard[];
  userCode: string;
  /** On 我的租约 the steps open the modals right there; on 首页 they link to 我的租约. */
  onIc?: (contractCode: string) => void;
  onInfo?: (contractCode: string) => void;
}) {
  const { t } = useLanguage();
  const router = useRouter();
  const c = cards.find(tenantSetupPending);
  const [welcome, setWelcome] = useState(false);
  const introKey = `tenant_setup_intro_${userCode}`;

  useEffect(() => {
    if (!c || onIc) return; // welcome card only on 首页
    try {
      // localStorage only exists in the browser, so this has to run after mount.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (localStorage.getItem(introKey) !== "1") setWelcome(true);
    } catch {
      /* no storage — skip the welcome card */
    }
  }, [c, onIc, introKey]);

  if (!c) return null;

  const steps: { key: StepKey; done: boolean; locked: boolean; zh: string; en: string; descZh: string; descEn: string }[] = [
    {
      key: "ic",
      done: icDone(c),
      locked: false,
      zh: "上传 IC / 护照",
      en: "Upload IC / passport",
      descZh: "正面和反面都要拍。",
      descEn: "Photograph both front and back.",
    },
    {
      key: "info",
      done: infoComplete(c),
      locked: false,
      zh: "填写个人资料",
      en: "Fill in personal info",
      descZh: "国籍、电话、职业、紧急联络人，会印在合同上。",
      descEn: "Nationality, phone, occupation, emergency contact — printed on your agreement.",
    },
    {
      key: "sign",
      done: c.tenantSigned,
      locked: !c.agentSigned || !icDone(c),
      zh: "阅读并签名合同",
      en: "Read & sign the agreement",
      descZh: !c.agentSigned ? "等 Agent 先签，签好了会通知你。" : "每个签名位都要自己点，最后勾选同意。",
      descEn: !c.agentSigned ? "Waiting for the Agent to sign first — we'll let you know." : "Tap every signature spot yourself, then tick the declaration.",
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const current = steps.find((s) => !s.done && !s.locked) ?? null;

  const go = (key: StepKey) => {
    if (key === "sign") return router.push(`/agreement/${c.contractCode}?sign=1`);
    if (key === "ic" && onIc) return onIc(c.contractCode);
    if (key === "info" && onInfo) return onInfo(c.contractCode);
    router.push(`/my-tenancy?do=${key}&c=${c.contractCode}`);
  };

  const startNow = () => {
    try {
      localStorage.setItem(introKey, "1");
    } catch {
      /* ignore */
    }
    setWelcome(false);
    if (current) go(current.key);
  };

  return (
    <>
      <div className={`${CARD} ring-2 ring-brand/20`}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-gray-900">{t("入住手续", "Move-in paperwork")}</h2>
          <span className="text-xs font-semibold text-gray-500">
            {doneCount}/{steps.length}
          </span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-violet-100">
          <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
        </div>
        <p className="mt-2 text-xs text-gray-500">
          {c.roomCode} · {c.contractCode}
        </p>
        <ol className="mt-2 space-y-2">
          {steps.map((s, i) => {
            const isCurrent = s === current;
            return (
              <li
                key={s.key}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${isCurrent ? "bg-brand-light/60" : s.done ? "" : "opacity-70"}`}
              >
                <span
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${
                    s.done ? "bg-green-500 text-white" : isCurrent ? "bg-brand text-white" : "bg-gray-200 text-gray-500"
                  }`}
                >
                  {s.done ? "✓" : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className={`text-sm font-semibold ${s.done ? "text-gray-400 line-through" : "text-gray-800"}`}>{t(s.zh, s.en)}</div>
                  {!s.done && <div className="text-xs text-gray-500">{t(s.descZh, s.descEn)}</div>}
                </div>
                {!s.done && !s.locked && (
                  <button
                    type="button"
                    onClick={() => go(s.key)}
                    className={`shrink-0 rounded-lg px-3 py-2 text-xs font-semibold ${isCurrent ? "bg-brand text-white" : "bg-brand-light text-brand"}`}
                  >
                    {isCurrent ? t("去做 →", "Start →") : t("去做", "Do it")}
                  </button>
                )}
                {!s.done && s.locked && <span className="shrink-0 text-xs text-gray-400">🔒</span>}
              </li>
            );
          })}
        </ol>
      </div>

      {welcome && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/60 sm:items-center sm:p-5" role="dialog" aria-modal="true">
          <div className="w-full rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-md sm:rounded-3xl">
            <div className="text-3xl">👋</div>
            <h3 className="mt-1 text-lg font-bold text-brand">{t("欢迎入住 Bliss Rooms！", "Welcome to Bliss Rooms!")}</h3>
            <p className="mt-1 text-sm text-gray-600">
              {t("开始之前，请先完成入住手续，大约 5 分钟：", "Before anything else, please finish your move-in paperwork — about 5 minutes:")}
            </p>
            <ol className="mt-3 space-y-1.5 text-sm text-gray-800">
              {steps.map((s, i) => (
                <li key={s.key} className="flex items-center gap-2">
                  <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${s.done ? "bg-green-500 text-white" : "bg-brand-light text-brand"}`}>
                    {s.done ? "✓" : i + 1}
                  </span>
                  {t(s.zh, s.en)}
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xs text-gray-500">{t("完成后，我们再带你看系统的其他功能。", "After that, we'll show you around the rest of the app.")}</p>
            <button type="button" onClick={startNow} className="btn-primary mt-4 w-full py-3 text-base">
              {current
                ? t(`开始第 ${steps.indexOf(current) + 1} 步 →`, `Start step ${steps.indexOf(current) + 1} →`)
                : t("知道了", "Got it")}
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.setItem(introKey, "1");
                } catch {
                  /* ignore */
                }
                setWelcome(false);
              }}
              className="mt-2 block w-full py-2 text-center text-xs text-gray-500 underline"
            >
              {t("稍后再做", "Later")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
