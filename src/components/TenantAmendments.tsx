"use client";

import { useCallback, useEffect, useState } from "react";
import Modal from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDateTime } from "@/lib/format";
import SignatureModal from "@/app/(app)/contracts/SignatureModal";

interface Amendment {
  amendmentCode: string;
  contractCode: string;
  roomCode: string;
  title: string;
  details: string;
  status: "SENT" | "QUESTION" | "SIGNED";
  linesZh: string[];
  linesEn: string[];
  createdAt: string;
  signedAt: string | null;
  question: string | null;
  signature: string | null;
  savedSignature: string | null;
}

const DECLARATION = "本人已阅读并同意这份合同修改 / I have read and agree to this amendment";

/** 合同修改 on 我的租约 (docs/RULES.md 第 14 条): read it, then 「同意并签名」 with the signature
 * already on the agreement (or draw one), or 「我有问题」. Signed ones stay listed with their time. */
export default function TenantAmendments({ onSigned }: { onSigned?: () => void }) {
  const { locale, t } = useLanguage();
  const toast = useToast();
  const [list, setList] = useState<Amendment[] | null>(null);
  const [signing, setSigning] = useState<Amendment | null>(null);
  const [asking, setAsking] = useState<Amendment | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/amendments/mine").then((r) => r.json()).catch(() => null);
    setList(res?.success ? res.amendments : []);
  }, []);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (!list?.length) return null;
  const open = list.filter((a) => a.status !== "SIGNED");
  const signed = list.filter((a) => a.status === "SIGNED");
  const lines = (a: Amendment) => (locale === "en" ? a.linesEn : a.linesZh);

  async function post(url: string, body: object) {
    setBusy(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return await res.json();
    } catch {
      return { success: false, message: t("系统出错，请稍后再试", "System error — please try again later") };
    } finally {
      setBusy(false);
    }
  }

  async function sign() {
    if (!signing) return;
    const d = await post(`/api/amendments/${signing.amendmentCode}/sign`, drawn ? { signature: drawn } : {});
    if (d.success) {
      toast.success(d.message);
      setSigning(null);
      setDrawn(null);
      setAgreed(false);
      load();
      onSigned?.();
    } else if (d.needSignature) setDrawing(true);
    else toast.danger(d.message);
  }

  async function ask() {
    if (!asking) return;
    const d = await post(`/api/amendments/${asking.amendmentCode}/question`, { question });
    if (d.success) {
      toast.success(d.message);
      setAsking(null);
      setQuestion("");
      load();
    } else toast.danger(d.message);
  }

  const sig = signing ? (drawn ?? signing.savedSignature) : null;

  return (
    <div className="space-y-3">
      {open.map((a) => (
        <div key={a.amendmentCode} className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">{t("合同修改 · 等你签名", "Amendment · please sign")}</span>
            <span className="text-xs text-gray-400">
              {a.contractCode} · {a.roomCode}
            </span>
          </div>
          <div className="text-base font-semibold text-gray-900">{a.title}</div>
          <p className="mt-1 whitespace-pre-line text-sm text-gray-700">{a.details}</p>
          {lines(a).length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-gray-800">
              {lines(a).map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
          {a.question && (
            <p className="mt-2 whitespace-pre-line rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
              {t("你问过：", "You asked:")}
              {"\n"}
              {a.question}
            </p>
          )}
          <p className="mt-2 text-xs text-gray-500">{t("你签了才会生效。", "Nothing changes until you sign.")}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setAsking(a)} className="rounded-xl bg-gray-100 px-3 py-2.5 text-sm font-semibold text-gray-700">
              {t("我有问题", "I have a question")}
            </button>
            <button
              type="button"
              onClick={() => {
                setSigning(a);
                setDrawn(null);
                setAgreed(false);
              }}
              className="rounded-xl bg-brand px-3 py-2.5 text-sm font-semibold text-white"
            >
              {t("同意并签名", "Agree & sign")}
            </button>
          </div>
        </div>
      ))}

      {signed.length > 0 && (
        <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-2 text-sm font-semibold text-gray-800">✍️ {t("合同修改（已签）", "Amendments (signed)")}</div>
          <ul className="space-y-2">
            {signed.map((a) => (
              <li key={a.amendmentCode} className="text-sm">
                <div className="font-medium text-gray-800">{a.title}</div>
                {lines(a).length > 0 && <div className="text-xs text-gray-600">{lines(a).join("；")}</div>}
                <div className="text-xs text-teal-700">
                  {t("已签", "Signed")} {fmtDateTime(a.signedAt)} · {a.contractCode}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {signing && (
        <Modal onClose={() => setSigning(null)}>
          <h3 className="mb-1 text-lg font-bold text-brand">{t("同意并签名", "Agree & sign")}</h3>
          <p className="mb-2 text-sm text-gray-600">{signing.title}</p>
          {lines(signing).length > 0 && (
            <ul className="mb-3 list-disc space-y-0.5 pl-5 text-sm text-gray-800">
              {lines(signing).map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
          <div className="mb-3 rounded-lg border border-gray-200 p-3">
            <div className="mb-1 text-xs text-gray-500">{drawn ? t("你刚签的名", "Your new signature") : t("用你合约上的签名", "Using the signature on your agreement")}</div>
            {sig ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={sig} alt="" className="h-16 max-w-full bg-white object-contain" />
            ) : (
              <p className="text-sm text-gray-500">{t("你还没有签名，请先签。", "You don't have a signature yet — please sign first.")}</p>
            )}
            <button type="button" onClick={() => setDrawing(true)} className="mt-1 text-xs font-semibold text-brand hover:underline">
              {sig ? t("重新签", "Sign again") : t("签名", "Sign")}
            </button>
          </div>
          <label className="mb-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{DECLARATION}</span>
          </label>
          <button type="button" disabled={!agreed || !sig || busy} onClick={sign} className="btn-primary w-full disabled:opacity-50">
            {busy ? t("处理中...", "Processing...") : t("确定签名", "Sign")}
          </button>
        </Modal>
      )}
      {signing && drawing && (
        <SignatureModal
          contractCode={signing.contractCode}
          who="tenant"
          onClose={() => setDrawing(false)}
          onSigned={() => setDrawing(false)}
          onCapture={(dataUrl) => {
            setDrawn(dataUrl);
            setDrawing(false);
          }}
        />
      )}

      {asking && (
        <Modal onClose={() => setAsking(null)}>
          <h3 className="mb-1 text-lg font-bold text-brand">{t("我有问题", "I have a question")}</h3>
          <p className="mb-2 text-sm text-gray-600">{asking.title}</p>
          <textarea
            className="input min-h-[110px] w-full"
            value={question}
            maxLength={1000}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={t("写下你的问题，公司会联络你", "Type your question — we'll get back to you")}
          />
          <button type="button" disabled={!question.trim() || busy} onClick={ask} className="btn-primary mt-3 w-full disabled:opacity-50">
            {busy ? t("送出中...", "Sending...") : t("送出", "Send")}
          </button>
        </Modal>
      )}
    </div>
  );
}
