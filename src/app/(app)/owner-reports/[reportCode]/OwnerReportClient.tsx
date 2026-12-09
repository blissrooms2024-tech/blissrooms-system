"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import Pill from "@/components/Pill";
import ConfirmDialog from "@/components/ConfirmDialog";
import { CARD, CardTitle, PageNote, PageTitle } from "@/components/PageUI";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { todayMY } from "@/lib/tenure";
import {
  hasUnprintable,
  monthTitle,
  OWNER_REPORT_STATUS,
  OWNER_SECTIONS,
  reportTotals,
  unitTotals,
  waNumber,
  type OwnerLineSection,
  type OwnerReportData,
  type OwnerReportLine,
  type OwnerReportStatus,
  type OwnerReportUnit,
  type OwnerRoomStatus,
} from "@/lib/ownerReport";
import type { OwnerReportView } from "@/lib/ownerReportServer";

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return (await res.json().catch(() => ({ success: false, message: "网络错误" }))) as { success: boolean; message: string };
}

const ROOM_STATUS: Record<OwnerRoomStatus, { zh: string; en: string; tone: "teal" | "amber" | "rose" }> = {
  RECEIVED: { zh: "已收", en: "Received", tone: "teal" },
  VACANT: { zh: "空房", en: "Vacant", tone: "amber" },
  NOT_RECEIVED: { zh: "未收", en: "Not received", tone: "rose" },
};

const num = (v: string) => {
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

function Warn({ text }: { text: string | null | undefined }) {
  const { t } = useLanguage();
  if (!hasUnprintable(text)) return null;
  return <p className="mt-0.5 text-[11px] text-amber-700">{t("PDF 只印英文，中文和符号会被拿掉", "The PDF prints English only — other letters are dropped")}</p>;
}

export default function OwnerReportClient({ reportCode }: { reportCode: string }) {
  const { t } = useLanguage();
  const toast = useToast();
  const router = useRouter();
  const [report, setReport] = useState<OwnerReportView | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [data, setData] = useState<OwnerReportData | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [pdf, setPdf] = useState<File | null>(null);
  const [confirm, setConfirm] = useState<null | "rebuild" | "delete" | "sent">(null);
  const [transfer, setTransfer] = useState({ date: "", ref: "" });

  const load = useCallback(async () => {
    const res = await fetch(`/api/owner-reports/${reportCode}`);
    const d = await res.json().catch(() => ({ success: false, message: "网络错误" }));
    if (!d.success) return setError(d.message);
    setReport(d.report);
    setCanEdit(d.canEdit);
    setData(d.report.data);
    setDirty(false);
    setTransfer({ date: d.report.transferDate ?? "", ref: d.report.transferRef ?? "" });
  }, [reportCode]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load; state is set after the fetch resolves
    load();
  }, [load]);

  // Fetch the PDF ahead of time once confirmed, so 「发 WhatsApp」 can open the share sheet straight
  // from the tap (phones only allow sharing right after a tap, not after a download).
  const pdfName = report ? `Owner Payout Statement ${monthTitle(report.month)} - ${report.ownerName.replace(/[^A-Za-z0-9 ._-]/g, "").trim() || "Owner"}.pdf` : "";
  const pdfReady = report && report.status !== "DRAFT";
  useEffect(() => {
    if (!pdfReady) return;
    let gone = false;
    fetch(`/api/owner-reports/${reportCode}/pdf`)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b && !gone) setPdf(new File([b], pdfName, { type: "application/pdf" }));
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [pdfReady, report?.updatedAt, reportCode, pdfName]);

  const totals = useMemo(() => (data ? reportTotals(data) : null), [data]);
  const editable = canEdit && report?.status === "DRAFT";

  function changeUnit(code: string, f: (u: OwnerReportUnit) => OwnerReportUnit) {
    setData((d) => (d ? { ...d, units: d.units.map((u) => (u.propertyCode === code ? f(u) : u)) } : d));
    setDirty(true);
  }
  function changeLine(code: string, id: string, patch: Partial<OwnerReportLine>) {
    changeUnit(code, (u) => ({ ...u, lines: u.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  }
  function addLine(code: string, section: OwnerLineSection) {
    const id = `${code}-m${Date.now().toString(36)}`;
    const label = section === "DEPOSIT" ? "Refunded · Room " : "";
    changeUnit(code, (u) => ({ ...u, lines: [...u.lines, { id, section, label, note: "", amount: 0 }] }));
  }

  async function act(action: string, extra?: object, label = action) {
    setBusy(label);
    const d = await send(`/api/owner-reports/${reportCode}`, "PATCH", { action, ...extra });
    setBusy("");
    if (d.success) toast.success(d.message);
    else toast.danger(d.message);
    if (d.success) await load();
    return d.success;
  }
  async function save() {
    if (!data) return false;
    return act(
      "save",
      { units: data.units.map((u) => ({ propertyCode: u.propertyCode, rooms: u.rooms, lines: u.lines })), highlights: data.highlights },
      "save",
    );
  }
  async function confirmReport() {
    if (dirty && !(await save())) return;
    await act("confirm", undefined, "confirm");
  }
  async function remove() {
    setConfirm(null);
    const d = await send(`/api/owner-reports/${reportCode}`, "DELETE");
    if (!d.success) return toast.danger(d.message);
    toast.success(d.message);
    router.push(`/owner-reports?month=${report?.month ?? ""}`);
  }

  const waText = report && totals ? `Hi ${report.ownerName}, here is your Owner Payout Statement for ${monthTitle(report.month)}. Payout: RM ${totals.payout.toLocaleString("en-MY", { minimumFractionDigits: 2 })}. Thank you. - Bliss Rooms` : "";

  async function shareWhatsApp() {
    if (!report) return;
    if (pdf && pdfReady && typeof navigator !== "undefined" && navigator.canShare?.({ files: [pdf] })) {
      try {
        await navigator.share({ files: [pdf], title: pdf.name, text: waText });
        await act("sent", undefined, "sent");
      } catch {
        // cancelled — nothing sent
      }
      return;
    }
    // Computer: download the PDF and open WhatsApp to the owner; attach the file there.
    const a = document.createElement("a");
    a.href = pdf ? URL.createObjectURL(pdf) : `/api/owner-reports/${reportCode}/pdf`;
    a.download = pdfName;
    a.click();
    const n = waNumber(report.ownerPhone);
    window.open(`https://wa.me/${n ?? ""}?text=${encodeURIComponent(waText)}`, "_blank", "noopener");
    setConfirm("sent");
  }

  if (error) return <PageNote tone="error">{error}</PageNote>;
  if (!report || !data || !totals) return <PageNote>{t("加载中…", "Loading…")}</PageNote>;
  const st = OWNER_REPORT_STATUS[report.status as OwnerReportStatus] ?? OWNER_REPORT_STATUS.DRAFT;

  return (
    <div className="space-y-4 pb-24">
      <div className="text-xs">
        <Link href={`/owner-reports?month=${report.month}`} className="text-brand hover:underline">
          ‹ {t("屋主报表", "Owner Reports")} · {monthTitle(report.month)}
        </Link>
      </div>
      <PageTitle
        title={report.ownerName}
        count={report.reportCode}
        subtitle={`${monthTitle(report.month)} · ${data.units.map((u) => u.unitRef ?? u.title).join("、")}`}
        action={<Pill tone={st.tone}>{t(st.zh, st.en)}</Pill>}
      />

      {/* The number the owner wants */}
      <div className={`${CARD} border border-amber-800/30 bg-orange-50/60`}>
        <div className="text-xs font-semibold text-amber-900">{t("这个月给屋主", "Payout to owner this month")}</div>
        <div className="text-3xl font-extrabold text-gray-900">{fmtMoney(totals.payout)}</div>
        <div className="mt-1 text-xs text-gray-600">
          {t("收入", "Income")} {fmtMoney(totals.totalIncome)} − {t("费用和账单", "Fees & bills")} {fmtMoney(totals.deductions)} + {t("押金净额", "Deposits net")} {fmtMoney(totals.depositNet)}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
          <span>WhatsApp：{report.ownerPhone || <b className="text-rose-600">{t("没有号码", "no number")}</b>}</span>
          <span>{t("户口", "Bank")}：{report.ownerBank || "-"}</span>
        </div>
        {(!report.ownerPhone || !report.ownerBank) && (
          <p className="mt-1 text-[11px] text-gray-500">{t("屋主号码、户口在 楼盘 → 单位资料 填；填了按「按系统重新生成」", "Fill these on the unit's info, then rebuild")}</p>
        )}
      </div>

      {data.units.map((u) => (
        <UnitCard key={`${u.propertyCode}-${report.updatedAt}`} unit={u} editable={editable} onUnit={changeUnit} onLine={changeLine} onAdd={addLine} />
      ))}

      <div className={CARD}>
        <CardTitle title={t("本月重点（印在第 1 页）", "This month at a glance (page 1)")} sub={t("一行一点；英文", "One point per line, in English")} />
        {editable ? (
          <textarea
            className="input min-h-28"
            value={data.highlights.join("\n")}
            onChange={(e) => {
              setData({ ...data, highlights: e.target.value.split("\n") });
              setDirty(true);
            }}
          />
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
            {data.highlights.filter(Boolean).map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        )}
        {data.highlights.some((h) => hasUnprintable(h)) && <Warn text="中" />}
      </div>

      {canEdit && (
        <div className={CARD}>
          <CardTitle title={t("转账给屋主", "Transfer to owner")} sub={t("填了，PDF 上会写 Transferred + 日期 + 参考号", "Once filled, the PDF shows Transferred with the date and reference")} />
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <label className="text-xs text-gray-600">
              {t("转账日期", "Date")}
              <input type="date" className="input mt-1" value={transfer.date} max={todayMY()} onChange={(e) => setTransfer({ ...transfer, date: e.target.value })} />
            </label>
            <label className="text-xs text-gray-600">
              {t("参考号", "Reference")}
              <input className="input mt-1" value={transfer.ref} maxLength={60} onChange={(e) => setTransfer({ ...transfer, ref: e.target.value })} />
            </label>
            <button type="button" className="btn-soft self-end" disabled={!!busy} onClick={() => act("transfer", { transferDate: transfer.date, transferRef: transfer.ref }, "transfer")}>
              {busy === "transfer" ? "…" : t("保存转账", "Save transfer")}
            </button>
          </div>
        </div>
      )}

      <div className="text-[11px] leading-5 text-gray-500">
        {t("生成", "Made")} {fmtDateTime(report.generatedAt)} · {report.generatedBy}
        {report.updatedBy && ` · ${t("最后改", "edited")} ${report.updatedBy}`}
        {report.confirmedAt && ` · ${t("确认", "confirmed")} ${fmtDate(report.confirmedAt)} ${report.confirmedBy ?? ""}`}
        {report.sentAt && ` · ${t("已发", "sent")} ${fmtDate(report.sentAt)} ${report.sentBy ?? ""}`}
      </div>

      {/* Actions: pinned at the bottom so they're in reach on a phone */}
      {canEdit && (
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-gray-200 bg-white/95 px-3 py-2 backdrop-blur sm:static sm:rounded-[20px] sm:border-0 sm:bg-transparent sm:p-0">
          <div className="mx-auto flex max-w-3xl flex-wrap justify-end gap-2">
            {report.status === "DRAFT" ? (
              <>
                <button type="button" className="mr-auto text-sm text-rose-600 hover:underline" onClick={() => setConfirm("delete")}>
                  {t("删除草稿", "Delete draft")}
                </button>
                <button type="button" className="btn-soft" disabled={!!busy} onClick={() => setConfirm("rebuild")}>
                  {t("按系统重新生成", "Rebuild")}
                </button>
                {dirty && (
                  <button type="button" className="btn-soft" disabled={!!busy} onClick={save}>
                    {busy === "save" ? "…" : t("保存", "Save")}
                  </button>
                )}
                <button type="button" className="btn-primary" disabled={!!busy} onClick={confirmReport}>
                  {busy === "confirm" ? "…" : t("检查好了 · 确认", "Checked · Confirm")}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="mr-auto text-sm text-gray-600 hover:underline" disabled={!!busy} onClick={() => act("unconfirm", undefined, "unconfirm")}>
                  {t("改回草稿", "Back to draft")}
                </button>
                <a className="btn-soft" href={`/api/owner-reports/${reportCode}/pdf`} target="_blank" rel="noopener">
                  {t("看 PDF", "View PDF")}
                </a>
                <button type="button" className="btn-primary" disabled={!!busy} onClick={shareWhatsApp}>
                  {report.status === "SENT" ? t("再发 WhatsApp", "Send again on WhatsApp") : t("发 WhatsApp 给屋主", "WhatsApp to owner")}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirm === "rebuild"}
        message={t("按系统现在的资料重新生成？你在这份草稿手动改的、加的行会不见。", "Rebuild from the system? Your manual edits on this draft will be lost.")}
        confirmLabel={t("重新生成", "Rebuild")}
        onConfirm={() => {
          setConfirm(null);
          act("rebuild", undefined, "rebuild");
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog open={confirm === "delete"} danger message={t("删除这份草稿？", "Delete this draft?")} confirmLabel={t("删除", "Delete")} onConfirm={remove} onCancel={() => setConfirm(null)} />
      <ConfirmDialog
        open={confirm === "sent"}
        message={t("PDF 已下载、WhatsApp 已打开。把 PDF 附上发给屋主，发了吗？", "The PDF is downloaded and WhatsApp is open. Attach the PDF and send it — sent?")}
        confirmLabel={t("发了", "Sent")}
        onConfirm={() => {
          setConfirm(null);
          act("sent", undefined, "sent");
        }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

function UnitCard({
  unit: u,
  editable,
  onUnit,
  onLine,
  onAdd,
}: {
  unit: OwnerReportUnit;
  editable: boolean;
  onUnit: (code: string, f: (u: OwnerReportUnit) => OwnerReportUnit) => void;
  onLine: (code: string, id: string, patch: Partial<OwnerReportLine>) => void;
  onAdd: (code: string, s: OwnerLineSection) => void;
}) {
  const { t } = useLanguage();
  const tt = unitTotals(u);
  const of = (s: OwnerLineSection) => u.lines.filter((l) => l.section === s);
  const sectionTotal: Record<OwnerLineSection, number> = { OTHER_INCOME: tt.otherIncome, SERVICES: tt.services, BILLS: tt.bills, DEPOSIT: tt.depositNet };

  return (
    <div className={CARD}>
      <CardTitle
        title={u.title}
        sub={`${u.unitRef ?? ""} · ${t("管理费", "Fee")} ${Math.round(u.feeRate * 1000) / 10}%`}
        action={
          <div className="text-right">
            <div className="text-[11px] text-gray-500">Payout</div>
            <div className="font-bold text-gray-900">{fmtMoney(tt.payout)}</div>
          </div>
        }
      />

      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-900">A · {t("房间和租金", "Rooms & rent")}</h3>
      <div className="divide-y divide-gray-100">
        {u.rooms.map((r) => {
          const s = ROOM_STATUS[r.status];
          const set = (p: Partial<typeof r>) => onUnit(u.propertyCode, (x) => ({ ...x, rooms: x.rooms.map((y) => (y.roomCode === r.roomCode ? { ...y, ...p } : y)) }));
          return (
            <div key={r.roomCode} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2 text-sm">
              <div className="min-w-0">
                <div className="font-medium text-gray-900">
                  {r.roomRef} <span className="font-normal text-gray-500">{r.label}</span>
                  {r.isNew && <span className="ml-1 text-[10px] font-bold text-sky-700">NEW</span>}
                </div>
                {editable ? (
                  <input className="input mt-1" placeholder={t("租客名字", "Tenant")} value={r.tenantName ?? ""} onChange={(e) => set({ tenantName: e.target.value || null })} />
                ) : (
                  <div className="text-xs text-gray-600">{r.tenantName ?? "-"}</div>
                )}
                <Warn text={r.tenantName} />
              </div>
              <div className="flex flex-col items-end gap-1">
                {editable ? (
                  <>
                    <select className="input !w-28 !py-1 text-xs" value={r.status} onChange={(e) => set({ status: e.target.value as OwnerRoomStatus })}>
                      {(Object.keys(ROOM_STATUS) as OwnerRoomStatus[]).map((k) => (
                        <option key={k} value={k}>
                          {t(ROOM_STATUS[k].zh, ROOM_STATUS[k].en)}
                        </option>
                      ))}
                    </select>
                    <input className="input !w-28 text-right" inputMode="decimal" defaultValue={r.rent.toFixed(2)} onBlur={(e) => set({ rent: num(e.target.value) })} />
                  </>
                ) : (
                  <>
                    <Pill tone={s.tone}>{t(s.zh, s.en)}</Pill>
                    <span className="tabular-nums">{fmtMoney(r.rent)}</span>
                  </>
                )}
              </div>
            </div>
          );
        })}
        <div className="flex justify-between py-2 text-sm font-semibold">
          <span>
            {t("租金", "Rent")} · {tt.roomsLet}/{tt.roomsTotal} {t("间有人住", "let")}
          </span>
          <span className="tabular-nums">{fmtMoney(tt.rent)}</span>
        </div>
      </div>

      {OWNER_SECTIONS.map((sec, i) => (
        <div key={sec.key} className="mt-3">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-900">
            {"BCDE"[i]} · {t(sec.zh, sec.en)}
          </h3>
          <div className="divide-y divide-gray-100">
            {sec.key === "SERVICES" && (
              <div className="flex justify-between gap-3 py-2 text-sm">
                <div>
                  Management fee
                  <div className="text-xs text-gray-500">
                    {Math.round(u.feeRate * 1000) / 10}% × {t("房租 + 车位", "rent")} {fmtMoney(tt.rent)} {t("（系统算，不能改）", "(auto)")}
                  </div>
                </div>
                <span className="tabular-nums">{fmtMoney(tt.managementFee)}</span>
              </div>
            )}
            {of(sec.key).map((l) =>
              editable ? (
                <div key={l.id} className="grid grid-cols-[1fr_auto_auto] items-start gap-2 py-2">
                  <div className="min-w-0 space-y-1">
                    <input className="input" placeholder={t("名称（英文）", "Label")} value={l.label} onChange={(e) => onLine(u.propertyCode, l.id, { label: e.target.value })} />
                    <input className="input !py-1 text-xs" placeholder={t("小字说明（可不填）", "Note (optional)")} value={l.note ?? ""} onChange={(e) => onLine(u.propertyCode, l.id, { note: e.target.value })} />
                    <Warn text={`${l.label} ${l.note ?? ""}`} />
                    {l.ref && <div className="text-[11px] text-gray-400">{l.ref}</div>}
                  </div>
                  <input
                    className="input !w-28 text-right"
                    inputMode="decimal"
                    defaultValue={l.amount.toFixed(2)}
                    onBlur={(e) => onLine(u.propertyCode, l.id, { amount: num(e.target.value) })}
                  />
                  <button
                    type="button"
                    aria-label={t("删除这一行", "Remove line")}
                    className="mt-2 px-1 text-gray-400 hover:text-rose-600"
                    onClick={() => onUnit(u.propertyCode, (x) => ({ ...x, lines: x.lines.filter((y) => y.id !== l.id) }))}
                  >
                    ✕
                  </button>
                </div>
              ) : (
                <div key={l.id} className="flex justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    {l.label}
                    {l.note && <div className="text-xs text-gray-500">{l.note}</div>}
                  </div>
                  <span className="tabular-nums">{fmtMoney(l.amount)}</span>
                </div>
              ),
            )}
            <div className="flex items-center justify-between py-2 text-sm font-semibold">
              <span>{t("小计", "Subtotal")}</span>
              <span className="tabular-nums">{fmtMoney(sectionTotal[sec.key])}</span>
            </div>
          </div>
          {editable && (
            <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => onAdd(u.propertyCode, sec.key)}>
              + {t("加一行", "Add line")}
              {sec.key === "DEPOSIT" && t("（退押金写负数，例如 -925）", " (refund = negative, e.g. -925)")}
            </button>
          )}
        </div>
      ))}

      <div className="mt-4 rounded-xl bg-orange-50/70 p-3 text-sm tabular-nums">
        <Row k={t("总收入 (A + B)", "Total income (A + B)")} v={fmtMoney(tt.totalIncome)} />
        <Row k={t("减 管理费和服务 (C)", "Less management & services (C)")} v={`(${fmtMoney(tt.services)})`} />
        <Row k={t("减 代付账单 (D)", "Less bills (D)")} v={`(${fmtMoney(tt.bills)})`} />
        <Row k={t("租金净额", "Rental net")} v={fmtMoney(tt.rentalNet)} bold />
        <Row k={t("加 押金净额 (E)", "Add deposit net (E)")} v={fmtMoney(tt.depositNet)} />
        <div className="mt-1 border-t border-amber-800/40 pt-1">
          <Row k={t("这个单位的 Payout", "Payout for this unit")} v={fmtMoney(tt.payout)} bold />
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${bold ? "font-bold" : ""}`}>
      <span>{k}</span>
      <span>{v}</span>
    </div>
  );
}
