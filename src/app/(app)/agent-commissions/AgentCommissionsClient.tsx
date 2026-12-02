"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtMoney as fmt } from "@/lib/format";
import ConfirmDialog from "@/components/ConfirmDialog";
import RoomRef, { useCodeText } from "@/components/RoomRef";

interface CommissionRow {
  contractCode: string;
  roomCode: string;
  tenantName: string;
  agentName: string;
  agentUserCode: string;
  commAmount: number;
  /** Paid = 已发, Pending = 待发 (can be paid now), Waiting = 等入住/押金 (not yet). */
  commStatus: "Paid" | "Pending" | "Waiting";
  commPaidAt: string | null;
  /** Worked out by the rule (no amount typed in), from a contract this many months long. */
  auto: boolean;
  months: number | null;
  /** The tenant cancelled and the booking was kept: half a month, payable straight away. */
  forfeited: boolean;
  /** What the rule gives (new contracts only) — offered when changing the amount by hand. */
  autoAmount: number | null;
  /** What a Waiting one still needs. */
  signed: boolean;
  movedIn: boolean;
  depositsOwed: number;
}

export default function AgentCommissionsClient({ canAct }: { canAct: boolean }) {
  const codeText = useCodeText();
  const toast = useToast();
  const { t } = useLanguage();
  const [items, setItems] = useState<CommissionRow[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [agentFilter, setAgentFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState<CommissionRow | null>(null);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [paySaving, setPaySaving] = useState(false);
  /** 改金额: the commission being changed by hand, and the amount typed so far. */
  const [editing, setEditing] = useState<CommissionRow | null>(null);
  const [editValue, setEditValue] = useState("");
  const [editSaving, setEditSaving] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/contracts/agent-commissions");
      const data = await res.json();
      if (!data.success) {
        setError(data.message);
        return;
      }
      setItems(data.contracts);
    } catch {
      setError(t("出错，请稍后再试", "Something went wrong — please try again later"));
    }
  }, [t]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function payOne(contractCode: string) {
    const res = await fetch(`/api/contracts/${contractCode}/pay-commission`, { method: "POST" });
    const data = await res.json();
    if (data.success) toast.success(data.message);
    else toast.danger(data.message);
    return data.success as boolean;
  }

  async function confirmPayOne() {
    if (!paying) return;
    setPaySaving(true);
    try {
      await payOne(paying.contractCode);
    } finally {
      setPaying(null);
      setPaySaving(false);
      load();
    }
  }

  async function confirmBulkPay() {
    setPaySaving(true);
    try {
      const codes = [...selectedIds];
      const results = await Promise.all(codes.map((c) => payOne(c)));
      const okCount = results.filter(Boolean).length;
      const failCount = results.length - okCount;
      if (failCount === 0) {
        toast.success(t(`✅ 已发放 ${okCount} 笔佣金`, `✅ Paid ${okCount} commissions`));
      } else {
        toast.danger(t(`发放了 ${okCount} 笔，${failCount} 笔失败`, `Paid ${okCount}, ${failCount} failed`));
      }
    } finally {
      setBulkConfirmOpen(false);
      setSelectedIds(new Set());
      setPaySaving(false);
      load();
    }
  }

  function startEdit(c: CommissionRow) {
    setEditing(c);
    setEditValue(c.auto ? "" : String(c.commAmount));
  }

  async function saveEdit() {
    if (!editing) return;
    const raw = editValue.trim();
    const amount = raw === "" ? null : Number(raw);
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
      toast.warning(t("请填正确的金额", "Please enter a valid amount"));
      return;
    }
    setEditSaving(true);
    try {
      const res = await fetch(`/api/contracts/${editing.contractCode}/commission`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setEditing(null);
        load();
      } else toast.danger(data.message);
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
    } finally {
      setEditSaving(false);
    }
  }

  function toggleSelected(code: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  if (error) return <div className="rounded-xl bg-white p-5 text-sm text-red-600 shadow-sm">{error}</div>;
  if (!items) return <div className="rounded-xl bg-white p-5 text-sm text-gray-500 shadow-sm">{t("载入中...", "Loading...")}</div>;

  const agentNames = [...new Set(items.map((c) => c.agentName))].sort();
  const q = search.trim().toLowerCase();
  const filtered = items.filter((c) => {
    if (agentFilter && c.agentName !== agentFilter) return false;
    if (statusFilter && c.commStatus !== statusFilter) return false;
    if (!q) return true;
    return (
      c.contractCode.toLowerCase().includes(q) ||
      c.roomCode.toLowerCase().includes(q) ||
      codeText.room(c.roomCode).toLowerCase().includes(q) ||
      c.tenantName.toLowerCase().includes(q) ||
      c.agentName.toLowerCase().includes(q)
    );
  });
  const payable = filtered.filter((c) => c.commStatus === "Pending");
  const total = (s: CommissionRow["commStatus"]) => filtered.filter((c) => c.commStatus === s).reduce((sum, c) => sum + c.commAmount, 0);

  const statusPill = (c: CommissionRow) => {
    const [cls, label] =
      c.commStatus === "Paid"
        ? ["bg-green-50 text-green-700", t("已发", "Paid")]
        : c.commStatus === "Pending"
          ? ["bg-amber-50 text-amber-700", t("待发", "To pay")]
          : ["bg-gray-100 text-gray-600", t("等入住/押金", "Waiting")];
    return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>;
  };
  const howWorkedOut = (c: CommissionRow) =>
    c.auto && c.forfeited
      ? t("租客取消，Booking 没收：半个月租金（房租 + 车位）", "Tenant cancelled, booking kept: half a month's rent")
      : !c.auto || !c.months
      ? t("手动改的金额", "Amount set by hand")
      : c.months === 12
        ? t("自动：一年合约，1 个月租金（房租 + 车位）", "Automatic: 1-year contract, one month's rent (room + carpark)")
        : t(`自动：${c.months} 个月合约，${c.months}/12 个月租金（房租 + 车位）`, `Automatic: ${c.months}-month contract, ${c.months}/12 of a month's rent (room + carpark)`);
  const editBtn = "shrink-0 rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-brand ring-1 ring-gray-200 hover:bg-brand-light";
  const stillNeeds = (c: CommissionRow) =>
    [
      !c.signed && t("合同还没生效", "contract not active yet"),
      !c.movedIn && t("还没做入住检查", "move-in check not done"),
      c.depositsOwed > 0 && t(`押金还差 ${fmt(c.depositsOwed)}`, `${fmt(c.depositsOwed)} deposit unpaid`),
    ]
      .filter(Boolean)
      .join(t("、", ", "));

  return (
    <div className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
      <h3 className="mb-2 text-base font-semibold text-brand">💰 {t("Agent 佣金", "Agent Commissions")}</h3>
      <p className="mb-3.5 text-xs leading-relaxed text-gray-500">
        {t(
          "新合同自动算：合约月数 ÷ 12 × 月租（房租 + 车位；一年合约 = 1 个月租金）。公司开的、续约、旧合同没有佣金。租客做完入住检查、押金全部付清，才会变成「待发」。特别情况按「改金额」。发放时会自动记一笔支出，发了金额就锁住。",
          "New contracts are worked out for you: months ÷ 12 × monthly rent, room + carpark (a 1-year contract = one month's rent); none for company, renewal or imported contracts. It becomes payable once the tenant has done the move-in check and paid every deposit. For special cases, use Change. Paying books a matching expense and locks the amount."
        )}
      </p>

      <div className="mb-3.5 grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("🔍 搜合同号 / 房间 / 租客 / Agent...", "🔍 Search contract # / room / tenant / agent...")}
          className="input col-span-2 sm:max-w-xs sm:flex-1"
        />
        <select value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} className="input sm:max-w-[180px]">
          <option value="">{t("全部 Agent", "All Agents")}</option>
          {agentNames.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input sm:max-w-[170px]">
          <option value="">{t("全部状态", "All Statuses")}</option>
          <option value="Pending">{t("待发", "To pay")}</option>
          <option value="Waiting">{t("等入住/押金", "Waiting")}</option>
          <option value="Paid">{t("已发", "Paid")}</option>
        </select>
      </div>

      <div className="mb-3.5 grid grid-cols-3 gap-2 sm:flex sm:gap-3">
        <div className="rounded-lg bg-amber-50 px-3 py-2.5 sm:px-4">
          <div className="text-xs text-gray-500">{t("待发总额", "To pay")}</div>
          <div className="text-base font-semibold tabular-nums text-amber-700 sm:text-lg">{fmt(total("Pending"))}</div>
        </div>
        <div className="rounded-lg bg-gray-50 px-3 py-2.5 sm:px-4">
          <div className="text-xs text-gray-500">{t("等入住/押金", "Waiting")}</div>
          <div className="text-base font-semibold tabular-nums text-gray-700 sm:text-lg">{fmt(total("Waiting"))}</div>
        </div>
        <div className="rounded-lg bg-green-50 px-3 py-2.5 sm:px-4">
          <div className="text-xs text-gray-500">{t("已发总额", "Paid")}</div>
          <div className="text-base font-semibold tabular-nums text-green-700 sm:text-lg">{fmt(total("Paid"))}</div>
        </div>
      </div>

      <div className="mb-2 text-xs text-gray-500">
        {filtered.length === items.length
          ? t(`共 ${items.length} 笔`, `${items.length} total`)
          : t(`共 ${filtered.length} 笔 (全部 ${items.length} 笔中)`, `${filtered.length} shown (of ${items.length} total)`)}
      </div>

      {canAct && selectedIds.size > 0 && (
        <div className="mb-3.5 flex flex-wrap items-center gap-2.5 rounded-lg bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
          <span className="font-semibold">{t(`已选 ${selectedIds.size} 笔`, `${selectedIds.size} selected`)}</span>
          <button
            onClick={() => setBulkConfirmOpen(true)}
            className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
          >
            💰 {t("批量发放", "Pay Selected")}
          </button>
          <button
            onClick={() => setSelectedIds(new Set())}
            className="rounded-md bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-200"
          >
            {t("取消选择", "Clear Selection")}
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="py-8 text-center text-gray-400">{t("没有符合条件的记录", "No records match your filters")}</div>
      ) : (
        <>
          {/* Phone: one card per commission. */}
          <ul className="space-y-2 md:hidden">
            {filtered.map((c) => {
              const canPay = canAct && c.commStatus === "Pending";
              return (
                <li key={c.contractCode} className="rounded-2xl bg-gray-50 p-3">
                  <div className="flex items-start gap-2.5">
                    {canPay && (
                      <input
                        type="checkbox"
                        aria-label={t(`选 ${c.contractCode}`, `Select ${c.contractCode}`)}
                        checked={selectedIds.has(c.contractCode)}
                        onChange={() => toggleSelected(c.contractCode)}
                        className="mt-1 h-5 w-5 shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <Link href={`/contracts/${c.contractCode}`} className="min-w-0 truncate text-sm">
                          <b className="font-semibold text-brand">{c.roomCode}</b> <RoomRef roomCode={c.roomCode} /> <span className="text-gray-700">{c.tenantName}</span>
                        </Link>
                        <span className="shrink-0 font-semibold tabular-nums text-gray-900">{fmt(c.commAmount)}</span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-gray-500">
                        {c.contractCode} · {c.agentName}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {statusPill(c)}
                        <span className="text-xs text-gray-500">
                          {c.commStatus === "Paid" ? t(`${fmtDate(c.commPaidAt)} 发的`, `paid ${fmtDate(c.commPaidAt)}`) : howWorkedOut(c)}
                        </span>
                      </div>
                      {c.commStatus === "Waiting" && (
                        <div className="mt-1 text-xs text-gray-600">{t(`还差：${stillNeeds(c)}`, `Still needs: ${stillNeeds(c)}`)}</div>
                      )}
                    </div>
                  </div>
                  {canAct && c.commStatus !== "Paid" && (
                    <div className="mt-2.5 flex justify-end gap-2">
                      {canPay && (
                        <button
                          type="button"
                          onClick={() => setPaying(c)}
                          className="flex-1 rounded-xl bg-amber-500 py-2 text-sm font-semibold text-white hover:bg-amber-600"
                        >
                          💰 {t("发放", "Pay")}
                        </button>
                      )}
                      <button type="button" onClick={() => startEdit(c)} className={editBtn}>
                        {t("改金额", "Change")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {/* Computer: the table. */}
          <div className="hidden max-h-[65vh] overflow-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-left text-gray-600">
                  {canAct && (
                    <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">
                      <input
                        type="checkbox"
                        aria-label={t("全选待发", "Select all to pay")}
                        checked={payable.length > 0 && payable.every((c) => selectedIds.has(c.contractCode))}
                        onChange={(e) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) payable.forEach((c) => next.add(c.contractCode));
                            else payable.forEach((c) => next.delete(c.contractCode));
                            return next;
                          });
                        }}
                      />
                    </th>
                  )}
                  <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("合同", "Contract")}</th>
                  <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">Agent</th>
                  <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("金额", "Amount")}</th>
                  <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("状态", "Status")}</th>
                  <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("发放日期", "Paid Date")}</th>
                  {canAct && <th className="sticky top-0 z-10 bg-gray-50 px-2.5 py-1.5 font-semibold">{t("操作", "Actions")}</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const canPay = c.commStatus === "Pending";
                  return (
                    <tr key={c.contractCode} className="border-b border-gray-100 align-top">
                      {canAct && (
                        <td className="px-2.5 py-1.5">
                          {canPay && (
                            <input
                              type="checkbox"
                              aria-label={t(`选 ${c.contractCode}`, `Select ${c.contractCode}`)}
                              checked={selectedIds.has(c.contractCode)}
                              onChange={() => toggleSelected(c.contractCode)}
                            />
                          )}
                        </td>
                      )}
                      <td className="px-2.5 py-1.5">
                        <Link href={`/contracts/${c.contractCode}`} className="text-brand hover:underline">
                          {c.contractCode}
                        </Link>
                        <div className="text-xs text-gray-500">
                          {c.roomCode} <RoomRef roomCode={c.roomCode} /> · {c.tenantName}
                        </div>
                      </td>
                      <td className="px-2.5 py-1.5">{c.agentName}</td>
                      <td className="px-2.5 py-1.5">
                        <div className="font-semibold tabular-nums">{fmt(c.commAmount)}</div>
                        {c.commStatus !== "Paid" && <div className="text-xs text-gray-500">{howWorkedOut(c)}</div>}
                      </td>
                      <td className="px-2.5 py-1.5">
                        {statusPill(c)}
                        {c.commStatus === "Waiting" && <div className="mt-1 text-xs text-gray-600">{stillNeeds(c)}</div>}
                      </td>
                      <td className="px-2.5 py-1.5 text-gray-600">{fmtDate(c.commPaidAt)}</td>
                      {canAct && (
                        <td className="whitespace-nowrap px-2.5 py-1.5">
                          {canPay && (
                            <button
                              onClick={() => setPaying(c)}
                              className="mr-1.5 rounded-md bg-amber-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-600"
                            >
                              💰 {t("发放", "Pay")}
                            </button>
                          )}
                          {c.commStatus !== "Paid" && (
                            <button
                              onClick={() => startEdit(c)}
                              className="rounded-md bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-200"
                            >
                              {t("改金额", "Change")}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <ConfirmDialog
        open={!!paying}
        title={t("发放佣金", "Pay Commission")}
        message={t(
          `确定要发放 ${paying?.agentName} 的佣金 ${paying ? fmt(paying.commAmount) : ""} (合同 ${paying?.contractCode}) 吗？会自动记一笔支出，发放后金额不能再改。`,
          `Pay ${paying?.agentName}'s commission ${paying ? fmt(paying.commAmount) : ""} (contract ${paying?.contractCode})? This books a matching Expense automatically, and the amount can't be changed afterward.`
        )}
        confirmLabel={paySaving ? t("处理中...", "Processing...") : t("确定发放", "Confirm Pay")}
        onConfirm={confirmPayOne}
        onCancel={() => setPaying(null)}
      />

      <ConfirmDialog
        open={!!editing}
        title={t("改佣金金额", "Change commission")}
        message={
          editing && (
            <div className="space-y-2.5">
              <p>
                {editing.roomCode} <RoomRef roomCode={editing.roomCode} /> {editing.tenantName} · {editing.agentName}
              </p>
              <div>
                <label className="mb-1 block text-xs text-gray-500">{t("佣金金额 RM", "Commission RM")}</label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  placeholder={editing.autoAmount !== null ? t(`自动 ${fmt(editing.autoAmount)}`, `Auto ${fmt(editing.autoAmount)}`) : ""}
                  className="input w-full"
                  autoFocus
                />
              </div>
              <p className="text-xs text-gray-500">
                {editing.autoAmount !== null
                  ? t(`留空 = 用回自动算的 ${fmt(editing.autoAmount)}；填 0 = 这张不发佣金。`, `Blank = back to the automatic ${fmt(editing.autoAmount)}; 0 = no commission on this one.`)
                  : t("留空或填 0 = 这张不发佣金。", "Blank or 0 = no commission on this one.")}
              </p>
            </div>
          )
        }
        confirmLabel={editSaving ? t("保存中...", "Saving...") : t("保存", "Save")}
        onConfirm={saveEdit}
        onCancel={() => setEditing(null)}
      />

      <ConfirmDialog
        open={bulkConfirmOpen}
        title={t("批量发放佣金", "Pay Selected Commissions")}
        message={t(
          `确定要发放这 ${selectedIds.size} 笔佣金吗？会各自记一笔支出，发放后金额不能再改。`,
          `Pay these ${selectedIds.size} commissions? Each books its own matching Expense, and amounts can't be changed afterward.`
        )}
        confirmLabel={paySaving ? t("处理中...", "Processing...") : t("确定发放", "Confirm Pay")}
        onConfirm={confirmBulkPay}
        onCancel={() => setBulkConfirmOpen(false)}
      />
    </div>
  );
}
