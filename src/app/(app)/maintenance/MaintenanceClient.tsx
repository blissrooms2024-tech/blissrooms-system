"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import Lightbox from "@/components/Lightbox";
import Modal from "@/components/Modal";
import ConfirmDialog from "@/components/ConfirmDialog";
import StepTimeline, { TimelineStep } from "@/components/StepTimeline";
import { useLanguage } from "@/components/LanguageProvider";
import UnitRoomSelect, { EMPTY_PICK, pickOf, roomLabel, useUnitTree, type PickRoom, type UnitRoomValue } from "@/components/UnitRoomSelect";
import { ROLE_LABELS, maintenanceStatusLabel } from "@/lib/config";
import { fmtDate, fmtMoney as fmt, isPdfUrl } from "@/lib/format";
import { readAsDataURL, isOversized } from "@/lib/imageUpload";
import RoomRef, { UnitRef, useCodeText } from "@/components/RoomRef";
import { COMMON_AREA_CHOICE, maintenanceAreaLabel } from "@/lib/maintenanceArea";
import FilePicker from "@/components/FilePicker";
import { IconChevronRight } from "@/components/icons";
import { payBlock } from "@/lib/repairWages";

interface MaintenanceRow {
  requestCode: string;
  /** Null for a vacant room, the whole unit or its common area (docs/RULES.md 第 21 条). */
  contractCode: string | null;
  propertyCode: string | null;
  area: string | null;
  roomCode: string;
  tenantName: string | null;
  title: string;
  description: string | null;
  photos: string[];
  status: string;
  assignedTo: string | null;
  adminNote: string | null;
  createdAt: string;
  /** Who opened it (account name + the role they were using). */
  createdByName: string | null;
  createdByRole: string | null;
  resolvedAt: string | null;
  workerType: "IN_HOUSE" | "OUTSOURCED" | null;
  assignedWorkerId: string | null;
  workerBeforePhotos: string[];
  workerAfterPhotos: string[];
  invoiceUrl: string | null;
  cost: number | null;
  costPaidAt: string | null;
  /** 外包 from 维修工名单 (docs/RULES.md 第 25 条). */
  contractorCode: string | null;
  contractorMemberCode: string | null;
  /** Phone of who's doing it (外包) — management only. */
  assigneePhone: string | null;
  /** 师傅上传链接 is open (docs/RULES.md 第 31 条). */
  hasUploadLink: boolean;
  /** 付款单 that paid the wage (MNTyymmnn). */
  wagePayoutCode: string | null;
}

interface PickContractor {
  contractorCode: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  scope: string[];
  members: { memberCode: string; name: string; kind: "SUBCONTRACTOR" | "WORKER"; phone: string | null; scope: string[] }[];
}

/** 外包 dropdown value for a name typed by hand (not on 维修工名单). */
const OTHER = "__OTHER__";

interface Worker {
  id: string;
  userCode: string;
  name: string;
}

const FLOW = ["SUBMITTED", "ACKNOWLEDGED", "IN_PROGRESS", "PENDING_REVIEW", "COMPLETED"];

/** Folded-card status colour (docs/RULES.md 第 15 条): needs Admin now = red, waiting on the worker = amber, done = teal. */
const STATUS_TONE: Record<string, string> = {
  SUBMITTED: "bg-red-50 text-red-700",
  ACKNOWLEDGED: "bg-amber-50 text-amber-800",
  IN_PROGRESS: "bg-amber-50 text-amber-800",
  PENDING_REVIEW: "bg-red-50 text-red-700",
  COMPLETED: "bg-teal-50 text-teal-700",
};

const NEXT_ACTION: Record<string, { status: string; labelZh: string; labelEn: string; color: string } | undefined> = {
  SUBMITTED: { status: "ACKNOWLEDGED", labelZh: "受理", labelEn: "Accept", color: "bg-brand" },
  ACKNOWLEDGED: { status: "IN_PROGRESS", labelZh: "开始处理", labelEn: "Start Processing", color: "bg-amber-500" },
};

function buildSteps(r: MaintenanceRow, locale: "zh" | "en", t: (zh: string, en: string) => string): TimelineStep[] {
  if (r.status === "CANCELLED") {
    return [
      { label: maintenanceStatusLabel("SUBMITTED", locale), sublabel: fmtDate(r.createdAt), state: "done" },
      { label: t("已取消", "Cancelled"), sublabel: r.adminNote ?? undefined, state: "rejected" },
    ];
  }
  const currentIndex = FLOW.indexOf(r.status);
  return FLOW.map((s, i) => ({
    label: maintenanceStatusLabel(s, locale),
    sublabel: i === 0 ? fmtDate(r.createdAt) : undefined,
    state: i < currentIndex || (i === currentIndex && s === "COMPLETED") ? "done" : i === currentIndex ? "active" : "pending",
  }));
}




const notCarpark = (r: PickRoom) => !r.isCarpark;
/** The 房间 dropdown's value for a request: its room, "" = 整个单位, or 公共区域. */
const placeOf = (r: MaintenanceRow) => (r.area === "COMMON" ? COMMON_AREA_CHOICE : r.area ? "" : r.roomCode);

interface AssignDraft {
  workerType: "IN_HOUSE" | "OUTSOURCED";
  assignedWorkerId: string;
  contractorName: string;
  contractorCode: string;
  memberCode: string;
  cost: string;
  note: string;
}

/** `propertyCode`: the 维修 tab on a unit's page — only that unit's requests, and new ones are
 * opened for its rooms. */
export default function MaintenanceClient({ canAct, propertyCode }: { canAct: boolean; propertyCode?: string }) {
  const codeText = useCodeText();
  const toast = useToast();
  const { locale, t } = useLanguage();
  const [items, setItems] = useState<MaintenanceRow[] | null>(null);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [contractors, setContractors] = useState<PickContractor[]>([]);
  const [error, setError] = useState("");
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  // Cards start folded so a phone shows several; tap one to open it, tap again to fold it.
  const [openCards, setOpenCards] = useState<Set<string>>(() => new Set());
  const toggleCard = (code: string) =>
    setOpenCards((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  const [draft, setDraft] = useState<Record<string, AssignDraft>>({});
  const [creating, setCreating] = useState(false);
  // 楼盘 → 单位号码 → 房间: every room, vacant ones too, plus 整个单位 / 公共区域
  // (docs/RULES.md 第 21 条). Only a room with a tenant links to their contract.
  const tree = useUnitTree();
  const [mtcePick, setMtcePick] = useState<UnitRoomValue>(EMPTY_PICK);
  const [createForm, setCreateForm] = useState({ title: "", description: "" });
  const [editPick, setEditPick] = useState<UnitRoomValue>(EMPTY_PICK);
  const extraRooms = useMemo(() => [{ value: COMMON_AREA_CHOICE, label: t("公共区域（客厅、厨房、厕所）", "Common area (living room, kitchen…)") }], [t]);
  const roomText = useCallback(
    (r: PickRoom, u: { propertyCode: string }) => `${roomLabel(r.roomCode, u.propertyCode)} · ${r.tenant?.name ?? t("空房", "Vacant")}`,
    [t]
  );
  const [createPhotos, setCreatePhotos] = useState<string[]>([]);
  const [createSaving, setCreateSaving] = useState(false);
  const [deleting, setDeleting] = useState<MaintenanceRow | null>(null);
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [editing, setEditing] = useState<MaintenanceRow | null>(null);
  const [editForm, setEditForm] = useState({ title: "", description: "", cost: "" });
  const [editSaving, setEditSaving] = useState(false);
  const [closedPeriod, setClosedPeriod] = useState<"month" | "year" | "all">("month");
  const [closedMonth, setClosedMonth] = useState(new Date().toISOString().slice(0, 7));
  const [closedYear, setClosedYear] = useState(new Date().getFullYear());
  const [closedSearch, setClosedSearch] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/maintenance");
      const data = await res.json();
      if (!data.success) {
        setError(data.message);
        return;
      }
      setItems((data.requests as MaintenanceRow[]).filter((r) => !propertyCode || r.propertyCode === propertyCode));
    } catch {
      setError(t("出错，请稍后再试", "Something went wrong — please try again later"));
    }
  }, [t, propertyCode]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    if (canAct) {
      fetch("/api/users/workers")
        .then((res) => res.json())
        .then((data) => data.success && setWorkers(data.workers));
      fetch("/api/technicians/picker")
        .then((res) => res.json())
        .then((data) => data.success && setContractors(data.contractors))
        .catch(() => {});
    }
  }, [load, canAct]);

  function openCreate() {
    setCreating(true);
    // On a unit's page, start on that unit.
    if (propertyCode && tree) setMtcePick(pickOf(tree, propertyCode));
  }

  async function addCreatePhoto(file: File) {
    if (isOversized(file)) {
      toast.warning(t("文件太大(超过3MB)，请压缩", "File too large (over 3MB) — please compress it"));
      return;
    }
    if (createPhotos.length >= 3) {
      toast.warning(t("最多传 3 张照片", "Max 3 photos"));
      return;
    }
    const dataUrl = await readAsDataURL(file);
    setCreatePhotos((p) => [...p, dataUrl]);
  }

  async function submitCreate() {
    if (!mtcePick.unit) {
      toast.warning(t("请选单位", "Please select a unit"));
      return;
    }
    if (!createForm.title.trim()) {
      toast.warning(t("请填标题, 简单说一下什么坏了", "Please enter a title — briefly describe what's broken"));
      return;
    }
    setCreateSaving(true);
    try {
      const res = await fetch("/api/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyCode: mtcePick.unit,
          room: mtcePick.room,
          title: createForm.title.trim(),
          description: createForm.description.trim(),
          photos: createPhotos,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setCreating(false);
        setCreateForm({ title: "", description: "" });
        setCreatePhotos([]);
        setMtcePick(EMPTY_PICK);
        load();
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setCreateSaving(false);
    }
  }

  function draftFor(r: MaintenanceRow): AssignDraft {
    return (
      draft[r.requestCode] ?? {
        workerType: r.workerType ?? "IN_HOUSE",
        assignedWorkerId: r.assignedWorkerId ?? "",
        contractorName: r.workerType === "OUTSOURCED" && !r.contractorCode ? (r.assignedTo ?? "") : "",
        contractorCode: r.contractorCode ?? (r.workerType === "OUTSOURCED" && r.assignedTo ? OTHER : ""),
        memberCode: r.contractorMemberCode ?? "",
        cost: r.cost != null ? String(r.cost) : "",
        note: r.adminNote ?? "",
      }
    );
  }
  function setDraftFor(requestCode: string, patch: Partial<AssignDraft>) {
    setDraft((m) => ({ ...m, [requestCode]: { ...draftFor(items!.find((i) => i.requestCode === requestCode)!), ...m[requestCode], ...patch } }));
  }

  async function patchRequest(requestCode: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/maintenance/${requestCode}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (data.success) toast.success(data.message);
    else toast.danger(data.message);
    load();
  }

  async function saveAssignment(r: MaintenanceRow) {
    const d = draftFor(r);
    if (d.workerType === "IN_HOUSE" && !d.assignedWorkerId) {
      toast.warning(t("请选一个员工", "Please select a worker"));
      return;
    }
    const fromList = d.workerType === "OUTSOURCED" && d.contractorCode && d.contractorCode !== OTHER;
    if (d.workerType === "OUTSOURCED" && !fromList && !d.contractorName.trim()) {
      toast.warning(
        contractors.length
          ? t("请选 Contractor，或选「其他」填名字", "Please pick a contractor, or choose Other and type a name")
          : t("请填外包工人/公司名字", "Please enter the outsourced worker/company name")
      );
      return;
    }
    const workerName = workers.find((w) => w.id === d.assignedWorkerId)?.name;
    await patchRequest(r.requestCode, {
      workerType: d.workerType,
      assignedWorkerId: d.workerType === "IN_HOUSE" ? d.assignedWorkerId : "",
      ...(d.workerType === "OUTSOURCED"
        ? fromList
          ? { contractorCode: d.contractorCode, contractorMemberCode: d.memberCode }
          : { contractorCode: "", assignedTo: d.contractorName.trim() }
        : { assignedTo: workerName ?? "" }),
      ...(r.status === "SUBMITTED" ? { status: "ACKNOWLEDGED" } : {}),
    });
  }

  /** 「WhatsApp 上传链接给师傅」 (docs/RULES.md 第 31 条): the job's link (the same one each time
   * until 作废) to whoever it's assigned to. */
  async function sendUploadLink(r: MaintenanceRow) {
    const data = await fetch(`/api/maintenance/${r.requestCode}/upload-link`, { method: "POST" })
      .then((res) => res.json())
      .catch(() => ({ success: false, message: t("系统出错，请稍后再试", "System error — please try again later") }));
    if (!data.success) return toast.warning(data.message);
    if (!data.hasPhone) toast.warning(t("维修工名单里没有这个人的电话，WhatsApp 里自己选人", "No phone on the worker list — pick the person in WhatsApp"));
    const w = window.open(data.whatsapp, "_blank");
    if (!w) window.location.href = data.whatsapp;
    load();
  }

  async function voidUploadLink(r: MaintenanceRow) {
    const data = await fetch(`/api/maintenance/${r.requestCode}/upload-link`, { method: "DELETE" })
      .then((res) => res.json())
      .catch(() => ({ success: false, message: t("系统出错，请稍后再试", "System error — please try again later") }));
    if (data.success) toast.success(data.message);
    else toast.warning(data.message);
    load();
  }

  async function saveNote(r: MaintenanceRow) {
    const d = draftFor(r);
    await patchRequest(r.requestCode, { adminNote: d.note.trim() });
  }

  async function complete(r: MaintenanceRow) {
    const d = draftFor(r);
    const cost = r.workerType !== "OUTSOURCED" && d.cost.trim() ? Number(d.cost) : undefined;
    // Completing the job records what's owed (the wage/invoice amount) — it does NOT pay it
    // out. The company might settle it days later (e.g. on payday), so "出钱" is its own
    // separate action below (payWorker), which is also the only place the matching Expense
    // actually gets booked.
    await patchRequest(r.requestCode, {
      status: "COMPLETED",
      ...(cost !== undefined ? { cost } : {}),
    });
  }

  /** 处理中 → 待审核: the job is done (師傅 / 外包 finished). Admin then checks it and
   * presses 审核通过 to close it — same two steps an in-house worker's own "完成" goes through. */
  async function markDone(r: MaintenanceRow) {
    const d = draftFor(r);
    const cost = r.workerType !== "OUTSOURCED" && d.cost.trim() ? Number(d.cost) : undefined;
    await patchRequest(r.requestCode, {
      status: "PENDING_REVIEW",
      ...(cost !== undefined ? { cost } : {}),
    });
  }

  function openEdit(r: MaintenanceRow) {
    setEditForm({ title: r.title, description: r.description ?? "", cost: r.cost != null ? String(r.cost) : "" });
    setEditPick(r.propertyCode && tree ? pickOf(tree, r.propertyCode, placeOf(r)) : EMPTY_PICK);
    setEditing(r);
  }

  async function saveEdit() {
    if (!editing) return;
    if (!editForm.title.trim()) {
      toast.warning(t("标题不能空白", "Title can't be empty"));
      return;
    }
    setEditSaving(true);
    try {
      const costChanged = editForm.cost !== (editing.cost != null ? String(editing.cost) : "");
      const moved = !!editPick.unit && (editPick.unit !== editing.propertyCode || editPick.room !== placeOf(editing));
      const res = await fetch(`/api/maintenance/${editing.requestCode}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editForm.title.trim(),
          description: editForm.description.trim(),
          ...(costChanged && editForm.cost.trim() ? { cost: Number(editForm.cost) } : {}),
          ...(moved ? { location: { propertyCode: editPick.unit, room: editPick.room } } : {}),
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setEditing(null);
        load();
      } else {
        toast.danger(data.message);
      }
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setEditSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteSaving(true);
    try {
      const res = await fetch(`/api/maintenance/${deleting.requestCode}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) toast.success(data.message);
      else toast.danger(data.message);
      setDeleting(null);
      load();
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
    } finally {
      setDeleteSaving(false);
    }
  }

  if (!items && !error) return <div className="rounded-xl bg-white p-5 text-sm text-gray-500 shadow-sm">{t("载入中...", "Loading...")}</div>;
  if (error) return <div className="rounded-xl bg-white p-5 text-sm text-red-600 shadow-sm">{error}</div>;

  const open = items!.filter((r) => r.status !== "COMPLETED" && r.status !== "CANCELLED");
  // 维修待出钱 (docs/RULES.md 第 31 条): 审核通过、有工钱、还没出钱 — paid by person in 报销 › 维修工钱.
  const wagesToPay = items!.filter((r) => !payBlock(r)).length;
  const closed = items!.filter((r) => r.status === "COMPLETED" || r.status === "CANCELLED");

  const closedQ = closedSearch.trim().toLowerCase();
  const filteredClosed = closed.filter((r) => {
    const ymd = (r.resolvedAt ?? r.createdAt).slice(0, 10);
    if (closedPeriod === "month" && ymd.slice(0, 7) !== closedMonth) return false;
    if (closedPeriod === "year" && ymd.slice(0, 4) !== String(closedYear)) return false;
    if (!closedQ) return true;
    return (
      r.requestCode.toLowerCase().includes(closedQ) ||
      (r.contractCode ?? "").toLowerCase().includes(closedQ) ||
      r.roomCode.toLowerCase().includes(closedQ) ||
      codeText.roomSearch(r.roomCode).toLowerCase().includes(closedQ) ||
      r.title.toLowerCase().includes(closedQ) ||
      (r.assignedTo ?? "").toLowerCase().includes(closedQ) ||
      (r.tenantName ?? "").toLowerCase().includes(closedQ)
    );
  });
  const closedYears = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i);

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-5 shadow-sm">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <h3 className="text-base font-semibold text-brand">
            {t(`🔧 报修管理 — 处理中 (${open.length})`, `🔧 Maintenance Management — In Progress (${open.length})`)}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {canAct && (
              <Link
                href="/claims?tab=wages"
                className={`rounded-lg px-2.5 py-2 text-xs font-semibold ${wagesToPay ? "bg-amber-100 text-amber-800 hover:bg-amber-200" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
              >
                {t(`维修待出钱 ${wagesToPay} · 去报销`, `Repairs to pay ${wagesToPay} · Claims`)}
              </Link>
            )}
            {open.length > 1 && (
              <button
                type="button"
                onClick={() => setOpenCards(open.every((r) => openCards.has(r.requestCode)) ? new Set() : new Set(open.map((r) => r.requestCode)))}
                className="rounded-lg px-2.5 py-2 text-xs font-semibold text-brand hover:bg-brand-light"
              >
                {open.every((r) => openCards.has(r.requestCode)) ? t("全部收起", "Fold all") : t("全部展开", "Open all")}
              </button>
            )}
            {canAct && (
              <button onClick={openCreate} className="btn-primary text-sm">
                ➕ {t("开报修", "New Request")}
              </button>
            )}
          </div>
        </div>
        {open.length === 0 && (
          <div className="py-8 text-center text-gray-400">{t("🎉 没有待处理的报修", "🎉 No pending maintenance requests")}</div>
        )}
        <div className="space-y-3">
          {open.map((r) => {
            const next = NEXT_ACTION[r.status];
            const d = draftFor(r);
            const cardOpen = openCards.has(r.requestCode);
            return (
              <div key={r.requestCode} className="rounded-lg border border-gray-200">
                <button
                  type="button"
                  onClick={() => toggleCard(r.requestCode)}
                  aria-expanded={cardOpen}
                  className="flex w-full items-start gap-2 rounded-lg px-3.5 py-2.5 text-left hover:bg-gray-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-gray-400">
                      {r.requestCode} · {fmtDate(r.createdAt)}
                      {r.photos.length > 0 && ` · 📷 ${r.photos.length}`}
                      {r.assignedTo && ` · 🔧 ${r.assignedTo}`}
                    </span>
                    <span className="mt-0.5 block truncate text-sm font-semibold text-gray-900">{r.title}</span>
                    <span className="block truncate text-xs text-gray-600">
                      <Where r={r} />
                    </span>
                  </span>
                  <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[r.status] ?? "bg-gray-100 text-gray-600"}`}>
                    {maintenanceStatusLabel(r.status, locale)}
                  </span>
                  <IconChevronRight size={18} className={`mt-0.5 shrink-0 text-gray-400 transition-transform ${cardOpen ? "-rotate-90" : "rotate-90"}`} />
                </button>
                {cardOpen && (
                <div className="border-t border-gray-100 px-3.5 pb-3.5 pt-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-[220px] flex-1">
                    <div className="text-xs text-gray-400">
                      🧾 {r.requestCode} · {t("收到日期", "Received")} {fmtDate(r.createdAt)}
                      {" · "}
                      {t("开单", "Opened by")}：{r.createdByName ? `${r.createdByName}${r.createdByRole ? `（${ROLE_LABELS[r.createdByRole] ?? r.createdByRole}）` : ""}` : t("不知道（旧的报修）", "unknown (older request)")}
                    </div>
                    <div className="text-sm font-semibold">
                      {r.contractCode && (
                        <>
                          <Link href={`/contracts/${r.contractCode}`} className="text-brand hover:underline">
                            {r.contractCode}
                          </Link>{" "}
                          ·{" "}
                        </>
                      )}
                      <Where r={r} />
                    </div>
                    {r.description && <div className="text-xs text-gray-500 wrap-anywhere">{r.description}</div>}
                    {r.photos.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {r.photos.map((p, i) =>
                          isPdfUrl(p) ? (
                            <a
                              key={i}
                              href={p}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex h-14 w-14 flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-[10px] font-semibold text-brand hover:bg-gray-100"
                            >
                              📄 PDF
                            </a>
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={i}
                              src={p}
                              alt=""
                              onClick={() => setZoomUrl(p)}
                              className="h-14 w-14 cursor-pointer rounded-lg border border-gray-200 object-cover hover:opacity-90"
                            />
                          )
                        )}
                      </div>
                    )}
                  </div>
                  <div className="w-full sm:w-auto sm:min-w-[160px]">
                    <StepTimeline steps={buildSteps(r, locale, t)} />
                  </div>
                </div>

                {(r.workerBeforePhotos.length > 0 || r.workerAfterPhotos.length > 0) && (
                  <div className="mt-2 flex flex-wrap gap-4 border-t border-gray-100 pt-2">
                    {r.workerBeforePhotos.length > 0 && (
                      <div>
                        <div className="mb-1 text-xs text-gray-400">{t("工人拍的 Before", "Worker's Before Photos")}</div>
                        <div className="flex gap-1.5">
                          {r.workerBeforePhotos.map((p, i) =>
                            isPdfUrl(p) ? (
                              <a
                                key={i}
                                href={p}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex h-12 w-12 flex-col items-center justify-center rounded border border-gray-200 bg-gray-50 text-[10px] font-semibold text-brand hover:bg-gray-100"
                              >
                                📄 PDF
                              </a>
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img key={i} src={p} alt="" onClick={() => setZoomUrl(p)} className="h-12 w-12 cursor-pointer rounded object-cover" />
                            )
                          )}
                        </div>
                      </div>
                    )}
                    {r.workerAfterPhotos.length > 0 && (
                      <div>
                        <div className="mb-1 text-xs text-gray-400">{t("工人拍的 After", "Worker's After Photos")}</div>
                        <div className="flex gap-1.5">
                          {r.workerAfterPhotos.map((p, i) =>
                            isPdfUrl(p) ? (
                              <a
                                key={i}
                                href={p}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex h-12 w-12 flex-col items-center justify-center rounded border border-gray-200 bg-gray-50 text-[10px] font-semibold text-brand hover:bg-gray-100"
                              >
                                📄 PDF
                              </a>
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img key={i} src={p} alt="" onClick={() => setZoomUrl(p)} className="h-12 w-12 cursor-pointer rounded object-cover" />
                            )
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {canAct && (
                  <div className="mt-2.5 space-y-2 border-t border-gray-100 pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        className="input min-w-[220px] flex-1 text-xs"
                        placeholder={t("备注给租客看，例如: 配件还没到，预计延迟3天", "Note visible to tenant, e.g.: Parts haven't arrived, expect a 3-day delay")}
                        value={d.note}
                        onChange={(e) => setDraftFor(r.requestCode, { note: e.target.value })}
                      />
                      <button
                        onClick={() => saveNote(r)}
                        className="rounded-md bg-gray-100 px-2.5 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-200"
                      >
                        {t("💾 保存备注", "💾 Save Note")}
                      </button>
                    </div>
                    {r.adminNote && (
                      <div className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
                        {t("📝 租客会看到", "📝 Tenant will see")}: {r.adminNote}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        className="input w-[110px] text-xs"
                        value={d.workerType}
                        onChange={(e) => setDraftFor(r.requestCode, { workerType: e.target.value as "IN_HOUSE" | "OUTSOURCED" })}
                      >
                        <option value="IN_HOUSE">{t("在职员工", "In-house Staff")}</option>
                        <option value="OUTSOURCED">{t("外包", "Outsourced")}</option>
                      </select>
                      {d.workerType === "IN_HOUSE" ? (
                        <select
                          className="input w-[140px] text-xs"
                          value={d.assignedWorkerId}
                          onChange={(e) => setDraftFor(r.requestCode, { assignedWorkerId: e.target.value })}
                        >
                          <option value="">{t("选员工...", "Select worker...")}</option>
                          {workers.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <>
                          {contractors.length > 0 && (
                            <select
                              className="input w-[170px] text-xs"
                              value={d.contractorCode}
                              onChange={(e) => setDraftFor(r.requestCode, { contractorCode: e.target.value, memberCode: "" })}
                            >
                              <option value="">{t("选 Contractor...", "Select contractor...")}</option>
                              {contractors.map((c) => (
                                <option key={c.contractorCode} value={c.contractorCode}>
                                  {c.name}
                                  {c.scope.length ? ` · ${c.scope.join("/")}` : ""}
                                </option>
                              ))}
                              <option value={OTHER}>{t("其他（手填名字）", "Other (type a name)")}</option>
                            </select>
                          )}
                          {(() => {
                            const c = contractors.find((x) => x.contractorCode === d.contractorCode);
                            if (!c || c.members.length === 0) return null;
                            return (
                              <select
                                className="input w-[170px] text-xs"
                                value={d.memberCode}
                                onChange={(e) => setDraftFor(r.requestCode, { memberCode: e.target.value })}
                              >
                                <option value="">{t(`${c.name} 自己做`, `${c.name} itself`)}</option>
                                {c.members.map((m) => (
                                  <option key={m.memberCode} value={m.memberCode}>
                                    {m.kind === "SUBCONTRACTOR" ? t("分包", "Sub") : t("工人", "Worker")}：{m.name}
                                    {m.scope.length ? ` · ${m.scope.join("/")}` : ""}
                                  </option>
                                ))}
                              </select>
                            );
                          })()}
                          {(contractors.length === 0 || d.contractorCode === OTHER) && (
                            <input
                              className="input w-[140px] text-xs"
                              placeholder={t("外包公司/工人名字", "Outsourced company/worker name")}
                              value={d.contractorName}
                              onChange={(e) => setDraftFor(r.requestCode, { contractorName: e.target.value })}
                            />
                          )}
                          {contractors.length === 0 && (
                            <Link href="/technicians" className="text-xs font-semibold text-brand underline">
                              {t("去维修工名单加", "Add to worker list")}
                            </Link>
                          )}
                        </>
                      )}
                      <button
                        onClick={() => saveAssignment(r)}
                        className="rounded-md bg-brand px-2.5 py-1.5 text-xs font-semibold text-white"
                      >
                        {t("指派", "Assign")}
                      </button>
                      {r.assignedTo && (
                        <span className="text-xs text-gray-500">
                          {t("当前", "Current")}: {r.assignedTo}
                          {r.assigneePhone && (
                            <>
                              {" · "}
                              <a href={`tel:${r.assigneePhone}`} className="text-brand underline">
                                📞 {r.assigneePhone}
                              </a>
                            </>
                          )}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {next && (
                        <button
                          onClick={() => patchRequest(r.requestCode, { status: next.status })}
                          className={`rounded-md ${next.color} px-3 py-1.5 text-xs font-semibold text-white`}
                        >
                          {t(next.labelZh, next.labelEn)}
                        </button>
                      )}
                      {r.status === "PENDING_REVIEW" && (
                        <span className="rounded-full bg-purple-50 px-2.5 py-1 text-xs font-semibold text-purple-700">
                          {t("⏳ 已完成，请检查后按「审核通过」", "⏳ Work done — please check, then approve")}
                        </span>
                      )}
                      {(r.status === "IN_PROGRESS" || r.status === "PENDING_REVIEW") && (
                        <>
                          {r.workerType === "OUTSOURCED" ? (
                            <span className="text-xs text-gray-500">
                              {t("工钱", "Wage")}：{r.cost != null ? fmt(r.cost) : "-"} · {t("在 报销 › 维修工钱 核对（照收据 / 报价）", "checked in Claims › Repair wages (per receipt / quotation)")}
                            </span>
                          ) : (
                            <input
                              className="input w-[100px] text-xs"
                              type="number"
                              placeholder={t("费用 RM", "Cost RM")}
                              value={d.cost}
                              onChange={(e) => setDraftFor(r.requestCode, { cost: e.target.value })}
                            />
                          )}
                          {r.invoiceUrl && (
                            isPdfUrl(r.invoiceUrl) ? (
                              <a href={r.invoiceUrl} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-brand underline">
                                {t("📄 查看单据 (PDF)", "📄 View Invoice (PDF)")}
                              </a>
                            ) : (
                              <button onClick={() => setZoomUrl(r.invoiceUrl)} className="text-xs font-semibold text-brand underline">
                                {t("查看单据", "View Invoice")}
                              </button>
                            )
                          )}
                          {r.status === "IN_PROGRESS" ? (
                            <button
                              onClick={() => markDone(r)}
                              className="rounded-md bg-green-700 px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              {t("✅ 完成（交去审核）", "✅ Done (send for review)")}
                            </button>
                          ) : (
                            <button
                              onClick={() => complete(r)}
                              className="rounded-md bg-green-700 px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              {t("✅ 审核通过 · 已完成", "✅ Approve · Completed")}
                            </button>
                          )}
                        </>
                      )}
                      {r.workerType === "OUTSOURCED" && r.assignedTo && (
                        <>
                          <button onClick={() => sendUploadLink(r)} className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-semibold text-white">
                            📲 {r.hasUploadLink ? t("WhatsApp 再发上传链接", "WhatsApp the upload link again") : t("WhatsApp 上传链接给师傅", "WhatsApp upload link to worker")}
                          </button>
                          {r.hasUploadLink && (
                            <button onClick={() => voidUploadLink(r)} className="rounded-md bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-600">
                              {t("作废链接", "Void link")}
                            </button>
                          )}
                          <Link href={`/claims?tab=wages&job=${r.requestCode}`} className="rounded-md bg-brand-light px-3 py-1.5 text-xs font-semibold text-brand">
                            {t("自己去报销上传", "Upload in Claims myself")}
                          </Link>
                        </>
                      )}
                      <button
                        onClick={() => patchRequest(r.requestCode, { status: "CANCELLED" })}
                        className="rounded-md bg-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600"
                      >
                        {t("取消", "Cancel")}
                      </button>
                      <button
                        onClick={() => openEdit(r)}
                        className="rounded-md bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-600"
                      >
                        ✏️ {t("编辑", "Edit")}
                      </button>
                      <button
                        onClick={() => setDeleting(r)}
                        className="rounded-md bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                      >
                        🗑️ {t("删除", "Delete")}
                      </button>
                    </div>
                  </div>
                )}
                </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {closed.length > 0 && (
        <div className="rounded-xl bg-white p-5 shadow-sm">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <h3 className="text-base font-semibold text-gray-500">📁 {t("已结束", "Closed")}</h3>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex gap-1.5">
                {(["month", "year", "all"] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => setClosedPeriod(p)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      closedPeriod === p ? "bg-brand text-white" : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    {p === "month" ? t("本月", "This Month") : p === "year" ? t("本年", "This Year") : t("全部", "All Time")}
                  </button>
                ))}
              </div>
              {closedPeriod === "month" && (
                <input
                  type="month"
                  value={closedMonth}
                  onChange={(e) => setClosedMonth(e.target.value)}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
                />
              )}
              {closedPeriod === "year" && (
                <select
                  value={closedYear}
                  onChange={(e) => setClosedYear(Number(e.target.value))}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
                >
                  {closedYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              )}
              <input
                value={closedSearch}
                onChange={(e) => setClosedSearch(e.target.value)}
                placeholder={t("🔍 搜合同/房间/标题/员工...", "🔍 Search contract/room/title/worker...")}
                className="input w-[220px] text-sm"
              />
            </div>
          </div>
          <div className="mb-2 text-xs text-gray-500">
            {filteredClosed.length === closed.length
              ? t(`共 ${closed.length} 笔`, `${closed.length} total`)
              : t(`共 ${filteredClosed.length} 笔 (全部 ${closed.length} 笔中)`, `${filteredClosed.length} shown (of ${closed.length} total)`)}
          </div>
          {filteredClosed.length === 0 && (
            <div className="py-6 text-center text-sm text-gray-400">{t("没有符合条件的记录", "No records match your filters")}</div>
          )}
          <div className="space-y-2">
            {filteredClosed.map((r) => {
              const costUnpaid = r.cost != null && !r.costPaidAt;
              return (
                <div key={r.requestCode} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-50 py-2 text-sm last:border-none">
                  <div>
                    <span className="text-gray-400">{r.requestCode} · </span>
                    {r.contractCode && <b>{r.contractCode} · </b>}
                    <Where r={r} /> · {r.title}
                    {r.assignedTo && <span className="text-gray-400"> · {r.assignedTo}</span>}
                    {r.cost != null && (
                      <span className={costUnpaid ? "font-semibold text-amber-600" : "text-gray-500"}>
                        {" "}
                        · {fmt(r.cost)} ({costUnpaid ? t("待出钱", "Unpaid") : t("已出钱", "Paid")})
                      </span>
                    )}
                    <span className="text-gray-400"> · {fmtDate(r.resolvedAt ?? r.createdAt)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.wagePayoutCode && (
                      <Link href={`/repair-vouchers/${r.wagePayoutCode}`} className="text-xs font-semibold text-brand underline">
                        {r.wagePayoutCode}
                      </Link>
                    )}
                    {canAct && (
                      <button
                        onClick={() => openEdit(r)}
                        className="rounded-md bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-200"
                      >
                        ✏️ {t("编辑", "Edit")}
                      </button>
                    )}
                    {canAct && (
                      <button
                        onClick={() => setDeleting(r)}
                        className="rounded-md bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                      >
                        🗑️ {t("删除", "Delete")}
                      </button>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        r.status === "COMPLETED" ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-500"
                      }`}
                    >
                      {maintenanceStatusLabel(r.status, locale)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {zoomUrl && <Lightbox src={zoomUrl} alt={t("报修照片", "Maintenance Photo")} onClose={() => setZoomUrl(null)} />}

      {creating && (
        <Modal onClose={() => setCreating(false)}>
          <h3 className="mb-3.5 text-lg font-bold text-brand">🔧 {t("开报修", "New Maintenance Request")}</h3>
          <div className="space-y-3">
            <div>
              <UnitRoomSelect
                units={tree ?? []}
                value={mtcePick}
                onChange={setMtcePick}
                rooms="optional"
                roomFilter={notCarpark}
                extraRooms={extraRooms}
                roomLabelText={t("房间 / 区域", "Room / area")}
                roomText={roomText}
              />
              <p className="mt-1 text-xs text-gray-400">
                {t(
                  "客厅、厨房、厕所选「公共区域」；整个单位的问题（例如总水管）选「整个单位」；空房坏东西也可以选那间房",
                  "Living room, kitchen, toilet → 公共区域; a whole-unit problem (e.g. the main pipe) → 整个单位; a vacant room can be picked too"
                )}
              </p>
            </div>
            <div>
              <label className="mb-1.5 block text-sm text-gray-600">{t("标题", "Title")}</label>
              <input
                className="input"
                placeholder={t("标题，例如: 冷气不制冷", "Title, e.g.: Air-cond not cooling")}
                value={createForm.title}
                onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm text-gray-600">{t("详细说明 (可选)", "Details (optional)")}</label>
              <textarea
                className="input"
                rows={2}
                value={createForm.description}
                onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm text-gray-600">{t("照片 (可选，最多3张)", "Photos (optional, up to 3)")}</label>
              <FilePicker
                onFiles={(f) => f[0] && addCreatePhoto(f[0])}
                accept="image/*,application/pdf"
                size="sm"
              />
              {createPhotos.length > 0 && (
                <div className="mt-2 flex gap-2">
                  {createPhotos.map((p, i) =>
                    isPdfUrl(p) ? (
                      <div
                        key={i}
                        className="flex h-14 w-14 flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-[10px] font-semibold text-brand"
                      >
                        📄 PDF
                      </div>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={p} alt="" className="h-14 w-14 rounded-lg object-cover" />
                    )
                  )}
                </div>
              )}
            </div>
            <button onClick={submitCreate} disabled={createSaving} className="btn-primary w-full">
              {createSaving ? t("提交中...", "Submitting...") : t("提交报修", "Submit Request")}
            </button>
          </div>
        </Modal>
      )}

      {editing && (
        <Modal onClose={() => setEditing(null)}>
          <h3 className="mb-3.5 text-lg font-bold text-brand">✏️ {t("编辑报修单", "Edit Maintenance Request")}</h3>
          <div className="space-y-3">
            <UnitRoomSelect
              units={tree ?? []}
              value={editPick}
              onChange={setEditPick}
              rooms="optional"
              roomFilter={notCarpark}
              extraRooms={extraRooms}
              roomLabelText={t("房间 / 区域", "Room / area")}
              roomText={roomText}
            />
            <div>
              <label className="mb-1.5 block text-sm text-gray-600">{t("标题", "Title")}</label>
              <input
                className="input"
                value={editForm.title}
                onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm text-gray-600">{t("详细说明", "Details")}</label>
              <textarea
                className="input"
                rows={2}
                value={editForm.description}
                onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm text-gray-600">{t("费用 RM", "Cost RM")}</label>
              <input
                type="number"
                className="input"
                disabled={!!editing.costPaidAt}
                value={editForm.cost}
                onChange={(e) => setEditForm({ ...editForm, cost: e.target.value })}
              />
              {editing.costPaidAt && (
                <p className="mt-1 text-xs text-gray-400">
                  {t("已经出过钱了，费用不能再改 (已经登记了对应的支出)", "Already paid out — cost can't be changed (a matching Expense is already booked)")}
                </p>
              )}
            </div>
            <button onClick={saveEdit} disabled={editSaving} className="btn-primary w-full">
              {editSaving ? t("保存中...", "Saving...") : t("保存", "Save")}
            </button>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        open={!!deleting}
        danger
        title={t("删除报修单", "Delete Maintenance Request")}
        message={t(
          `确定要删除报修单 ${deleting?.requestCode} (${deleting?.title}) 吗？此操作不能撤销。${
            deleting?.cost != null && deleting?.costPaidAt ? "这张已经出过钱了，已登记的支出不会被删除。" : ""
          }`,
          `Delete maintenance request ${deleting?.requestCode} (${deleting?.title})? This can't be undone.${
            deleting?.cost != null && deleting?.costPaidAt ? " This one was already paid out — the Expense it booked won't be removed." : ""
          }`
        )}
        confirmLabel={deleteSaving ? t("删除中...", "Deleting...") : t("确定删除", "Confirm Delete")}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

/** Where the repair is: a room (and who lives there, or 空房), or a unit's 整个单位 / 公共区域. */
function Where({ r }: { r: MaintenanceRow }) {
  const { t } = useLanguage();
  const area = maintenanceAreaLabel(r.area, t);
  if (area) {
    return (
      <>
        {r.propertyCode ? <UnitRef propertyCode={r.propertyCode} fallback /> : <RoomRef roomCode={r.roomCode} fallback />} · <span className="font-semibold text-amber-700">{area}</span>
      </>
    );
  }
  return (
    <>
      <RoomRef roomCode={r.roomCode} fallback /> · {r.tenantName ?? (r.contractCode ? "" : <span className="text-gray-500">{t("空房", "Vacant")}</span>)}
    </>
  );
}
