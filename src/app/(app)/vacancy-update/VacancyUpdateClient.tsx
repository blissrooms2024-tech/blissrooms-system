"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { CardTitle, PageNote, PageTitle } from "@/components/PageUI";
import { IconChat, IconCheck, IconCopy, IconRefresh, IconSliders } from "@/components/icons";
import type { VacancySettings } from "@/lib/vacancyUpdateServer";

interface Data {
  today: string;
  text: string;
  textNoLinks: string;
  counts: { now: number; soon: number };
  settings: VacancySettings;
}

/**
 * 空房 Update (docs/RULES.md 第 25 条): today's vacant rooms + rooms coming free in the next 60
 * days, written out in the WhatsApp format the team posts in the agents' groups — copy, paste, send.
 */
export default function VacancyUpdateClient() {
  const { t } = useLanguage();
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [links, setLinks] = useState(true);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);

  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let live = true;
    fetch("/api/vacancy-update", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        setError(d.success ? null : d.message);
        if (d.success) setData(d);
      })
      .catch(() => live && setError(t("读取失败", "Couldn't load")));
    return () => {
      live = false;
    };
  }, [t, reloadKey]);

  const text = data ? (links ? data.text : data.textNoLinks) : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    toast.success(t("已复制，去 WhatsApp 贴上就可以", "Copied — paste it in WhatsApp"));
    setTimeout(() => setCopied(false), 2500);
  }

  // Only 楼盘 that are in today's post — a 楼盘 on the list with no vacant room doesn't need a link yet.
  const missing = useMemo(() => {
    if (!data) return 0;
    return data.settings.buildings.filter((b) => !b.mapsLink && data.text.includes(`📍 *${b.listingName?.trim() || b.name}*`)).length;
  }, [data]);

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <PageTitle
        title={t("空房 Update", "Vacancy Update")}
        count={data ? data.counts.now + data.counts.soon : undefined}
        subtitle={t("现在的空房 + 60 天内到期的房，排好 WhatsApp 格式，复制发到 Agent 群", "Vacant now + rooms freeing up in 60 days, in WhatsApp format for the agent groups")}
        action={
          <button type="button" onClick={() => setEditing(true)} className="btn-soft flex items-center gap-1.5" disabled={!data}>
            <IconSliders size={16} />
            {t("设定", "Settings")}
          </button>
        }
      />

      {error && <PageNote tone="error">{error}</PageNote>}
      {!data && !error && <PageNote>{t("读取中...", "Loading...")}</PageNote>}

      {data && (
        <>
          <div className="card">
            <CardTitle
              title={t("今天要发的", "Today's post")}
              sub={t(`空房 ${data.counts.now} 间 · 快到期 ${data.counts.soon} 间（括号里是哪天开始可以入住）`, `${data.counts.now} vacant · ${data.counts.soon} coming free (date in brackets = available from)`)}
              action={
                <button type="button" onClick={load} className="rounded-full p-1.5 text-gray-500 hover:bg-gray-100" aria-label={t("重新整理", "Refresh")}>
                  <IconRefresh size={18} />
                </button>
              }
            />
            <label className="mb-3 flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={links} onChange={(e) => setLinks(e.target.checked)} className="h-4 w-4 accent-[var(--color-brand)]" />
              {t("加 Google Maps 链接", "Include Google Maps links")}
            </label>
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-2xl bg-[#dcf8c6] p-4 font-sans text-[13px] leading-relaxed text-gray-900">{text}</pre>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={copy} className="btn-primary flex items-center justify-center gap-1.5">
                {copied ? <IconCheck size={18} /> : <IconCopy size={18} />}
                {copied ? t("已复制", "Copied") : t("复制", "Copy")}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(text)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-soft flex items-center justify-center gap-1.5"
              >
                <IconChat size={18} />
                {t("发到 WhatsApp", "Send on WhatsApp")}
              </a>
            </div>
          </div>

          <div className="card text-xs leading-relaxed text-gray-500">
            <p>{t("· 只列 Agent 看得到的单位（测试、装修中、停用的不列）；已经有人订（Booking）、维修中、储物的房不列。", "· Only units agents can see (not testing, setup or inactive); booked, under-repair and storage rooms are left out.")}</p>
            <p>{t("· 快到期 = 60 天内到期，租客要续约的不列；租客说不续约的，不到 60 天也会列（跟 Agent「空房」页一样）。", "· Coming free = ending within 60 days, not if the tenant is renewing; listed earlier once the tenant says they won't renew (same as the Agent Vacant Rooms page).")}</p>
            <p>{t("· 房型、有没有冷气、租金照「全部房间」里的资料；要改请去改房间。", "· Room type, aircon and rent come from All rooms — edit the room to change them.")}</p>
            {missing > 0 && <p className="text-amber-700">{t(`· 有 ${missing} 个楼盘还没有 Google Maps 链接，按「设定」加上。`, `· ${missing} buildings have no Google Maps link yet — add it in Settings.`)}</p>}
          </div>
        </>
      )}

      {editing && data && (
        <SettingsSheet
          settings={data.settings}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            load();
          }}
        />
      )}
    </div>
  );
}

function SettingsSheet({ settings, onClose, onSaved }: { settings: VacancySettings; onClose: () => void; onSaved: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [buildings, setBuildings] = useState(settings.buildings);
  const [units, setUnits] = useState(settings.units);
  const [saving, setSaving] = useState(false);

  async function save() {
    const was = new Map(settings.buildings.map((b) => [b.key, b]));
    const wasU = new Map(settings.units.map((u) => [u.id, u]));
    const bChanged = buildings.filter((b) => {
      const o = was.get(b.key);
      return (o?.listingName ?? "") !== (b.listingName ?? "") || (o?.mapsLink ?? "") !== (b.mapsLink ?? "");
    });
    const uChanged = units.filter((u) => {
      const o = wasU.get(u.id);
      return (o?.listingLabel ?? "") !== (u.listingLabel ?? "") || o?.listingHidden !== u.listingHidden;
    });
    if (!bChanged.length && !uChanged.length) return onClose();
    setSaving(true);
    try {
      const res = await fetch("/api/vacancy-update", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buildings: bChanged.map((b) => ({ key: b.key, listingName: b.listingName, mapsLink: b.mapsLink })),
          units: uChanged.map((u) => ({ id: u.id, listingLabel: u.listingLabel, listingHidden: u.listingHidden })),
        }),
      });
      const d = await res.json().catch(() => ({ success: false, message: t("系统出错", "System error") }));
      if (!d.success) return toast.danger(d.message);
      toast.success(d.message);
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  const setB = (key: string, patch: Partial<VacancySettings["buildings"][number]>) => setBuildings((l) => l.map((b) => (b.key === key ? { ...b, ...patch } : b)));
  const setU = (id: string, patch: Partial<VacancySettings["units"][number]>) => setUnits((l) => l.map((u) => (u.id === id ? { ...u, ...patch } : u)));

  return (
    <Sheet
      open
      tall
      onClose={() => !saving && onClose()}
      title={t("空房 Update 设定", "Vacancy Update settings")}
      footer={
        <button type="button" onClick={save} disabled={saving} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
          <IconCheck size={18} />
          {saving ? t("保存中...", "Saving...") : t("保存", "Save")}
        </button>
      }
    >
      <h3 className="mb-1 text-sm font-semibold text-gray-900">{t("楼盘", "Buildings")}</h3>
      <p className="mb-2 text-xs text-gray-500">{t("发出去的名字（空 = 用楼盘名字）和 Google Maps 链接", "Name in the post (empty = building name) and Google Maps link")}</p>
      <div className="space-y-3">
        {buildings.map((b) => (
          <div key={b.key} className="rounded-xl bg-gray-50 p-3">
            <div className="mb-1.5 text-sm font-medium text-gray-800">{b.name}</div>
            <input
              value={b.listingName ?? ""}
              onChange={(e) => setB(b.key, { listingName: e.target.value })}
              placeholder={t(`发出去的名字，例：${b.name}, Cheras`, `Name in the post, e.g. ${b.name}, Cheras`)}
              className="input mb-2"
            />
            <input value={b.mapsLink ?? ""} onChange={(e) => setB(b.key, { mapsLink: e.target.value })} placeholder="https://maps.app.goo.gl/…" className="input" inputMode="url" />
          </div>
        ))}
      </div>

      <h3 className="mb-1 mt-5 text-sm font-semibold text-gray-900">{t("单位", "Units")}</h3>
      <p className="mb-2 text-xs text-gray-500">{t("写在 LVL 后面，例：Mix Race Male Unit、Female Unit。不想放进 Update 的单位，把勾拿掉。", "Written after LVL, e.g. Mix Race Male Unit, Female Unit. Untick a unit to leave it out.")}</p>
      <div className="space-y-2">
        {units.map((u) => (
          <div key={u.id} className="rounded-xl bg-gray-50 p-3">
            <label className="mb-1.5 flex items-center gap-2 text-sm text-gray-800">
              <input type="checkbox" checked={!u.listingHidden} onChange={(e) => setU(u.id, { listingHidden: !e.target.checked })} className="h-4 w-4 accent-[var(--color-brand)]" />
              <span className="font-medium">{u.buildingName}</span>
              <span className="text-gray-500">{u.unitNo ?? u.propertyCode}</span>
            </label>
            <input
              value={u.listingLabel ?? ""}
              onChange={(e) => setU(u.id, { listingLabel: e.target.value })}
              placeholder="Mix Race Male Unit"
              disabled={u.listingHidden}
              className="input disabled:bg-gray-100"
            />
          </div>
        ))}
      </div>
    </Sheet>
  );
}
