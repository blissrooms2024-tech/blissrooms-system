"use client";

import { useEffect, useState } from "react";
import Modal from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { ROLE_LABELS } from "@/lib/config";

type Person = { userCode: string; name: string; email: string; status: string };
type Plan = {
  from: { name: string; email: string };
  into: { name: string; email: string };
  moves: { label: string; count: number }[];
  meetingsBoth: number;
  meetingsMoved: number;
  rolesAfter: string[];
  bankCopied: string[];
  nothingToMove: boolean;
};

const BANK_LABEL: Record<string, string> = { bankName: "银行名称", bankAccountName: "户口名", bankAccountNumber: "户口号码" };

/** 合并账号 — move everything of this (old) account to the same person's main account.
 * Shows exactly what moves before anything changes; the old account stays. */
export default function MergeUserModal({ from, onClose, onDone }: { from: { userCode: string; name: string; email: string }; onClose: () => void; onDone: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [people, setPeople] = useState<Person[]>([]);
  const [q, setQ] = useState("");
  const [into, setInto] = useState<Person | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/users")
      .then((r) => r.json())
      .then((d) => d.success && setPeople(d.users.filter((u: Person) => u.userCode !== from.userCode)));
  }, [from.userCode]);

  useEffect(() => {
    if (!into) return;
    fetch(`/api/users/${from.userCode}/merge?into=${encodeURIComponent(into.userCode)}`)
      .then((r) => r.json())
      .then((d) => (d.success ? setPlan(d.plan) : toast.danger(d.message)));
  }, [into, from.userCode, toast]);

  async function doMerge() {
    if (!into) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/users/${from.userCode}/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ into: into.userCode }),
      });
      const d = await res.json();
      if (d.success) {
        toast.success(d.message);
        onDone();
        onClose();
      } else toast.danger(d.message);
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setBusy(false);
    }
  }

  const k = q.trim().toLowerCase();
  const shown = k ? people.filter((p) => p.name.toLowerCase().includes(k) || p.email.toLowerCase().includes(k) || p.userCode.toLowerCase().includes(k)) : people;

  return (
    <Modal onClose={onClose}>
      <h3 className="text-lg font-bold text-brand">{t("合并到另一个账号", "Merge into another account")}</h3>
      <p className="mt-1 text-sm text-gray-600">
        {t(
          `同一个人有两个账号时用：把「${from.name}（${from.email}）」的工作、薪水、报销、待办、会议等全部搬去另一个账号。这个旧账号不会删除，之后你检查好再决定。`,
          `For one person with two accounts: moves all of ${from.name} (${from.email})'s work, pay, claims, to-dos, meetings… to the other account. This old account is not deleted.`
        )}
      </p>

      {!into ? (
        <div className="mt-3">
          <input className="input" placeholder={t("搜索姓名 / Email / ID", "Search name / Email / ID")} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="mt-2 max-h-[45vh] divide-y divide-gray-100 overflow-auto rounded-lg border border-gray-200">
            {shown.map((p) => (
              <button key={p.userCode} type="button" onClick={() => {
                  setPlan(null);
                  setInto(p);
                }} className="block w-full px-3 py-2 text-left text-sm hover:bg-gray-50">
                <b>{p.name}</b> <span className="text-gray-500">{p.email}</span> <span className="text-xs text-gray-400">{p.userCode}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-3 text-sm">
          <div className="rounded-lg bg-gray-50 p-3">
            {t("合并过去：", "Into: ")}
            <b>{into.name}</b> <span className="text-gray-500">{into.email}</span>
            <button type="button" onClick={() => {
                setPlan(null);
                setInto(null);
              }} className="ml-2 text-brand hover:underline">
              {t("换一个", "Change")}
            </button>
          </div>
          {!plan ? (
            <p className="text-gray-500">{t("计算中…", "Working it out…")}</p>
          ) : (
            <>
              <div>
                <p className="mb-1 font-semibold text-gray-700">{t("会搬过去的：", "What moves:")}</p>
                {plan.nothingToMove ? (
                  <p className="text-gray-500">{t("旧账号没有任何资料要搬。", "Nothing to move.")}</p>
                ) : (
                  <ul className="list-disc space-y-0.5 pl-5">
                    {plan.moves.map((m) => (
                      <li key={m.label}>
                        {m.label}：<b>{m.count}</b>
                      </li>
                    ))}
                    {plan.meetingsMoved > 0 && (
                      <li>
                        {t("会议出席", "Meeting seats")}：<b>{plan.meetingsMoved}</b>
                      </li>
                    )}
                  </ul>
                )}
                {plan.meetingsBoth > 0 && (
                  <p className="mt-1 text-xs text-gray-500">
                    {t(`有 ${plan.meetingsBoth} 个会议两个账号都在，旧账号的出席留着不动。`, `${plan.meetingsBoth} meeting(s) have both accounts — the old seat stays.`)}
                  </p>
                )}
              </div>
              <p>
                {t("合并后的身份：", "Roles after: ")}
                <b>{plan.rolesAfter.map((r) => ROLE_LABELS[r] ?? r).join(" + ")}</b>
              </p>
              {plan.bankCopied.length > 0 && (
                <p>
                  {t("银行资料（新账号没有，从旧账号抄过去）：", "Bank details copied (the main account had none): ")}
                  {plan.bankCopied.map((b) => BANK_LABEL[b] ?? b).join("、")}
                </p>
              )}
              <p className="text-xs text-gray-500">
                {t("活动记录（谁做了什么）照旧不改。按错了可以在活动记录按「恢复」。", "The activity log stays as it was. Pressed by mistake? 恢复 it in the activity log.")}
              </p>
              <button type="button" onClick={doMerge} disabled={busy || plan.nothingToMove} className="btn-primary">
                {busy ? t("合并中…", "Merging…") : t(`确定合并到 ${into.name}`, `Merge into ${into.name}`)}
              </button>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
