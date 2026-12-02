"use client";
import { useState } from "react";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { IconCheck } from "@/components/icons";
import { COMPANY_GROUP, pickOf } from "@/components/UnitRoomSelect";
import ClaimItemFields, { draftBody, draftProblem, newDraft, useDupeLine, type ClaimDraft, type ClaimUnit, type SameAs } from "./ClaimItemFields";

export interface EditableClaim {
  claimCode: string;
  status: string;
  propertyCode: string | null;
  roomCode: string | null;
  category: string;
  customLabel: string | null;
  amount: number;
  expenseDate: string;
  notes: string | null;
  receipts: string[];
  merchant: string | null;
  receiptNo: string | null;
  rejectReason: string | null;
  can: { editNeedsReason: boolean };
}

/**
 * 修改报销 (docs/RULES.md 第 17 条): the submitter while 待审批 / 退回修改 (a returned claim goes back
 * to 待审批 under the same code), a shareholder any time — with a reason once it's approved. An
 * approved claim whose amount changes goes back to 待审批. The old values stay in its history.
 */
export default function EditClaimSheet({
  claim,
  units,
  onClose,
  onSaved,
}: {
  claim: EditableClaim;
  units: ClaimUnit[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLanguage();
  const toast = useToast();
  const dupeLine = useDupeLine();
  const [d, setD] = useState<ClaimDraft>(() => ({
    ...newDraft(),
    photos: claim.receipts,
    amount: claim.amount.toFixed(2),
    date: claim.expenseDate.slice(0, 10),
    merchant: claim.merchant ?? "",
    receiptNo: claim.receiptNo ?? "",
    category: claim.category,
    customLabel: claim.customLabel ?? "",
    notes: claim.notes ?? "",
    pick: claim.propertyCode ? pickOf(units, claim.propertyCode, claim.roomCode ?? "") : { group: COMPANY_GROUP, unit: "", room: "" },
    // Already read when it was claimed: don't read (or overwrite) again unless photos change.
    readFor: claim.receipts.join("|"),
    touched: ["amount", "date", "merchant", "receiptNo", "category", "customLabel", "notes"],
    pickedByHand: true,
  }));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dupes, setDupes] = useState<SameAs[] | null>(null);
  const resubmit = claim.status === "RETURNED";

  async function save(allowDuplicate = false) {
    const p = draftProblem(d, t);
    if (p) return toast.warning(p);
    if (claim.can.editNeedsReason && !reason.trim()) return toast.warning(t("请写修改原因", "Please give a reason"));
    setSaving(true);
    try {
      const res = await fetch(`/api/claims/${claim.claimCode}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "edit", ...draftBody(d), reason: reason.trim(), allowDuplicate }),
      });
      const data = await res.json();
      if (res.status === 409 && data.sameAs) return setDupes(data.sameAs);
      if (!data.success) return toast.danger(data.message);
      toast.success(data.message);
      onSaved();
    } catch {
      toast.danger(t("网络不稳，请再试一次", "Connection dropped — please try again"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Sheet
        open
        onClose={() => !saving && onClose()}
        title={resubmit ? t(`修改后重新提交 ${claim.claimCode}`, `Fix and resend ${claim.claimCode}`) : t(`修改报销 ${claim.claimCode}`, `Edit claim ${claim.claimCode}`)}
        tall
        footer={
          <button type="button" onClick={() => save()} disabled={saving || busy} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
            <IconCheck size={18} />
            {saving ? t("保存中…", "Saving…") : resubmit ? t("重新提交", "Resend") : t("保存修改", "Save changes")}
          </button>
        }
      >
        <div className="space-y-4">
          {resubmit && claim.rejectReason && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
              {t("退回原因：", "Returned because: ")}
              <b>{claim.rejectReason}</b>
            </p>
          )}
          {claim.status === "APPROVED" && (
            <p className="rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-800">
              {t("已批准：改金额会回到待审批（要重新批）；改其他资料，支出和 P&L 会跟着改。", "Approved: changing the amount sends it back for approval; other changes update the expense and P&L.")}
            </p>
          )}
          {claim.status === "PAID" && (
            <p className="rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-800">
              {t("已付款：改了之后支出和 P&L 会跟着改；已经转的钱不会变，多付或少付请自己处理。", "Paid: the expense and P&L follow the change; money already transferred doesn't change.")}
            </p>
          )}
          <ClaimItemFields value={d} onChange={(fn) => setD(fn)} units={units} canRead onBusy={setBusy} />
          {claim.can.editNeedsReason && (
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">{t("修改原因（必填，会记在记录里）", "Reason (required, kept in the history)")}</span>
              <textarea className="input" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
        </div>
      </Sheet>
      <ConfirmDialog
        open={!!dupes}
        title={t("这张单据好像已经报过", "Already claimed?")}
        message={
          <span className="block space-y-1">
            {dupes?.map((c) => (
              <span key={c.claimCode} className="block">
                {dupeLine(c)}
              </span>
            ))}
          </span>
        }
        confirmLabel={t("还是保存", "Save anyway")}
        onConfirm={() => {
          setDupes(null);
          save(true);
        }}
        onCancel={() => setDupes(null)}
      />
    </>
  );
}
