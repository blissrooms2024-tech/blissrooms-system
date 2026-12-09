"use client";

import { useState } from "react";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import Pill from "@/components/Pill";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { IconCheck, IconPlus, IconRefresh, IconTrash } from "@/components/icons";
import type { RepeatView } from "@/lib/todos";

type Person = { id: string; name: string; role: string };
const CARD = "rounded-2xl bg-white shadow-[0_1px_2px_rgba(30,27,46,0.05)]";

/** 每月重复的待办 (Boss / Admin, on the Team tab): every 1st of the month each one becomes that
 * month's to-do for its owner, who gets an email. */
export default function RepeatsSection({ repeats, people, me, onChanged }: { repeats: RepeatView[]; people: Person[]; me: string; onChanged: () => void }) {
  const { t } = useLanguage();
  const [sheet, setSheet] = useState<{ repeat?: RepeatView } | null>(null);
  const active = repeats.filter((r) => r.active).length;

  return (
    <section className={`${CARD} p-2.5`}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[14px] font-semibold text-gray-900">
            {t("每月重复的待办", "Monthly to-dos")} <span className="font-normal text-gray-400">{active}</span>
          </p>
          <p className="text-[11.5px] text-gray-500">{t("每个月 1 号早上 8 点自动派给负责人，他会收到 email。", "Given out on the 1st of every month at 8am; the owner gets an email.")}</p>
        </div>
        <button type="button" onClick={() => setSheet({})} className="flex h-8 shrink-0 items-center gap-1 rounded-lg bg-brand-light px-2.5 text-[12px] font-semibold text-brand hover:bg-violet-100">
          <IconPlus size={14} />
          {t("加", "Add")}
        </button>
      </div>
      {repeats.length > 0 && (
        <ul className="mt-2 divide-y divide-gray-100 border-t border-gray-100">
          {repeats.map((r) => (
            <li key={r.code}>
              <button type="button" onClick={() => setSheet({ repeat: r })} className="flex w-full items-start justify-between gap-2 py-2 text-left">
                <span className="min-w-0">
                  <span className={`block text-[14px] leading-snug ${r.active ? "text-gray-900" : "text-gray-400"}`}>{r.title}</span>
                  <span className="text-[11.5px] text-gray-500">
                    {t(`每月 ${r.dayOfMonth} 号`, `Every month on the ${r.dayOfMonth}`)} · {r.owner ?? <span className="font-medium text-amber-700">{t("负责人待确认", "Owner TBD")}</span>}
                  </span>
                </span>
                {r.active ? <Pill tone="teal">{t("每月派", "On")}</Pill> : <Pill>{t("暂停", "Paused")}</Pill>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {sheet && <RepeatSheet key={sheet.repeat?.code ?? "new"} repeat={sheet.repeat} people={people} me={me} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); onChanged(); }} />}
    </section>
  );
}

function RepeatSheet({ repeat, people, me, onClose, onSaved }: { repeat?: RepeatView; people: Person[]; me: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [title, setTitle] = useState(repeat?.title ?? "");
  const [note, setNote] = useState(repeat?.note ?? "");
  const [owner, setOwner] = useState(repeat ? (repeat.ownerId ?? "") : "");
  const [day, setDay] = useState(String(repeat?.dayOfMonth ?? ""));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dayNum = Number(day);
  const dayOk = Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 31;

  async function call(url: string, method: string, body?: unknown) {
    setSaving(true);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        onSaved();
      } else toast.danger(data.message);
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    }
    setSaving(false);
  }

  const save = () =>
    call(repeat ? `/api/todos/repeats/${repeat.code}` : "/api/todos/repeats", repeat ? "PATCH" : "POST", {
      title: title.trim(),
      note: note.trim() || null,
      ownerId: owner || null,
      dayOfMonth: dayNum,
    });

  return (
    <>
      <Sheet open onClose={() => !saving && onClose()} title={repeat ? t("改每月重复的待办", "Edit monthly to-do") : t("加每月重复的待办", "New monthly to-do")} tall>
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-sm text-gray-600">{t("要做什么", "What needs doing")}</span>
            <input autoFocus={!repeat} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className="input" placeholder={t("例如：Regular 打扫（槟城 + KL 全部单位）", "e.g. Regular cleaning")} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">{t("每个月几号", "Day of the month")}</span>
              <input type="number" inputMode="numeric" min={1} max={31} value={day} onChange={(e) => setDay(e.target.value)} className="input" placeholder="14" />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-gray-600">{t("谁做", "Who does it")}</span>
              <select value={owner} onChange={(e) => setOwner(e.target.value)} className="input">
                <option value="">{t("待确认", "To be decided")}</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id === me ? t(`${p.name}（我）`, `${p.name} (me)`) : p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block text-sm text-gray-600">{t("备注（可不填）", "Note (optional)")}</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} className="input" />
          </label>
          <p className="text-xs text-gray-500">
            {t(
              "每个月 1 号早上 8 点派出，期限是那个月的这一天（月份比较短就用月尾）。新开的：这个月那天还没过，马上派这个月的。改了只影响之后的月份。",
              "Given out on the 1st at 8am, due on this day (the last day in shorter months). New ones: if this month's day hasn't passed, this month's is given out now. Changes apply from next month."
            )}
          </p>
          <button type="button" onClick={save} disabled={saving || !title.trim() || !dayOk} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
            {repeat ? <IconCheck size={18} /> : <IconPlus size={18} />}
            {saving ? t("保存中…", "Saving…") : repeat ? t("保存", "Save") : t("开始每月派", "Start")}
          </button>
          {repeat && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => call(`/api/todos/repeats/${repeat.code}`, "PATCH", { active: !repeat.active })} disabled={saving} className="btn-soft flex items-center justify-center gap-1.5 py-2.5">
                <IconRefresh size={16} />
                {repeat.active ? t("暂停", "Pause") : t("恢复", "Resume")}
              </button>
              <button type="button" onClick={() => setConfirmDelete(true)} disabled={saving} className="flex items-center justify-center gap-1.5 rounded-lg bg-rose-50 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-100">
                <IconTrash size={16} />
                {t("删除", "Delete")}
              </button>
            </div>
          )}
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirmDelete}
        danger
        title={t("删除这个每月重复的待办？", "Delete this monthly to-do?")}
        message={t("以后不再派；已经派了的待办照留。", "No more will be given out; ones already given out stay.")}
        confirmLabel={t("删除", "Delete")}
        onConfirm={() => {
          setConfirmDelete(false);
          if (repeat) void call(`/api/todos/repeats/${repeat.code}`, "DELETE");
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}
