"use client";

import { useState } from "react";
import Sheet from "@/components/Sheet";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { IconListCheck, IconPlus, IconX } from "@/components/icons";
import { agendaLines, sameItemKey } from "@/lib/meetingAgenda";
import type { MeetingDetail, Person } from "@/lib/meetings";
import { ROLE_LABEL } from "./ui";

/** Select value for 待确认 (no owner yet). */
const TBD = "__TBD__";

type Row = { key: number; title: string; ownerId: string; due: string; given: string[] };

/** 会议议程 → 派待办: every line of the meeting's notes as an item; pick who does it (and by
 * when), tap once, and they're on those people's to-do lists — no need to write the list again. */
export default function AgendaTodoSheet({
  open,
  onClose,
  meeting,
  myDraft,
  people,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  meeting: MeetingDetail;
  /** What I'm typing now (may not be saved yet). */
  myDraft: string;
  people: Person[];
  onSaved: () => void;
}) {
  const { t } = useLanguage();
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(() => {
    const bodies = [myDraft, ...meeting.notes.filter((n) => !n.mine).map((n) => n.body)];
    return agendaLines(...bodies).map((title, i) => ({
      key: i,
      title,
      ownerId: "",
      due: "",
      given: meeting.todos.filter((td) => sameItemKey(td.title) === sameItemKey(title)).map((td) => td.owner ?? t("待确认", "TBD")),
    }));
  });
  const [saving, setSaving] = useState(false);

  const others = meeting.can.giveTodosToOthers;
  // Boss / Admin: the people in this meeting first, then everyone else on the staff list.
  const inMeeting = new Set(meeting.attendees.map((a) => a.id));
  const attendees = people.filter((p) => inMeeting.has(p.id));
  const rest = people.filter((p) => !inMeeting.has(p.id));
  const label = (p: Person) => `${p.name}${p.id === meeting.me.id ? t("（我）", " (me)") : ""} · ${t(ROLE_LABEL[p.role]?.zh ?? p.role, ROLE_LABEL[p.role]?.en ?? p.role)}`;

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const picked = rows.filter((r) => r.ownerId && r.title.trim());

  async function save() {
    setSaving(true);
    try {
      const items = picked.map((r) => ({ title: r.title.trim(), ownerId: r.ownerId === TBD ? null : r.ownerId, dueDate: r.due || null }));
      const d = await fetch(`/api/meetings/${meeting.code}/todos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) }).then((r) => r.json());
      if (!d.success) return toast.danger(d.message);
      toast.success(d.message);
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={() => !saving && onClose()}
      title={t("从议程派待办", "Give out to-dos from the agenda")}
      tall
      footer={
        <button type="button" onClick={save} disabled={saving || picked.length === 0} className="btn-primary flex w-full items-center justify-center gap-1.5 py-2.5">
          <IconListCheck size={18} />
          {saving ? t("派出中…", "Sending…") : picked.length ? t(`派出 ${picked.length} 项待办`, `Give out ${picked.length}`) : t("选谁做，就会派出", "Pick who does each item")}
        </button>
      }
    >
      <p className="mb-3 text-xs text-gray-500">
        {others
          ? t("会议内容每一行是一项。选谁做（和期限），按一次就进那个人的「待办」，他会收到 email；不用派的留「不派」。", "Each line of the notes is an item. Pick who does it (and by when); it goes onto their to-do list and they get an email.")
          : t("会议内容每一行是一项。选「我自己」就加进你的「待办」；要派给别人请 Boss / Admin 派。", "Each line of the notes is an item. Pick “me” to add it to your to-dos; Boss / Admin give items to others.")}
      </p>

      {rows.length === 0 && <p className="rounded-2xl bg-gray-50 px-3 py-4 text-center text-sm text-gray-500">{t("会议内容还没有东西。先写议程，或按下面「加一项」。", "No notes yet — write the agenda first, or add an item below.")}</p>}

      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.key} className={`rounded-2xl border p-2.5 ${r.ownerId ? "border-brand/40 bg-brand-light/30" : "border-gray-100 bg-gray-50"}`}>
            <div className="flex items-start gap-1.5">
              <textarea value={r.title} onChange={(e) => set(r.key, { title: e.target.value })} rows={1} maxLength={200} className="input min-h-[40px] flex-1 resize-none bg-white py-2 text-sm leading-snug" />
              <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={t("拿掉这项", "Remove")} className="grid h-10 w-9 shrink-0 place-items-center rounded-xl text-gray-400 hover:bg-gray-100">
                <IconX size={15} />
              </button>
            </div>
            {r.given.length > 0 && <p className="mt-1 text-xs text-teal-700">{t(`已经派给 ${r.given.join("、")}`, `Already given to ${r.given.join(", ")}`)}</p>}
            <div className="mt-1.5 grid grid-cols-[1fr_auto] gap-1.5">
              <select value={r.ownerId} onChange={(e) => set(r.key, { ownerId: e.target.value })} className="input bg-white py-2 text-sm" aria-label={t("谁做", "Who does it")}>
                <option value="">{t("不派", "Don't give out")}</option>
                {others ? (
                  <>
                    {attendees.length > 0 && (
                      <optgroup label={t("这次开会的人", "In this meeting")}>
                        {attendees.map((p) => (
                          <option key={p.id} value={p.id}>
                            {label(p)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <option value={TBD}>{t("待确认（之后再定谁做）", "To be decided")}</option>
                    {rest.length > 0 && (
                      <optgroup label={t("其他员工", "Other staff")}>
                        {rest.map((p) => (
                          <option key={p.id} value={p.id}>
                            {label(p)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </>
                ) : (
                  <option value={meeting.me.id}>{t("我自己", "Me")}</option>
                )}
              </select>
              <input type="date" value={r.due} onChange={(e) => set(r.key, { due: e.target.value })} className="input w-[9.5rem] bg-white py-2 text-sm" aria-label={t("期限（可不填）", "Due (optional)")} />
            </div>
          </li>
        ))}
      </ul>

      <button
        type="button"
        onClick={() => setRows((rs) => [...rs, { key: Date.now(), title: "", ownerId: "", due: "", given: [] }])}
        className="mt-2.5 flex w-full items-center justify-center gap-1 rounded-2xl border border-dashed border-gray-300 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50"
      >
        <IconPlus size={16} />
        {t("加一项（议程里没有的）", "Add an item")}
      </button>
      <p className="mt-2 text-xs text-gray-400">{t("期限可不填；有期限的，到期那天早上 8 点还没打勾会 email 提醒。", "Due date is optional; open items are emailed at 8am on the day they're due.")}</p>
    </Sheet>
  );
}
