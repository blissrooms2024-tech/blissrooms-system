"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import Lightbox from "@/components/Lightbox";
import FilePicker from "@/components/FilePicker";
import Pill, { type PillTone } from "@/components/Pill";
import { CARD, PageNote, PageTitle, PillSwitch } from "@/components/PageUI";
import { UnitRef, useCodeText } from "@/components/RoomRef";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { expenseCategoryLabelLocale } from "@/lib/config";
import {
  canDeletePurchase,
  canEditPurchase,
  MAX_PURCHASE_RECEIPTS,
  overBudget,
  PURCHASE_CATEGORIES,
  PURCHASE_STATUS_LABELS,
  type PurchaseStatus,
} from "@/lib/purchases";
import { FileThumb, todayStr, uploadClaimFile } from "../claims/claimFiles";
import type { PurchaseView } from "@/lib/purchaseServer";

type Purchase = Omit<PurchaseView, "status"> & { status: PurchaseStatus };
type Unit = { propertyCode: string; name: string };
type OpenSetup = {
  setupCode: string;
  propertyCode: string;
  propertyName: string;
};
type Tab = "review" | "tobuy" | "bought" | "all";

const TONE: Record<PurchaseStatus, PillTone> = {
  PENDING: "amber",
  RETURNED: "rose",
  APPROVED: "blue",
  BOUGHT: "teal",
  REJECTED: "gray",
};

const ACTION_ZH: Record<string, string> = {
  submit: "提交",
  resubmit: "改好重新提交",
  edit: "修改",
  approve: "批准",
  return: "退回修改",
  reject: "拒绝",
  bought: "记录已买",
  unbuy: "撤销已买",
};

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return (await res
    .json()
    .catch(() => ({ success: false, message: "网络错误" }))) as {
    success: boolean;
    message: string;
  };
}

export default function PurchasesClient({
  me,
  role,
  openNew,
  setupCode,
}: {
  me: string;
  role: string;
  openNew: boolean;
  setupCode: string;
}) {
  const { t, locale } = useLanguage();
  const toast = useToast();
  const [list, setList] = useState<Purchase[] | null>(null);
  const [units, setUnits] = useState<Unit[]>([]);
  const [setups, setSetups] = useState<OpenSetup[]>([]);
  const [canApprove, setCanApprove] = useState(false);
  const [canBuy, setCanBuy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab | null>(null);
  const [form, setForm] = useState<{ editing: Purchase | null } | null>(
    openNew ? { editing: null } : null,
  );
  const [buying, setBuying] = useState<Purchase | null>(null);
  const [reasonFor, setReasonFor] = useState<{
    p: Purchase;
    kind: "return" | "reject";
  } | null>(null);
  const [confirm, setConfirm] = useState<{
    p: Purchase;
    kind: "approve" | "unbuy" | "delete";
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/purchases");
    const data = await res
      .json()
      .catch(() => ({ success: false, message: "网络错误" }));
    if (!data.success) {
      setError(data.message);
      return;
    }
    setList(data.purchases);
    setUnits(data.units);
    setSetups(data.setups);
    setCanApprove(data.canApprove);
    setCanBuy(data.canBuy);
    // Open on what this person has to do: Boss → 待审批, 采购员 → 待买.
    setTab(
      (cur) =>
        cur ??
        (data.canApprove &&
        data.purchases.some((p: Purchase) => p.status === "PENDING")
          ? "review"
          : data.canBuy
            ? "tobuy"
            : "all"),
    );
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set after the fetch resolves
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const l = list ?? [];
    return {
      review: l.filter((p) => p.status === "PENDING" || p.status === "RETURNED")
        .length,
      tobuy: l.filter((p) => p.status === "APPROVED").length,
      bought: l.filter((p) => p.status === "BOUGHT").length,
      all: l.length,
    };
  }, [list]);

  const shown = useMemo(() => {
    const l = list ?? [];
    if (tab === "review")
      return l.filter((p) => p.status === "PENDING" || p.status === "RETURNED");
    if (tab === "tobuy") return l.filter((p) => p.status === "APPROVED");
    if (tab === "bought") return l.filter((p) => p.status === "BOUGHT");
    return l;
  }, [list, tab]);

  async function act(p: Purchase, body: Record<string, unknown>) {
    setBusy(true);
    try {
      const data = await send(
        `/api/purchases/${p.purchaseCode}`,
        "PATCH",
        body,
      );
      if (data.success) {
        toast.success(data.message);
        await load();
        return true;
      }
      toast.danger(data.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function remove(p: Purchase) {
    setBusy(true);
    try {
      const data = await send(`/api/purchases/${p.purchaseCode}`, "DELETE");
      if (data.success) await load();
      else toast.danger(data.message);
    } finally {
      setBusy(false);
    }
  }

  const who = { sub: me, role };
  const place = (p: Purchase) =>
    p.propertyCode ? (
      <span className="inline-flex items-center gap-1">
        <UnitRef propertyCode={p.propertyCode} fallback />
      </span>
    ) : (
      t("公司", "Company")
    );

  return (
    <div className="space-y-4">
      <PageTitle
        title={t("采购", "Purchasing")}
        count={list?.length}
        subtitle={t(
          "先申请 → Boss 批准 → 用公司的钱买 → 上传单据，自动记支出。自己垫钱的请用「报销」。",
          "Ask → Boss approves → buy with company money → upload the receipt (books the expense). Paid yourself? Use Claims.",
        )}
        action={
          <button
            onClick={() => setForm({ editing: null })}
            className="btn-primary"
          >
            {t("申请采购", "New request")}
          </button>
        }
      />

      <PillSwitch
        value={tab}
        onChange={setTab}
        items={[
          {
            key: "review",
            label: `${t("待审批", "To approve")} ${counts.review}`,
          },
          { key: "tobuy", label: `${t("待买", "To buy")} ${counts.tobuy}` },
          { key: "bought", label: `${t("已买", "Bought")} ${counts.bought}` },
          { key: "all", label: `${t("全部", "All")} ${counts.all}` },
        ]}
      />

      {error ? (
        <PageNote tone="error">{error}</PageNote>
      ) : !list ? (
        <PageNote>{t("加载中…", "Loading…")}</PageNote>
      ) : !shown.length ? (
        <PageNote>{t("没有采购", "Nothing here")}</PageNote>
      ) : (
        <div className="space-y-3">
          {shown.map((p) => {
            const over =
              p.amount !== null ? overBudget(p.estAmount, p.amount) : 0;
            const mine = p.requestedById === me;
            const canEdit = canEditPurchase(who, p);
            const canDelete = canDeletePurchase(who, p);
            return (
              <div key={p.purchaseCode} className={CARD}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900">{p.title}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
                      <span>{p.purchaseCode}</span>
                      <span>·</span>
                      {place(p)}
                      {p.setupCode && (
                        <span>
                          · {t("新单位", "Setup")} {p.setupCode}
                        </span>
                      )}
                      <span>
                        · {expenseCategoryLabelLocale(p.category, null, locale)}
                      </span>
                    </p>
                  </div>
                  <Pill tone={TONE[p.status]}>
                    {t(
                      PURCHASE_STATUS_LABELS[p.status].zh,
                      PURCHASE_STATUS_LABELS[p.status].en,
                    )}
                  </Pill>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <p className="text-xs text-gray-500">
                      {t("预算", "Budget")}
                    </p>
                    <p className="font-semibold tabular-nums">
                      {fmtMoney(p.estAmount)}
                    </p>
                  </div>
                  {p.amount !== null ? (
                    <div>
                      <p className="text-xs text-gray-500">
                        {t("实付", "Paid")}
                      </p>
                      <p
                        className={`font-semibold tabular-nums ${over > 0 ? "text-rose-600" : ""}`}
                      >
                        {fmtMoney(p.amount)}
                        {over > 0 && (
                          <span className="ml-1 text-xs font-medium">
                            {t(
                              `超出 ${fmtMoney(over)}`,
                              `over by ${fmtMoney(over)}`,
                            )}
                          </span>
                        )}
                      </p>
                    </div>
                  ) : p.neededBy ? (
                    <div>
                      <p className="text-xs text-gray-500">
                        {t("需要日期", "Needed by")}
                      </p>
                      <p>{fmtDate(p.neededBy)}</p>
                    </div>
                  ) : null}
                </div>

                {p.details && (
                  <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700">
                    {p.details}
                  </p>
                )}

                {p.status === "BOUGHT" && (
                  <div className="mt-3 rounded-xl bg-gray-50 p-3 text-xs text-gray-600">
                    <p>
                      {fmtDate(p.purchaseDate)} ·{" "}
                      {p.merchant || t("没写店名", "no shop")}
                      {p.receiptNo && ` · #${p.receiptNo}`}
                      {p.paidFrom && ` · ${p.paidFrom}`} · {p.boughtByName}
                      {p.expenseCode &&
                        ` · ${t("支出", "Expense")} ${p.expenseCode}`}
                    </p>
                    {p.receipts.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {p.receipts.map((u) => (
                          <FileThumb key={u} url={u} onView={setView} />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {p.rejectReason &&
                  (p.status === "RETURNED" || p.status === "REJECTED") && (
                    <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      {t("原因", "Reason")}：{p.rejectReason}
                    </p>
                  )}

                <details className="mt-2 text-xs text-gray-500">
                  <summary className="cursor-pointer">
                    {t(
                      `${p.requestedByName} 申请`,
                      `Asked by ${p.requestedByName}`,
                    )}{" "}
                    · {fmtDateTime(p.createdAt)}
                  </summary>
                  <ul className="mt-1 space-y-0.5">
                    {p.history.map((h, i) => (
                      <li key={i}>
                        {fmtDateTime(h.at)} · {h.by} ·{" "}
                        {ACTION_ZH[h.action] ?? h.action}
                        {h.reason && `（${h.reason}）`}
                      </li>
                    ))}
                  </ul>
                </details>

                <div className="mt-3 flex flex-wrap gap-2">
                  {canApprove && p.status === "PENDING" && (
                    <>
                      <button
                        disabled={busy}
                        onClick={() => setConfirm({ p, kind: "approve" })}
                        className="btn-primary flex-1"
                      >
                        {t("批准", "Approve")}
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => setReasonFor({ p, kind: "return" })}
                        className="btn-soft"
                      >
                        {t("退回修改", "Return")}
                      </button>
                    </>
                  )}
                  {canApprove &&
                    (p.status === "PENDING" || p.status === "RETURNED") && (
                      <button
                        disabled={busy}
                        onClick={() => setReasonFor({ p, kind: "reject" })}
                        className="btn-soft text-rose-600"
                      >
                        {t("拒绝", "Reject")}
                      </button>
                    )}
                  {canBuy && p.status === "APPROVED" && (
                    <button
                      disabled={busy}
                      onClick={() => setBuying(p)}
                      className="btn-primary flex-1"
                    >
                      {t("记录已买", "Record bought")}
                    </button>
                  )}
                  {canEdit && (
                    <button
                      disabled={busy}
                      onClick={() => setForm({ editing: p })}
                      className={
                        p.status === "RETURNED" && mine
                          ? "btn-primary flex-1"
                          : "btn-soft"
                      }
                    >
                      {p.status === "RETURNED" && mine
                        ? t("修改后重新提交", "Fix & resend")
                        : t("修改", "Edit")}
                    </button>
                  )}
                  {canApprove && p.status === "BOUGHT" && (
                    <button
                      disabled={busy}
                      onClick={() => setConfirm({ p, kind: "unbuy" })}
                      className="btn-soft"
                    >
                      {t("撤销已买", "Undo bought")}
                    </button>
                  )}
                  {canDelete && (
                    <button
                      disabled={busy}
                      onClick={() => setConfirm({ p, kind: "delete" })}
                      className="btn-soft text-rose-600"
                    >
                      {t("删除", "Delete")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {form && (
        <PurchaseForm
          editing={form.editing}
          units={units}
          setups={setups}
          initialSetup={form.editing ? "" : setupCode}
          onClose={() => setForm(null)}
          onSaved={async () => {
            setForm(null);
            await load();
          }}
        />
      )}

      {buying && (
        <BoughtSheet
          p={buying}
          busy={busy}
          onClose={() => setBuying(null)}
          onSubmit={async (body) => {
            if (await act(buying, { action: "bought", ...body }))
              setBuying(null);
          }}
        />
      )}

      {reasonFor && (
        <ReasonSheet
          title={
            reasonFor.kind === "return"
              ? t(
                  `退回修改 ${reasonFor.p.purchaseCode}`,
                  `Return ${reasonFor.p.purchaseCode}`,
                )
              : t(
                  `拒绝 ${reasonFor.p.purchaseCode}`,
                  `Reject ${reasonFor.p.purchaseCode}`,
                )
          }
          busy={busy}
          onClose={() => setReasonFor(null)}
          onSubmit={async (reason) => {
            if (await act(reasonFor.p, { action: reasonFor.kind, reason }))
              setReasonFor(null);
          }}
        />
      )}

      <ConfirmDialog
        open={!!confirm}
        danger={confirm?.kind !== "approve"}
        title={
          confirm?.kind === "approve"
            ? t("批准采购", "Approve")
            : confirm?.kind === "unbuy"
              ? t("撤销已买", "Undo bought")
              : t("删除采购", "Delete")
        }
        message={
          confirm
            ? confirm.kind === "approve"
              ? t(
                  `批准 ${confirm.p.purchaseCode}「${confirm.p.title}」，预算 ${fmtMoney(confirm.p.estAmount)}？`,
                  `Approve ${confirm.p.purchaseCode} with a budget of ${fmtMoney(confirm.p.estAmount)}?`,
                )
              : confirm.kind === "unbuy"
                ? t(
                    `撤销 ${confirm.p.purchaseCode} 的已买：记的支出 ${confirm.p.expenseCode ?? ""} 会删掉，回到「已批准·待买」。`,
                    `The booked expense goes and it's back to approved.`,
                  )
                : t(
                    `删除 ${confirm.p.purchaseCode}「${confirm.p.title}」？`,
                    `Delete ${confirm.p.purchaseCode}?`,
                  )
            : ""
        }
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const c = confirm!;
          setConfirm(null);
          if (c.kind === "delete") await remove(c.p);
          else await act(c.p, { action: c.kind });
        }}
      />

      {view && <Lightbox src={view} onClose={() => setView("")} />}
    </div>
  );
}

function PurchaseForm({
  editing,
  units,
  setups,
  initialSetup,
  onClose,
  onSaved,
}: {
  editing: Purchase | null;
  units: Unit[];
  setups: OpenSetup[];
  initialSetup: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, locale } = useLanguage();
  const codeText = useCodeText();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  // One picker: a 新单位进度 ("setup:NS-0001"), a unit ("unit:PXC2503") or the company ("").
  const startPlace = editing
    ? editing.setupCode
      ? `setup:${editing.setupCode}`
      : editing.propertyCode
        ? `unit:${editing.propertyCode}`
        : ""
    : initialSetup
      ? `setup:${initialSetup}`
      : "";
  const [f, setF] = useState({
    title: editing?.title ?? "",
    details: editing?.details ?? "",
    category: editing?.category ?? "FURNITURE",
    estAmount: editing ? String(editing.estAmount) : "",
    place: startPlace,
    neededBy: editing?.neededBy ?? "",
  });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    if (!f.title.trim()) return toast.danger(t("请写要买什么", "What to buy?"));
    if (!(Number(f.estAmount) > 0))
      return toast.danger(t("请填预算", "Enter the budget"));
    setBusy(true);
    try {
      const body = {
        title: f.title,
        details: f.details,
        category: f.category,
        estAmount: Number(f.estAmount),
        setupCode: f.place.startsWith("setup:") ? f.place.slice(6) : "",
        propertyCode: f.place.startsWith("unit:") ? f.place.slice(5) : "",
        neededBy: f.neededBy,
      };
      const data = editing
        ? await send(`/api/purchases/${editing.purchaseCode}`, "PATCH", {
            action: "edit",
            ...body,
          })
        : await send("/api/purchases", "POST", body);
      if (!data.success) return toast.danger(data.message);
      toast.success(data.message);
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      tall
      onClose={onClose}
      title={
        editing
          ? t(`修改 ${editing.purchaseCode}`, `Edit ${editing.purchaseCode}`)
          : t("申请采购", "New purchase request")
      }
      footer={
        <button disabled={busy} onClick={save} className="btn-primary w-full">
          {busy
            ? t("保存中…", "Saving…")
            : editing
              ? t("保存", "Save")
              : t("提交给 Boss 审批", "Send to Boss")}
        </button>
      }
    >
      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block text-gray-600">
            {t("要买什么", "What to buy")}
          </span>
          <input
            className="input"
            value={f.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder={t(
              "例：PXC-2503 全部房间床褥 6 张",
              "e.g. 6 mattresses for PXC-2503",
            )}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-gray-600">
            {t("明细 / 链接（可不填）", "List / links (optional)")}
          </span>
          <textarea
            className="input min-h-20"
            value={f.details}
            onChange={(e) => set("details", e.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">
              {t("预算 RM", "Budget RM")}
            </span>
            <input
              className="input"
              inputMode="decimal"
              value={f.estAmount}
              onChange={(e) => set("estAmount", e.target.value)}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">
              {t("类别", "Category")}
            </span>
            <select
              className="input"
              value={f.category}
              onChange={(e) => set("category", e.target.value)}
            >
              {PURCHASE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {expenseCategoryLabelLocale(c, null, locale)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-gray-600">
            {t("给哪里用", "For")}
          </span>
          <select
            className="input"
            value={f.place}
            onChange={(e) => set("place", e.target.value)}
          >
            <option value="">
              {t("公司（不是某个单位）", "Company (no unit)")}
            </option>
            {setups.length > 0 && (
              <optgroup label={t("新单位进度", "New unit setup")}>
                {setups.map((s) => (
                  <option key={s.setupCode} value={`setup:${s.setupCode}`}>
                    {codeText.unitLabel(s.propertyCode)} · {s.propertyName}（{s.setupCode}）
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t("单位", "Units")}>
              {units.map((u) => (
                <option key={u.propertyCode} value={`unit:${u.propertyCode}`}>
                  {codeText.unitLabel(u.propertyCode)} · {u.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-gray-600">
            {t("几号前要（可不填）", "Needed by (optional)")}
          </span>
          <input
            type="date"
            className="input"
            value={f.neededBy}
            onChange={(e) => set("neededBy", e.target.value)}
          />
        </label>
        {editing?.status === "APPROVED" && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {t(
              "已经批准了：预算改高要重新给 Boss 批。",
              "Already approved: a higher budget goes back to Boss.",
            )}
          </p>
        )}
      </div>
    </Sheet>
  );
}

function BoughtSheet({
  p,
  busy,
  onClose,
  onSubmit,
}: {
  p: Purchase;
  busy: boolean;
  onClose: () => void;
  onSubmit: (body: {
    amount: number;
    purchaseDate: string;
    merchant: string;
    receiptNo: string;
    paidFrom: string;
    receipts: string[];
  }) => void;
}) {
  const { t } = useLanguage();
  const toast = useToast();
  const [f, setF] = useState({
    amount: String(p.estAmount),
    purchaseDate: todayStr(),
    merchant: "",
    receiptNo: "",
    paidFrom: "",
  });
  const [receipts, setReceipts] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [view, setView] = useState("");
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const over = overBudget(p.estAmount, Number(f.amount) || 0);

  async function addFiles(files: File[]) {
    setUploading(true);
    try {
      for (const file of files.slice(
        0,
        MAX_PURCHASE_RECEIPTS - receipts.length,
      )) {
        const url = await uploadClaimFile(file);
        setReceipts((r) => [...r, url]);
      }
    } catch (e) {
      toast.danger((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <Sheet
        open
        tall
        onClose={onClose}
        title={t(
          `记录已买 ${p.purchaseCode}`,
          `Record bought ${p.purchaseCode}`,
        )}
        footer={
          <button
            disabled={busy || uploading}
            onClick={() => {
              if (!(Number(f.amount) > 0))
                return toast.danger(t("请填实付金额", "Enter the amount paid"));
              if (!receipts.length)
                return toast.danger(
                  t("请至少上传一张单据照片", "Upload at least one receipt"),
                );
              onSubmit({ ...f, amount: Number(f.amount), receipts });
            }}
            className="btn-primary w-full"
          >
            {t("确定已买，记支出", "Save & book the expense")}
          </button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-gray-600">
            {p.title} · {t("预算", "Budget")} {fmtMoney(p.estAmount)}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">
                {t("实付 RM", "Paid RM")}
              </span>
              <input
                className="input"
                inputMode="decimal"
                value={f.amount}
                onChange={(e) => set("amount", e.target.value)}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">
                {t("单据日期", "Receipt date")}
              </span>
              <input
                type="date"
                className="input"
                value={f.purchaseDate}
                onChange={(e) => set("purchaseDate", e.target.value)}
              />
            </label>
          </div>
          {over > 0 && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {t(
                `比预算多 ${fmtMoney(over)}：可以记，但会 email 通知 Boss。`,
                `Over budget by ${fmtMoney(over)} — Boss will be emailed.`,
              )}
            </p>
          )}
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">
              {t("店名", "Shop")}
            </span>
            <input
              className="input"
              value={f.merchant}
              onChange={(e) => set("merchant", e.target.value)}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">
                {t("单号（可不填）", "Receipt no. (optional)")}
              </span>
              <input
                className="input"
                value={f.receiptNo}
                onChange={(e) => set("receiptNo", e.target.value)}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">
                {t("哪个户口 / 卡付（可不填）", "Paid from (optional)")}
              </span>
              <input
                className="input"
                value={f.paidFrom}
                onChange={(e) => set("paidFrom", e.target.value)}
              />
            </label>
          </div>
          <div>
            <p className="mb-1 text-sm text-gray-600">
              {t("单据照片 / PDF", "Receipts")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {receipts.map((u) => (
                <div key={u} className="relative">
                  <FileThumb url={u} onView={setView} />
                  <button
                    type="button"
                    onClick={() => setReceipts((r) => r.filter((x) => x !== u))}
                    className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full bg-gray-700 text-xs text-white"
                  >
                    ×
                  </button>
                </div>
              ))}
              {receipts.length < MAX_PURCHASE_RECEIPTS && (
                <FilePicker
                  multiple
                  onFiles={addFiles}
                  disabled={uploading}
                  showName={false}
                  label={
                    uploading
                      ? t("上传中…", "Uploading…")
                      : t("加单据", "Add receipt")
                  }
                />
              )}
            </div>
          </div>
        </div>
      </Sheet>
      {view && <Lightbox src={view} onClose={() => setView("")} />}
    </>
  );
}

function ReasonSheet({
  title,
  busy,
  onClose,
  onSubmit,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const { t } = useLanguage();
  const [reason, setReason] = useState("");
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      footer={
        <button
          disabled={busy || !reason.trim()}
          onClick={() => onSubmit(reason.trim())}
          className="btn-primary w-full"
        >
          {t("确定", "Confirm")}
        </button>
      }
    >
      <label className="block text-sm">
        <span className="mb-1 block text-gray-600">
          {t("原因（申请人会看到）", "Reason (the requester sees it)")}
        </span>
        <textarea
          className="input min-h-24"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          autoFocus
        />
      </label>
    </Sheet>
  );
}
