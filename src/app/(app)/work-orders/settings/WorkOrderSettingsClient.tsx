"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { CARD, CardTitle, PageNote, PageTitle } from "@/components/PageUI";
import { IconChevronLeft } from "@/components/icons";
import { fmtDate } from "@/lib/format";
import { DEFAULT_ACCESS_RULES, GENERAL_ACCESS, type ApprovalSettings } from "@/lib/workOrders";
import { api } from "../ui";

interface Building {
  id: string;
  name: string;
  code: string | null;
  holidayRegion: string | null;
  accessRules: string | null;
  region: "KL" | "PENANG";
  rulesShown: string;
}
interface Holiday {
  id: string;
  date: string;
  region: string;
  name: string;
}
interface Data {
  settings: ApprovalSettings;
  bigApproverIds: string[];
  people: { id: string; name: string }[];
  buildings: Building[];
  holidays: Holiday[];
}

/** 维修工单 → 设定: 批准门槛 (amounts still open, can be off), each building's 公共假期 and
 * 进出规定, and the public holiday list. */
export default function WorkOrderSettingsClient() {
  const { t } = useLanguage();
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [a, setA] = useState<ApprovalSettings | null>(null);
  const [h, setH] = useState({ date: "", region: "BOTH", name: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<Data>("/api/work-orders/settings", "GET");
    if (!r.success) return;
    setD(r);
    setA(r.settings);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function put(body: unknown) {
    setBusy(true);
    const r = await api("/api/work-orders/settings", "PUT", body);
    setBusy(false);
    if (r.success) toast.success(r.message || "✅");
    else toast.danger(r.message || "");
    if (r.success) await load();
    return r.success;
  }

  if (!d || !a) return <PageNote>{t("载入中...", "Loading...")}</PageNote>;
  const label = "mb-1 block text-sm text-gray-600";
  const years = [...new Set(d.holidays.map((x) => x.date.slice(0, 4)))];

  return (
    <div className="space-y-3">
      <Link href="/work-orders" className="inline-flex items-center gap-0.5 text-sm text-gray-500 hover:text-brand">
        <IconChevronLeft size={16} />
        {t("维修工单", "Work orders")}
      </Link>
      <PageTitle title={t("维修工单设定", "Work order settings")} subtitle={t("批准门槛、各楼盘的公共假期和进出规定", "Approval threshold, holidays and access rules")} />

      <div className={CARD}>
        <CardTitle title={t("批准门槛", "Approval threshold")} sub={t("数目暂时开放（SOP 第 6 部分只是参考）。关掉 = 负责人批就可以", "Off = the order's owner approves any amount")} />
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={a.enabled} onChange={(e) => setA({ ...a, enabled: e.target.checked })} />
            {t("开启批准门槛", "Turn on")}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className={label}>{t("负责人自己批：RM 以下（含）", "Owner alone up to RM")}</span>
              <input className="input" inputMode="decimal" value={a.selfLimit} disabled={!a.enabled} onChange={(e) => setA({ ...a, selfLimit: Number(e.target.value) || 0 })} />
            </label>
            <label className="block">
              <span className={label}>{t("要 2 个报价：RM 以上", "2 quotes above RM")}</span>
              <input className="input" inputMode="decimal" value={a.twoQuotesAbove} disabled={!a.enabled} onChange={(e) => setA({ ...a, twoQuotesAbove: Number(e.target.value) || 0 })} />
            </label>
          </div>
          <div>
            <span className={label}>{t("超过门槛谁批（负责人 + 这个人）", "Who approves above it")}</span>
            <div className="space-y-1">
              {d.people.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={!a.enabled}
                    checked={a.approverIds.length ? a.approverIds.includes(p.id) : d.bigApproverIds.includes(p.id)}
                    onChange={(e) => {
                      const base = a.approverIds.length ? a.approverIds : d.bigApproverIds;
                      setA({ ...a, approverIds: e.target.checked ? [...base, p.id] : base.filter((x) => x !== p.id) });
                    }}
                  />
                  {p.name}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-gray-400">{t("没勾 = 主要身份是 Boss 的人（Chloe）", "None ticked = whoever's main role is Boss")}</p>
          </div>
          <button type="button" disabled={busy} onClick={() => put({ approval: a })} className="btn-primary text-sm">
            {t("保存门槛", "Save")}
          </button>
        </div>
      </div>

      <div className={CARD}>
        <CardTitle title={t("各楼盘的维修规定", "Per building")} sub={t("公共假期跟哪里、进出规定（会印在派工单）。没设 = 照 SOP：1W、GT1 跟槟城，其他 KL", "Holidays region and access rules")} />
        <div className="space-y-3">
          {d.buildings.map((b) => (
            <BuildingRow key={b.id} b={b} busy={busy} put={put} t={t} />
          ))}
        </div>
      </div>

      <div className={CARD}>
        <CardTitle title={t("公共假期", "Public holidays")} sub={t("回教节日要等官方确认；cuti ganti 是按规定算的，请对照州政府公布的", "Islamic dates subject to confirmation")} />
        <div className="mb-3 grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[auto_auto_1fr_auto]">
          <input type="date" className="input" value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} />
          <select className="input" value={h.region} onChange={(e) => setH({ ...h, region: e.target.value })}>
            <option value="BOTH">KL + {t("槟城", "Penang")}</option>
            <option value="KL">KL</option>
            <option value="PENANG">{t("槟城", "Penang")}</option>
          </select>
          <input className="input" value={h.name} placeholder={t("假期名字", "Name")} onChange={(e) => setH({ ...h, name: e.target.value })} />
          <button
            type="button"
            disabled={busy || !h.date || !h.name.trim()}
            onClick={async () => {
              if (await put({ addHoliday: h })) setH({ date: "", region: "BOTH", name: "" });
            }}
            className="btn-primary text-sm"
          >
            {t("加", "Add")}
          </button>
        </div>
        {years.map((y) => (
          <div key={y} className="mb-2">
            <div className="mb-1 text-xs font-medium text-gray-500">{y}</div>
            <ul className="divide-y divide-gray-50 text-sm">
              {d.holidays
                .filter((x) => x.date.startsWith(y))
                .map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 py-1">
                    <span>
                      {fmtDate(x.date)} · <span className="text-xs text-gray-400">{x.region === "PENANG" ? t("槟城", "Penang") : "KL"}</span> · {x.name}
                    </span>
                    <button type="button" disabled={busy} onClick={() => put({ removeHoliday: x.id })} className="text-xs text-rose-600">
                      {t("删", "Remove")}
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function BuildingRow({ b, busy, put, t }: { b: Building; busy: boolean; put: (body: unknown) => Promise<boolean>; t: (zh: string, en: string) => string }) {
  const [region, setRegion] = useState(b.holidayRegion ?? "");
  const [rules, setRules] = useState(b.accessRules ?? "");
  const fallback = DEFAULT_ACCESS_RULES[(b.code ?? "").toUpperCase()] ?? GENERAL_ACCESS;
  const changed = region !== (b.holidayRegion ?? "") || rules !== (b.accessRules ?? "");
  return (
    <div className="rounded-xl border border-gray-100 p-3">
      <div className="text-sm font-medium text-gray-900">
        {b.name} {b.code && <span className="text-xs text-gray-400">{b.code}</span>}
      </div>
      <div className="mt-1.5 grid gap-2 sm:grid-cols-[10rem_1fr]">
        <select className="input text-sm" value={region} onChange={(e) => setRegion(e.target.value)} aria-label={t("公共假期", "Holidays")}>
          <option value="">
            {t("照 SOP", "SOP default")}（{b.region === "PENANG" && !b.holidayRegion ? t("槟城", "Penang") : !b.holidayRegion ? "KL" : "—"}）
          </option>
          <option value="KL">KL</option>
          <option value="PENANG">{t("槟城", "Penang")}</option>
        </select>
        <input className="input text-sm" value={rules} placeholder={fallback} onChange={(e) => setRules(e.target.value)} aria-label={t("进出规定", "Access rules")} />
      </div>
      {changed && (
        <button type="button" disabled={busy} onClick={() => put({ building: { id: b.id, holidayRegion: region || null, accessRules: rules.trim() || null } })} className="btn-primary mt-2 text-sm">
          {t("保存", "Save")}
        </button>
      )}
    </div>
  );
}
