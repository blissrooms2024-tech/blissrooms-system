"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { useT } from "@/components/LanguageProvider";
import ConfirmDialog from "@/components/ConfirmDialog";
import Sheet from "@/components/Sheet";
import {
  IconAlert,
  IconCheck,
  IconChevronRight,
  IconContract,
  IconDoorIn,
  IconDots,
  IconFolder,
  IconIdCard,
  IconLock,
  IconPen,
  IconRefresh,
  IconSignature,
  IconTrash,
  IconUpload,
  IconWallet,
  IconX,
} from "@/components/icons";
import { fmtMoney } from "@/lib/format";
import { FORFEIT_FROM_STATUSES, type ForfeitPlan } from "@/lib/forfeit";
import { plainLabel, type NavIcon } from "@/components/navMeta";
import EditContractModal from "./EditContractModal";
import SignatureModal from "./SignatureModal";
import ICUploadModal from "./ICUploadModal";
import MoveFormModal from "./MoveFormModal";
import PaymentModal from "./PaymentModal";
import ContractPdfModal from "./ContractPdfModal";
import RenewContractModal from "./RenewContractModal";

/** What 「取消 + 没收 Booking」 would do (GET /api/contracts/[id]/forfeit-booking). */
type ForfeitPreview =
  | { success: false; message: string }
  | ({ success: true; agentName: string; notify: { tenant: string | null; agent: string | null } } & Omit<ForfeitPlan, never>);

export interface ActionableContract {
  contractCode: string;
  tenantName: string;
  agentName: string;
  agentId: string;
  totalOutstanding: number;
  status: string;
  agentSignature: string | null;
  tenantSignature: string | null;
  renewedFromContractId?: string | null;
  _rentEscalated?: boolean;
}

const ITEM_ICONS: Record<string, NavIcon> = {
  pay: IconWallet,
  sign: IconSignature,
  submit: IconUpload,
  approve: IconCheck,
  agreement: IconContract,
  renew: IconRefresh,
  terminate: IconLock,
  forfeit: IconX,
  ic: IconIdCard,
  pdf: IconFolder,
  movein: IconDoorIn,
  edit: IconPen,
  warning: IconAlert,
  delete: IconTrash,
};

// Shared by the list row (compact: a couple of quick buttons + "更多" dropdown for the rest),
// the phone contract card (card: the same split, with the rest in a bottom sheet) and the
// contract detail page (full: one drop-down list of every action plus a 确定 button, so nothing
// — least of all 删除 or 终止 — runs from a single stray tap).
export default function ContractActions({
  contract: c,
  role,
  userId,
  onChanged,
  variant = "compact",
  extra,
}: {
  contract: ActionableContract;
  role: string;
  /** Who is looking — an Admin whose account also has the Agent identity signs their own contracts. */
  userId?: string;
  onChanged: () => void;
  variant?: "compact" | "full" | "card";
  /** card only: shown just before the ⋯ button (e.g. a WhatsApp shortcut). */
  extra?: ReactNode;
}) {
  const toast = useToast();
  const t = useT();
  const router = useRouter();
  /** full only: the action picked in the drop-down, run when 确定 is pressed. */
  const [choice, setChoice] = useState("");
  const [editing, setEditing] = useState(false);
  const [signing, setSigning] = useState(false);
  const [icUploading, setIcUploading] = useState(false);
  const [moveForm, setMoveForm] = useState(false);
  const [paying, setPaying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // null while the can-delete check hasn't resolved yet, so the dialog can briefly start with
  // the plain message before possibly switching to the force-delete (password) view.
  const [deleteCanDelete, setDeleteCanDelete] = useState<boolean | null>(null);
  const [deleteReason, setDeleteReason] = useState<string | null>(null);
  const [forceDeletePassword, setForceDeletePassword] = useState("");
  const [forceDeleteSaving, setForceDeleteSaving] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [terminating, setTerminating] = useState(false);
  const [terminateReason, setTerminateReason] = useState("");
  // 取消 + 没收 Booking: what it would do (asked from the server before anything happens).
  const [forfeiting, setForfeiting] = useState(false);
  const [forfeitInfo, setForfeitInfo] = useState<ForfeitPreview | null>(null);
  const [forfeitReason, setForfeitReason] = useState("");
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);

  function openMenu() {
    const rect = moreBtnRef.current?.getBoundingClientRect();
    if (rect) {
      // Each item is ~30px tall (py-1.5 + text) plus the 4px gaps between them and the
      // container's own padding — estimated so a row near the bottom of the screen flips the
      // menu upward instead of rendering items (often the last one, e.g. Delete) below the
      // viewport where they can't be seen or clicked at all.
      const estimatedHeight = secondaryItems.length * 30 + (secondaryItems.length - 1) * 4 + 12;
      const fitsBelow = rect.bottom + 4 + estimatedHeight <= window.innerHeight;
      const top = fitsBelow ? rect.bottom + 4 : Math.max(rect.top - estimatedHeight - 4, 8);
      setMenuPos({ top, left: Math.max(rect.right - 160, 8) });
    }
    setMenuOpen(true);
  }

  // Close the dropdown on scroll (the table body scrolls horizontally, the page scrolls
  // vertically) so it never sits over the wrong row once its anchor button has moved.
  useEffect(() => {
    // The card's ⋯ opens a bottom sheet instead, which has its own scrolling list.
    if (!menuOpen || variant === "card") return;
    const close = () => setMenuOpen(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [menuOpen, variant]);

  async function doAction(fn: "submit" | "approve") {
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}/${fn}`, { method: "POST" });
      const data = await res.json();
      if (data.success) toast.success(data.message);
      else toast.danger(data.message || t("出错，请稍后再试", "Something went wrong — please try again later"));
      onChanged();
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
    }
  }

  async function startDelete() {
    setForceDeletePassword("");
    // Resolve which version of the dialog to show BEFORE opening it — opening immediately and
    // then swapping its content once this resolves looked like the dialog was acting on its
    // own, jumping to the password view with no click in between.
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}/can-delete`);
      const data = await res.json();
      if (data.success) {
        setDeleteCanDelete(data.canDelete);
        setDeleteReason(data.reason);
      } else {
        setDeleteCanDelete(true); // fall back to a plain delete attempt if the check itself fails
        setDeleteReason(null);
      }
    } catch {
      setDeleteCanDelete(true);
      setDeleteReason(null);
    }
    setDeleting(true);
  }

  async function confirmDelete() {
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) {
        setDeleting(false);
        toast.success(data.message);
        onChanged();
      } else if (data.code === "HAS_RELATED_RECORDS") {
        // The pre-check said this was clear but the delete itself still hit related records
        // (a race — something was added in between) — fall into the same force-delete view
        // instead of a separate popup.
        setDeleteCanDelete(false);
        setDeleteReason(data.message);
      } else {
        toast.danger(data.message || t("出错，请稍后再试", "Something went wrong — please try again later"));
      }
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
    }
  }

  async function forceDelete() {
    if (!forceDeletePassword) {
      toast.warning(t("请输入密码", "Please enter your password"));
      return;
    }
    setForceDeleteSaving(true);
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}/force-delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: forceDeletePassword }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setDeleting(false);
        setForceDeletePassword("");
        setDeleteCanDelete(null);
        setDeleteReason(null);
        onChanged();
      } else {
        toast.danger(data.message || t("出错，请稍后再试", "Something went wrong — please try again later"));
      }
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
    } finally {
      setForceDeleteSaving(false);
    }
  }

  async function confirmTerminate() {
    setTerminating(false);
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}/terminate-arrears`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: terminateReason }),
      });
      const data = await res.json();
      if (data.success) toast.success(data.message);
      else toast.danger(data.message || t("出错，请稍后再试", "Something went wrong — please try again later"));
      setTerminateReason("");
      onChanged();
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
    }
  }

  async function startForfeit() {
    setForfeitInfo(null);
    setForfeiting(true);
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}/forfeit-booking`);
      setForfeitInfo(await res.json());
    } catch {
      setForfeitInfo({ success: false, message: t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again") });
    }
  }

  async function confirmForfeit() {
    const info = forfeitInfo;
    setForfeiting(false);
    if (!info?.success || !info.ok) return;
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}/forfeit-booking`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: forfeitReason }),
      });
      const data = await res.json();
      if (data.success) toast.success(data.message);
      else toast.danger(data.message || t("出错，请稍后再试", "Something went wrong — please try again later"));
      setForfeitReason("");
      onChanged();
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
    }
  }

  const notClosed = c.status !== "TERMINATED" && c.status !== "MOVED_OUT" && c.status !== "RENEWED";

  type Item = { key: string; label: string; color: string; onClick?: () => void; href?: string; primary?: boolean };
  const items: Item[] = [];

  if (role === "ADMIN" || role === "AGENT") {
    items.push({ key: "pay", label: `💰 ${t("收款", "Payments")}`, color: "bg-amber-500", onClick: () => setPaying(true), primary: true });
  }
  // status === "ACTIVE" is deliberately excluded here: under the normal sign flow, ACTIVE
  // only happens once both signatures already exist, so an ACTIVE contract with no
  // agentSignature is a legacy-imported one (signed on paper before import) — it doesn't
  // need a digital signature, only a fresh renewal contract would go through PENDING_SIGN.
  // The contract's own agent signs — an Agent, or an Admin whose account also has the Agent identity.
  if ((role === "AGENT" || (!!userId && c.agentId === userId)) && !c.agentSignature && c.status === "PENDING_SIGN") {
    items.push({ key: "sign", label: `✍️ ${t("签名", "Sign")}`, color: "bg-pink-600", onClick: () => setSigning(true), primary: true });
  }
  if ((role === "AGENT" || role === "ADMIN") && c.status === "DRAFT") {
    items.push({ key: "submit", label: `📤 ${t("提交", "Submit")}`, color: "bg-brand", onClick: () => doAction("submit"), primary: true });
  }
  if (role === "ADMIN" && c.status === "PENDING_APPROVE") {
    items.push({ key: "approve", label: `✅ ${t("批准", "Approve")}`, color: "bg-green-700", onClick: () => doAction("approve"), primary: true });
  }
  if (role === "ADMIN" && c.status === "ACTIVE") {
    items.push({ key: "renew", label: `🔄 ${t("续约", "Renew")}`, color: "bg-fuchsia-600", onClick: () => setRenewing(true), primary: true });
  }
  if (role === "ADMIN" && c.status === "ACTIVE") {
    items.push({
      key: "terminate",
      label: `🔒 ${t("终止+没收押金", "Terminate + Forfeit Deposit")}`,
      color: "bg-red-800",
      onClick: () => setTerminating(true),
      primary: c._rentEscalated,
    });
  }
  // The tenant cancels before moving in: keep the booking, agent gets half a month (docs/RULES.md 第 5、6 条).
  if (role === "ADMIN" && FORFEIT_FROM_STATUSES.includes(c.status)) {
    items.push({ key: "forfeit", label: `🚫 ${t("取消 + 没收 Booking", "Cancel + Forfeit Booking")}`, color: "bg-rose-700", onClick: startForfeit });
  }
  if (role === "ADMIN") {
    items.push({ key: "ic", label: `🪪 ${t("查看IC", "View IC")}`, color: "bg-violet-600", onClick: () => setIcUploading(true) });
    items.push({ key: "pdf", label: `📎 ${t("旧合同 PDF", "Legacy Contract PDF")}`, color: "bg-teal-600", onClick: () => setUploadingPdf(true) });
  }
  if (role === "ADMIN" && c.status === "ACTIVE" && !c.renewedFromContractId) {
    items.push({ key: "movein", label: "📋 Move-in", color: "bg-cyan-600", onClick: () => setMoveForm(true) });
  }
  if (role === "ADMIN" && notClosed) {
    items.push({ key: "edit", label: `✏️ ${t("编辑", "Edit")}`, color: "bg-brand", onClick: () => setEditing(true) });
  }
  if (role === "ADMIN") {
    items.push({ key: "warning", label: `⚠️ ${t("警告信", "Warning Letter")}`, color: "bg-orange-600", href: `/contracts/${c.contractCode}/warning-letter` });
    items.push({ key: "delete", label: `🗑️ ${t("删除", "Delete")}`, color: "bg-red-600", onClick: () => startDelete() });
  }

  const primaryItems = items.filter((i) => i.primary);
  const secondaryItems = items.filter((i) => !i.primary);

  const agreementLink = (
    <Link
      href={`/agreement/${c.contractCode}`}
      className="flex items-center gap-1 rounded-md bg-gray-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-gray-600"
    >
      📄 {t("合同", "Contract")}
    </Link>
  );

  const modals = (
    <>
      {editing && (
        <EditContractModal contractCode={c.contractCode} onClose={() => setEditing(false)} onSaved={onChanged} />
      )}
      {signing && (
        <SignatureModal contractCode={c.contractCode} who="agent" onClose={() => setSigning(false)} onSigned={onChanged} />
      )}
      {icUploading && (
        <ICUploadModal contractCode={c.contractCode} readOnly onClose={() => setIcUploading(false)} onUploaded={onChanged} />
      )}
      {uploadingPdf && (
        <ContractPdfModal contractCode={c.contractCode} onClose={() => setUploadingPdf(false)} onUploaded={onChanged} />
      )}
      {moveForm && (
        <MoveFormModal
          contractCode={c.contractCode}
          type="MoveIn"
          onClose={() => setMoveForm(false)}
          onSubmitted={onChanged}
        />
      )}
      {paying && (
        <PaymentModal
          contractCode={c.contractCode}
          tenantName={c.tenantName}
          role={role}
          onClose={() => setPaying(false)}
          onChanged={onChanged}
        />
      )}
      {renewing && (
        <RenewContractModal contractCode={c.contractCode} onClose={() => setRenewing(false)} onRenewed={onChanged} />
      )}
      <ConfirmDialog
        open={deleting}
        danger
        title={deleteCanDelete === false ? t("🔒 强制删除", "🔒 Force Delete") : t("删除合同", "Delete Contract")}
        message={
          deleteCanDelete === false ? (
            <div className="space-y-2.5">
              <p>
                {t(
                  `${deleteReason}。强制删除会把这些记录全部一起永久删除，无法恢复。请输入你自己的登入密码确认：`,
                  `${deleteReason}. Force deleting will permanently delete all of those along with it — there is no undo. Enter your own login password to confirm:`
                )}
              </p>
              <input
                type="password"
                className="input w-full"
                placeholder={t("你的登入密码", "Your login password")}
                value={forceDeletePassword}
                onChange={(e) => setForceDeletePassword(e.target.value)}
                autoComplete="new-password"
                autoFocus
              />
            </div>
          ) : (
            t(
              `确定删除合同 ${c.contractCode}？房间会放回空房，这个操作不能撤销。`,
              `Delete contract ${c.contractCode}? The room will be set back to vacant — this action cannot be undone.`
            )
          )
        }
        confirmLabel={
          deleteCanDelete === false
            ? forceDeleteSaving
              ? t("删除中...", "Deleting...")
              : t("确定强制删除", "Confirm Force Delete")
            : t("确定删除", "Confirm Delete")
        }
        onConfirm={deleteCanDelete === false ? forceDelete : confirmDelete}
        onCancel={() => {
          setDeleting(false);
          setForceDeletePassword("");
          setDeleteCanDelete(null);
          setDeleteReason(null);
        }}
      />
      <ConfirmDialog
        open={terminating}
        danger
        message={
          <div className="space-y-2.5">
            <p>
              {t(
                `确定终止合同 ${c.contractCode}（${c.tenantName}）？押金会标记没收，房间放回空房，这个操作不能撤销。`,
                `Terminate contract ${c.contractCode} (${c.tenantName})? The deposit will be marked forfeited and the room set back to vacant — this action cannot be undone.`
              )}
            </p>
            <div>
              <label className="mb-1 block text-xs text-gray-500">{t("原因 (选填)", "Reason (optional)")}</label>
              <input
                value={terminateReason}
                onChange={(e) => setTerminateReason(e.target.value)}
                placeholder={t("例如: 租客失联/跑了", "e.g. Tenant has gone missing / absconded")}
                className="input w-full text-sm"
              />
            </div>
          </div>
        }
        confirmLabel={t("确定终止+没收押金", "Confirm Terminate + Forfeit Deposit")}
        onConfirm={confirmTerminate}
        onCancel={() => {
          setTerminating(false);
          setTerminateReason("");
        }}
      />
      <ConfirmDialog
        open={forfeiting}
        danger={!!forfeitInfo?.success && forfeitInfo.ok}
        title={t("取消 + 没收 Booking", "Cancel + forfeit booking")}
        message={
          !forfeitInfo ? (
            <p>{t("检查中...", "Checking...")}</p>
          ) : !forfeitInfo.success ? (
            <p className="text-red-600">{forfeitInfo.message}</p>
          ) : (
            <div className="space-y-2.5">
              <p>{t(`租客取消 ${c.contractCode}（${c.tenantName}）：`, `Tenant cancels ${c.contractCode} (${c.tenantName}):`)}</p>
              {forfeitInfo.ok ? (
                <>
                  <ul className="list-disc space-y-1 pl-4 text-sm">
                    <li>{t(`已经收到 ${fmtMoney(forfeitInfo.received)} → 没收，不退`, `${fmtMoney(forfeitInfo.received)} received → kept, not refunded`)}</li>
                    {forfeitInfo.cancel.count > 0 && (
                      <li>
                        {t(
                          `${forfeitInfo.cancel.count} 张没付的账单（${fmtMoney(forfeitInfo.cancel.amount)}）取消，租客不用再付`,
                          `${forfeitInfo.cancel.count} unpaid bill(s) (${fmtMoney(forfeitInfo.cancel.amount)}) cancelled — nothing more to pay`
                        )}
                      </li>
                    )}
                    <li>{t("合同结束，房间放回空房", "Contract ends, room goes back to vacant")}</li>
                    <li className="font-medium">
                      {!forfeitInfo.commission
                        ? t("这张合同没有 Agent 佣金", "No agent commission on this contract")
                        : forfeitInfo.commission.paid
                          ? t(`Agent 佣金之前已经发了（${fmtMoney(forfeitInfo.commission.amount)}）`, `Agent commission already paid (${fmtMoney(forfeitInfo.commission.amount)})`)
                          : forfeitInfo.commission.typed
                            ? t(
                                `Agent ${forfeitInfo.agentName} 佣金 ${fmtMoney(forfeitInfo.commission.amount)}（之前手动填的金额，要改请到「Agent 佣金」页）`,
                                `Agent ${forfeitInfo.agentName}: ${fmtMoney(forfeitInfo.commission.amount)} commission (set by hand earlier — change it on the Agent Commission page)`
                              )
                            : t(
                                `Agent ${forfeitInfo.agentName} 佣金 ${fmtMoney(forfeitInfo.commission.amount)}（半个月租金：房租 + 车位），马上「待发」`,
                                `Agent ${forfeitInfo.agentName}: ${fmtMoney(forfeitInfo.commission.amount)} commission (half a month's rent incl. carpark), payable now`
                              )}
                    </li>
                    <li>
                      {forfeitInfo.notify.tenant || forfeitInfo.notify.agent
                        ? t(
                            `寄正式通知（email）给${[forfeitInfo.notify.tenant && `租客 ${forfeitInfo.notify.tenant}`, forfeitInfo.notify.agent && `Agent ${forfeitInfo.notify.agent}`].filter(Boolean).join("、")}`,
                            `Formal notice emailed to ${[forfeitInfo.notify.tenant && `the tenant (${forfeitInfo.notify.tenant})`, forfeitInfo.notify.agent && `the agent (${forfeitInfo.notify.agent})`].filter(Boolean).join(" and ")}`
                          )
                        : t("没有 email 可以寄通知", "No email address to send the notice to")}
                    </li>
                  </ul>
                  <div>
                    <label className="mb-1 block text-xs text-gray-500">{t("原因 (选填)", "Reason (optional)")}</label>
                    <input
                      value={forfeitReason}
                      onChange={(e) => setForfeitReason(e.target.value)}
                      placeholder={t("例如: 租客临时不搬进来", "e.g. Tenant decided not to move in")}
                      className="input w-full text-sm"
                    />
                  </div>
                  <p className="text-xs text-gray-500">{t("按错了可以在活动记录「恢复」，但已经寄出的 email 收不回来。", "Pressed by mistake? Put it back from the activity log (Restore) — emails already sent can't be taken back.")}</p>
                </>
              ) : (
                <p className="font-medium text-red-600">{forfeitInfo.why}</p>
              )}
            </div>
          )
        }
        confirmLabel={forfeitInfo?.success && forfeitInfo.ok ? t("确定取消 + 没收 Booking", "Cancel + forfeit booking") : t("知道了", "OK")}
        onConfirm={confirmForfeit}
        onCancel={() => {
          setForfeiting(false);
          setForfeitReason("");
        }}
      />
    </>
  );

  if (variant === "card") {
    // Compact, so a phone screen shows several contracts: only 收款 and the one-off steps
    // (approve, sign, submit, terminate) sit on the card; viewing the agreement and 续约 — once
    // a year per contract — live under ⋯ with the rest.
    const onCard = primaryItems.filter((i) => i.key !== "renew");
    const inMenu: Item[] = [
      { key: "agreement", label: `📄 ${t("看合同", "View agreement")}`, color: "", href: `/agreement/${c.contractCode}` },
      ...primaryItems.filter((i) => i.key === "renew"),
      ...secondaryItems,
    ];
    const btn = "flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[12px] font-semibold";
    return (
      <>
        <div className="flex items-center gap-1.5">
          {onCard.map((i) => {
            const Icon = ITEM_ICONS[i.key] ?? IconCheck;
            // 收款 sits on every card, so it stays quiet; the one-off steps catch the eye.
            const tone = i.key === "pay" ? "bg-brand-light text-brand" : i.key === "terminate" ? "bg-rose-600 text-white" : "bg-brand text-white";
            return i.href ? (
              <Link key={i.key} href={i.href} className={`${btn} ${tone}`}>
                <Icon size={15} />
                {plainLabel(i.label)}
              </Link>
            ) : (
              <button key={i.key} type="button" onClick={i.onClick} className={`${btn} ${tone}`}>
                <Icon size={15} />
                {plainLabel(i.label)}
              </button>
            );
          })}
          {extra}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={t("更多操作", "More actions")}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200"
          >
            <IconDots size={18} />
          </button>
        </div>
        <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={`${c.contractCode} · ${c.tenantName}`}>
          <ul className="-mx-2">
            {inMenu.map((i) => {
              const Icon = ITEM_ICONS[i.key] ?? IconCheck;
              const danger = i.key === "delete" || i.key === "terminate";
              const body = (
                <>
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${danger ? "bg-rose-50 text-rose-600" : "bg-gray-100 text-gray-600"}`}>
                    <Icon size={18} />
                  </span>
                  <span className={`min-w-0 flex-1 text-sm ${danger ? "text-rose-600" : "text-gray-800"}`}>{plainLabel(i.label)}</span>
                  <IconChevronRight size={16} className="shrink-0 text-gray-300" />
                </>
              );
              const cls = "flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-gray-50";
              return (
                <li key={i.key}>
                  {i.href ? (
                    <Link href={i.href} onClick={() => setMenuOpen(false)} className={cls}>
                      {body}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        i.onClick!();
                      }}
                      className={cls}
                    >
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </Sheet>
        {modals}
      </>
    );
  }

  if (variant === "full") {
    const all: Item[] = [{ key: "agreement", label: `📄 ${t("看合同", "View agreement")}`, color: "", href: `/agreement/${c.contractCode}` }, ...items];
    const DOCUMENTS = ["ic", "pdf", "warning"];
    const CAREFUL = ["terminate", "forfeit", "delete"];
    const groups = [
      { label: t("常用", "Everyday"), list: all.filter((i) => !DOCUMENTS.includes(i.key) && !CAREFUL.includes(i.key)) },
      { label: t("文件", "Documents"), list: all.filter((i) => DOCUMENTS.includes(i.key)) },
      { label: t("⚠️ 要小心", "⚠️ Careful"), list: all.filter((i) => CAREFUL.includes(i.key)) },
    ].filter((g) => g.list.length > 0);
    const run = () => {
      const picked = all.find((i) => i.key === choice);
      // Back to "选择…" straight away, so closing a dialog never leaves an action armed.
      setChoice("");
      if (picked?.href) router.push(picked.href);
      else picked?.onClick?.();
    };
    return (
      <>
        <div className="flex gap-2">
          <select
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            aria-label={t("选择操作", "Choose an action")}
            className="input min-w-0 flex-1"
          >
            <option value="">{t("选择要做什么…", "Choose an action…")}</option>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.list.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button type="button" onClick={run} disabled={!choice} className="btn-primary shrink-0 px-5">
            {t("确定", "Go")}
          </button>
        </div>
        {modals}
      </>
    );
  }

  return (
    <div className="relative flex flex-wrap items-start gap-1.5">
      {agreementLink}
      {primaryItems.map((i) =>
        i.href ? (
          <ActionLink key={i.key} color={i.color} href={i.href}>
            {i.label}
          </ActionLink>
        ) : (
          <ActionBtn key={i.key} color={i.color} onClick={i.onClick!}>
            {i.label}
          </ActionBtn>
        )
      )}
      {secondaryItems.length > 0 && (
        <>
          <button
            ref={moreBtnRef}
            onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
            className="rounded-md bg-gray-200 px-2.5 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-300"
          >
            ⋯ {t("更多", "More")}
          </button>
          {menuOpen && menuPos && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
              <div
                style={{ top: menuPos.top, left: menuPos.left }}
                className="fixed z-50 flex max-h-[80vh] w-40 flex-col gap-1 overflow-y-auto rounded-lg bg-white p-1.5 shadow-lg ring-1 ring-black/5"
              >
                {secondaryItems.map((i) =>
                  i.href ? (
                    <Link
                      key={i.key}
                      href={i.href}
                      onClick={() => setMenuOpen(false)}
                      className="rounded-md px-2.5 py-1.5 text-left text-xs font-semibold text-gray-700 hover:bg-gray-100"
                    >
                      {i.label}
                    </Link>
                  ) : (
                    <button
                      key={i.key}
                      onClick={() => {
                        setMenuOpen(false);
                        i.onClick!();
                      }}
                      className="rounded-md px-2.5 py-1.5 text-left text-xs font-semibold text-gray-700 hover:bg-gray-100"
                    >
                      {i.label}
                    </button>
                  )
                )}
              </div>
            </>
          )}
        </>
      )}
      {modals}
    </div>
  );
}

function ActionBtn({
  children,
  color,
  onClick,
}: {
  children: React.ReactNode;
  color: string;
  onClick: () => void;
}) {
  return (
    <button onClick={onClick} className={`rounded-md ${color} px-2.5 py-1 text-xs font-semibold text-white`}>
      {children}
    </button>
  );
}

function ActionLink({ children, color, href }: { children: React.ReactNode; color: string; href: string }) {
  return (
    <Link href={href} className={`rounded-md ${color} px-2.5 py-1 text-xs font-semibold text-white`}>
      {children}
    </Link>
  );
}
