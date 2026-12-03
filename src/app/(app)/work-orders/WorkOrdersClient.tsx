"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/LanguageProvider";
import { PageTitle, PageNote, PillSwitch, CARD } from "@/components/PageUI";
import Pill from "@/components/Pill";
import { IconPlus, IconChevronRight } from "@/components/icons";
import { fmtDate, fmtMoney } from "@/lib/format";
import { useCodeText } from "@/components/RoomRef";
import { OPEN_STATUSES, URGENCIES, URGENCY, STATUS_LABEL, type WorkOrderStatus } from "@/lib/workOrders";
import type { WorkOrderRow } from "@/lib/workOrderServer";
import { api, StatusPill, UrgencyPill } from "./ui";
import NewWorkOrderSheet, { type Prefill } from "./NewWorkOrderSheet";

type Tab = "open" | "overdue" | "followUp" | WorkOrderStatus | "all";

export default function WorkOrdersClient({ me, prefill }: { me: string; prefill: Prefill | null }) {
  const { t } = useLanguage();
  const router = useRouter();
  const codeText = useCodeText();
  const [rows, setRows] = useState<WorkOrderRow[] | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("open");
  const [building, setBuilding] = useState("");
  const [assignee, setAssignee] = useState("");
  const [urgency, setUrgency] = useState("");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(!!prefill);

  const load = useCallback(async () => {
    const d = await api<{ orders: WorkOrderRow[]; assignees: { id: string; name: string }[] }>("/api/work-orders", "GET");
    if (!d.success) return setError(d.message || t("载入失败", "Couldn't load"));
    setRows(d.orders);
    setPeople(d.assignees);
  }, [t]);

  useEffect(() => {
    // setState happens after the fetch's await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const buildings = useMemo(() => [...new Set((rows ?? []).map((r) => r.buildingName ?? r.propertyCode))].sort(), [rows]);
  const counts = useMemo(() => {
    const r = rows ?? [];
    return {
      open: r.filter((o) => (OPEN_STATUSES as string[]).includes(o.status)).length,
      overdue: r.filter((o) => o.overdue).length,
      followUp: r.filter((o) => o.followUpDue).length,
    };
  }, [rows]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? []).filter((o) => {
      if (tab === "open" && !(OPEN_STATUSES as string[]).includes(o.status)) return false;
      if (tab === "overdue" && !o.overdue) return false;
      if (tab === "followUp" && !o.followUpDue) return false;
      if (tab !== "open" && tab !== "overdue" && tab !== "followUp" && tab !== "all" && o.status !== tab) return false;
      if (building && (o.buildingName ?? o.propertyCode) !== building) return false;
      if (assignee && o.assigneeId !== assignee) return false;
      if (urgency && String(o.urgency) !== urgency) return false;
      if (needle) {
        const hay = [o.code, o.problem, o.roomRef, o.unitRef, o.roomCode ?? "", codeText.room(o.roomCode), o.contractorName ?? "", o.assigneeName].join(" ").toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [rows, tab, building, assignee, urgency, q, codeText]);

  if (error) return <PageNote tone="error">{error}</PageNote>;

  const tabs: { key: Tab; label: string }[] = [
    { key: "open", label: `${t("处理中", "Open")} ${counts.open}` },
    ...(counts.overdue ? [{ key: "overdue" as Tab, label: `${t("逾期", "Overdue")} ${counts.overdue}` }] : []),
    ...(counts.followUp ? [{ key: "followUp" as Tab, label: `${t("7 天跟进", "7-day follow-up")} ${counts.followUp}` }] : []),
    ...(Object.keys(STATUS_LABEL) as WorkOrderStatus[]).map((s) => ({ key: s as Tab, label: t(STATUS_LABEL[s].zh, STATUS_LABEL[s].en) })),
    { key: "all", label: t("全部", "All") },
  ];

  return (
    <div className="space-y-3">
      <PageTitle
        title={t("维修工单", "Work orders")}
        count={rows ? counts.open : undefined}
        subtitle={t("每一单从报修到结案：批准、permit、派工、验收、付款", "Every repair from report to close: approval, permit, dispatch, check, payment")}
        action={
          <button type="button" onClick={() => setCreating(true)} className="btn-primary flex items-center gap-1 text-sm">
            <IconPlus size={16} />
            {t("开工单", "New")}
          </button>
        }
      />
      <div className="flex flex-wrap gap-2 text-xs">
        <Link href="/work-orders/contractors" className="rounded-full bg-white px-3 py-1.5 text-gray-700 shadow-sm hover:bg-gray-50">
          {t("师傅资料库", "Contractors")}
        </Link>
        <Link href="/work-orders/settings" className="rounded-full bg-white px-3 py-1.5 text-gray-700 shadow-sm hover:bg-gray-50">
          {t("设定：批准门槛 · 假期 · 进出规定", "Settings")}
        </Link>
        <Link href="/maintenance" className="rounded-full bg-white px-3 py-1.5 text-gray-700 shadow-sm hover:bg-gray-50">
          {t("租客报修", "Tenant reports")}
        </Link>
      </div>

      {(counts.overdue > 0 || counts.followUp > 0) && (
        <div className="space-y-1.5">
          {counts.overdue > 0 && (
            <button type="button" onClick={() => setTab("overdue")} className="block w-full rounded-xl bg-rose-50 px-3 py-2 text-left text-sm text-rose-700">
              {t(`${counts.overdue} 张工单超过时限还没派工`, `${counts.overdue} past their time limit, not dispatched`)}
            </button>
          )}
          {counts.followUp > 0 && (
            <button type="button" onClick={() => setTab("followUp")} className="block w-full rounded-xl bg-amber-50 px-3 py-2 text-left text-sm text-amber-800">
              {t(`${counts.followUp} 张结案满 7 天，要问 tenant 有没有复发`, `${counts.followUp} closed 7 days ago — ask the tenant`)}
            </button>
          )}
        </div>
      )}

      <PillSwitch items={tabs} value={tab} onChange={setTab} label={t("状态", "Status")} />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <select className="input text-sm" value={building} onChange={(e) => setBuilding(e.target.value)} aria-label={t("楼盘", "Building")}>
          <option value="">{t("全部楼盘", "All buildings")}</option>
          {buildings.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <select className="input text-sm" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label={t("负责人", "Owner")}>
          <option value="">{t("全部负责人", "Everyone")}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="input text-sm" value={urgency} onChange={(e) => setUrgency(e.target.value)} aria-label={t("紧急程度", "Urgency")}>
          <option value="">{t("全部紧急程度", "Any urgency")}</option>
          {URGENCIES.map((u) => (
            <option key={u} value={u}>
              {u} {t(URGENCY[u].zh, URGENCY[u].en)}
            </option>
          ))}
        </select>
        <input className="input text-sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("搜编号 / Room code / 问题 / 师傅", "Search")} />
      </div>

      {!rows ? (
        <PageNote>{t("载入中...", "Loading...")}</PageNote>
      ) : shown.length === 0 ? (
        <PageNote>{t("没有工单", "No work orders")}</PageNote>
      ) : (
        <div className="space-y-2">
          {shown.map((o) => (
            <Link key={o.code} href={`/work-orders/${o.code}`} className={`${CARD} flex items-center gap-3 hover:bg-gray-50`}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-gray-400">{o.code}</span>
                  <StatusPill status={o.status} t={t} />
                  <UrgencyPill urgency={o.urgency} t={t} />
                  {o.overdue && <Pill tone="rose">{t("逾期", "Overdue")}</Pill>}
                  {o.ownerConsentNeeded && <Pill tone="amber">{t("等 owner 同意", "Owner consent")}</Pill>}
                  {o.followUpDue && <Pill tone="amber">{t("7 天跟进", "Follow up")}</Pill>}
                </div>
                <div className="mt-0.5 truncate text-sm font-medium text-gray-900">
                  {o.roomRef} · {o.problem}
                </div>
                <div className="text-xs text-gray-500">
                  {o.buildingName ?? o.propertyCode} · {t("负责", "Owner")} {o.assigneeName}
                  {o.contractorName ? ` · ${o.contractorName}` : o.workerType === "IN_HOUSE" ? ` · ${t("内部", "In-house")}` : ""}
                  {o.startDate ? ` · ${t("开工", "Start")} ${fmtDate(o.startDate)} ${o.startTime ?? ""}` : ` · ${t("报修", "Reported")} ${fmtDate(o.reportedDate)}`}
                  {o.actualCost !== null ? ` · ${fmtMoney(o.actualCost)}` : o.quoteAmount !== null ? ` · ${t("报价", "Quote")} ${fmtMoney(o.quoteAmount)}` : ""}
                </div>
              </div>
              <IconChevronRight size={18} className="shrink-0 text-gray-300" />
            </Link>
          ))}
        </div>
      )}

      <NewWorkOrderSheet
        open={creating}
        me={me}
        people={people}
        prefill={prefill}
        onClose={() => {
          setCreating(false);
          if (prefill) window.history.replaceState(null, "", "/work-orders");
        }}
        onCreated={(code) => router.push(`/work-orders/${code}`)}
      />
    </div>
  );
}
