"use client";

import PayCodeBox, { usePayCode } from "@/components/PayCodeBox";
import { useMemo, useState } from "react";
import Modal from "@/components/Modal";
import FilePicker from "@/components/FilePicker";
import Lightbox from "@/components/Lightbox";
import RoomRef from "@/components/RoomRef";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtMoney } from "@/lib/format";
import { todayMY } from "@/lib/tenure";
import { PAYOUT_METHODS, payoutTotal, tickedByDefault } from "@/lib/commissionPayout";
import { FileThumb, uploadClaimFile } from "../claims/claimFiles";

export interface PayableRow {
  contractCode: string;
  roomCode: string;
  tenantName: string;
  agentId: string;
  agentName: string;
  commAmount: number;
  commStatus: "Paid" | "Pending" | "Waiting";
  startDate: string | null;
}

/**
 * 按人发放 (docs/RULES.md 第 6 条): one Agent's 待发 commissions, the ones whose tenancy started by
 * the end of last month ticked for you (or the ones picked on the list); one payment date →
 * one transfer → one Receipt.
 */
export default function PayByAgentSheet({
  rows,
  agentId: firstAgent,
  picked,
  onClose,
  onPaid,
}: {
  rows: PayableRow[];
  agentId: string;
  /** Opened from 发放 / 批量发放: exactly these are ticked. Otherwise the default rule ticks. */
  picked?: string[];
  onClose: () => void;
  onPaid: (payoutCode: string) => void;
}) {
  const toast = useToast();
  const { t, locale } = useLanguage();
  const today = todayMY();
  const pending = rows.filter((r) => r.commStatus === "Pending" && r.commAmount > 0);
  const agents = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of pending) m.set(r.agentId, r.agentName);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [pending]);

  const [agentId, setAgentId] = useState(firstAgent);
  const listFor = (id: string) => pending.filter((r) => r.agentId === id).sort((a, b) => (a.startDate ?? "").localeCompare(b.startDate ?? ""));
  const defaultTicks = (id: string, codes?: string[]) =>
    new Set(listFor(id).filter((r) => (codes ? codes.includes(r.contractCode) : tickedByDefault(r.startDate, today))).map((r) => r.contractCode));
  const [ticked, setTicked] = useState<Set<string>>(() => defaultTicks(firstAgent, picked));
  const [form, setForm] = useState({ paidAt: today, method: "转账", paidFrom: "", slip: "" });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);

  // The Receipt number for this payment — shown first, it goes in the bank transfer reference.
  const payCode = usePayCode("commission", form.paidAt);
  const list = listFor(agentId);
  const chosen = list.filter((r) => ticked.has(r.contractCode));
  const total = payoutTotal(chosen.map((r) => r.commAmount));

  function pickAgent(id: string) {
    setAgentId(id);
    setTicked(defaultTicks(id));
  }

  async function uploadSlip(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadClaimFile(file);
      setForm((f) => ({ ...f, slip: url }));
    } catch (e) {
      toast.danger(e instanceof Error ? e.message : t("上传失败", "Upload failed"));
    } finally {
      setUploading(false);
    }
  }

  async function pay() {
    setSaving(true);
    try {
      const res = await fetch("/api/commission-payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId, contractCodes: chosen.map((r) => r.contractCode), ...form, voucher: payCode.code ?? undefined }),
      });
      const d = await res.json();
      if (d.success) {
        toast.success(d.message);
        onPaid(d.payoutCode);
      } else toast.danger(d.message);
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={() => !saving && !uploading && onClose()}>
      <h3 className="mb-1 text-base font-semibold text-brand">{t("按人发放佣金", "Pay commissions by agent")}</h3>
      <p className="mb-3 text-xs text-gray-500">
        {t(
          "一次转账 = 一张 Receipt。默认勾租约开始日在上个月底或以前的，可以自己加勾、取消勾。",
          "One transfer = one receipt. Ticked for you: tenancies that started by the end of last month — tick or untick as needed."
        )}
      </p>

      <label className="mb-3 block">
        <span className="mb-1 block text-sm text-gray-600">Agent</span>
        <select className="input" value={agentId} onChange={(e) => pickAgent(e.target.value)}>
          {agents.map(([id, name]) => (
            <option key={id} value={id}>
              {name} · {t(`${listFor(id).length} 笔待发`, `${listFor(id).length} to pay`)}
            </option>
          ))}
        </select>
      </label>

      {list.length === 0 ? (
        <div className="mb-3 rounded-lg bg-gray-50 p-3 text-sm text-gray-500">{t("这个 Agent 没有待发的佣金", "Nothing to pay for this agent")}</div>
      ) : (
        <ul className="mb-3 max-h-64 space-y-1.5 overflow-auto">
          {list.map((r) => (
            <li key={r.contractCode}>
              <label className="flex items-center gap-2.5 rounded-lg bg-gray-50 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={ticked.has(r.contractCode)}
                  onChange={() =>
                    setTicked((prev) => {
                      const next = new Set(prev);
                      if (next.has(r.contractCode)) next.delete(r.contractCode);
                      else next.add(r.contractCode);
                      return next;
                    })
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    <RoomRef roomCode={r.roomCode} fallback="font-semibold" /> {r.tenantName}
                  </span>
                  <span className="block text-xs text-gray-500">
                    {r.contractCode} · {t("开始", "starts")} {fmtDate(r.startDate)}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{fmtMoney(r.commAmount)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-3">
        <PayCodeBox code={payCode.code} error={payCode.error} />
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-sm text-gray-600">{t("付款日期", "Date paid")} *</span>
            <input className="input" type="date" max={today} value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm text-gray-600">{t("方式", "Method")}</span>
            <select className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {PAYOUT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {locale === "en" ? m.en : m.value}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-sm text-gray-600">{t("从哪个户口付（可不填）", "Paid from (account, optional)")}</span>
          <input className="input" maxLength={80} value={form.paidFrom} onChange={(e) => setForm({ ...form, paidFrom: e.target.value })} />
        </label>
        <div>
          <span className="mb-1 block text-sm text-gray-600">{t("转账截图（可不传）", "Transfer slip (optional)")}</span>
          {form.slip ? (
            <div className="flex items-center gap-3">
              <FileThumb url={form.slip} onView={setViewing} />
              <button className="text-sm text-gray-500 underline" onClick={() => setForm({ ...form, slip: "" })}>
                {t("移除", "Remove")}
              </button>
            </div>
          ) : (
            <FilePicker onFiles={(f) => uploadSlip(f[0])} disabled={uploading} size="sm" />
          )}
          {uploading && <div className="mt-1 text-xs text-gray-400">{t("上传中…", "Uploading…")}</div>}
        </div>
        <button className="btn-primary w-full py-2.5" disabled={!chosen.length || !form.paidAt || uploading || saving || !payCode.code} onClick={pay}>
          {saving
            ? t("处理中...", "Processing...")
            : t(`确认发放 ${chosen.length} 笔 · ${fmtMoney(total)}`, `Pay ${chosen.length} · ${fmtMoney(total)}`)}
        </button>
        <p className="text-xs text-gray-400">
          {t("每一笔会锁住金额、记一笔支出；发放后 email 给 Agent。按错可以在活动记录「恢复」。", "Each amount is locked and booked as an expense; the agent gets an email. Undo from the activity log if needed.")}
        </p>
      </div>
      {viewing && <Lightbox src={viewing} onClose={() => setViewing(null)} />}
    </Modal>
  );
}
