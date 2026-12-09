"use client";

import { useEffect, useState } from "react";
import Sheet from "@/components/Sheet";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { IconChevronRight, IconSearch } from "@/components/icons";
import { useCodeText } from "@/components/RoomRef";

/**
 * 切换视角 picker: choose a tenant, Agent or worker and see the system the way they do (look
 * only). Opened from the header (computer), 更多 (phone) or the 切换视角 bar itself, all through
 * the OPEN_VIEW_AS event so it lives once in AppShell.
 */
export const OPEN_VIEW_AS = "open-view-as";

type ViewRole = "TENANT" | "AGENT" | "WORKER";
interface Person {
  userCode: string;
  name: string;
  phone: string | null;
  rooms: string[];
}
/** The last few people viewed, per role, so switching back for another look is one tap. */
const RECENT_KEY = "view-as-recent";

function readRecent(): Record<string, Person[]> {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export default function ViewAsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useLanguage();
  const codeText = useCodeText();
  const toast = useToast();
  const [role, setRole] = useState<ViewRole>("TENANT");
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [recent, setRecent] = useState<Record<string, Person[]>>({});
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!open) return;
    let live = true;
    // Storage can only be read in the browser, and the list depends on the role picked.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRecent(readRecent());
    setPeople(null);
    fetch(`/api/auth/view-as?role=${role}`)
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        if (!d.success) {
          toast.danger(d.message);
          return;
        }
        setPeople(d.users);
        setViewing(d.viewing);
      })
      .catch(() => live && toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again")));
    return () => {
      live = false;
    };
  }, [open, role, t, toast]);

  async function start(p: Person) {
    setBusy(p.userCode);
    try {
      const res = await fetch("/api/auth/view-as", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userCode: p.userCode, role }),
      });
      const d = await res.json();
      if (!d.success) {
        toast.danger(d.message);
        setBusy("");
        return;
      }
      try {
        const all = readRecent();
        all[role] = [p, ...(all[role] ?? []).filter((x) => x.userCode !== p.userCode)].slice(0, 3);
        localStorage.setItem(RECENT_KEY, JSON.stringify(all));
      } catch {
        // Fine — just no "最近看过" next time.
      }
      // A full load, so every part of the page (menus, home, data) switches over together.
      window.location.assign(d.home);
    } catch {
      toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
      setBusy("");
    }
  }

  const ROLES: { key: ViewRole; zh: string; en: string }[] = [
    { key: "TENANT", zh: "租客", en: "Tenant" },
    { key: "AGENT", zh: "Agent", en: "Agent" },
    { key: "WORKER", zh: "员工", en: "Worker" },
  ];
  const needle = q.trim().toLowerCase();
  const shown = (people ?? []).filter(
    (p) =>
      !needle ||
      p.name.toLowerCase().includes(needle) ||
      p.userCode.toLowerCase().includes(needle) ||
      (p.phone ?? "").replace(/\D/g, "").includes(needle.replace(/\D/g, "") || "\u0000") ||
      p.rooms.some((r) => `${r} ${codeText.roomSearch(r)}`.toLowerCase().includes(needle))
  );
  const recentHere = !needle ? (recent[role] ?? []).filter((r) => people?.some((p) => p.userCode === r.userCode)) : [];

  const row = (p: Person, tag?: string) => (
    <li key={`${tag ?? ""}${p.userCode}`}>
      <button
        type="button"
        disabled={!!busy}
        onClick={() => start(p)}
        className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-gray-50 disabled:opacity-60"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-light text-sm font-semibold text-brand">
          {p.name.trim().charAt(0).toUpperCase() || "?"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-gray-900">
            {p.name}
            {viewing === p.userCode && <span className="ml-1.5 text-xs font-normal text-amber-700">{t("（正在看）", "(viewing)")}</span>}
          </span>
          <span className="block truncate text-xs text-gray-500">{[p.rooms.map((r) => codeText.roomLabel(r)).join("、"), p.phone].filter(Boolean).join(" · ") || p.userCode}</span>
        </span>
        {busy === p.userCode ? (
          <span className="shrink-0 text-xs text-gray-400">{t("切换中…", "Switching…")}</span>
        ) : (
          <IconChevronRight size={16} className="shrink-0 text-gray-300" />
        )}
      </button>
    </li>
  );

  return (
    <Sheet open={open} onClose={onClose} title={t("切换视角", "View as")} tall>
      <p className="mb-3 text-xs leading-relaxed text-gray-500">
        {t(
          "选一个人，就会看到跟他一模一样的画面，方便检查新功能。只能看，不能改，看完按上面的「退出」回来。",
          "Pick someone to see exactly what they see — handy for checking a new feature. Look only, nothing can be changed; press Exit at the top to come back."
        )}
      </p>
      <div className="mb-3 grid grid-cols-3 gap-1 rounded-2xl bg-gray-100 p-1 text-sm font-semibold">
        {ROLES.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={() => setRole(r.key)}
            aria-pressed={role === r.key}
            className={`rounded-xl py-2 ${role === r.key ? "bg-white text-brand shadow-sm" : "text-gray-500"}`}
          >
            {t(r.zh, r.en)}
          </button>
        ))}
      </div>
      <label className="relative mb-2 block">
        <IconSearch size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("搜名字、房间、电话…", "Search name, room, phone…")}
          className="input pl-9"
        />
      </label>

      {people === null ? (
        <p className="py-6 text-center text-sm text-gray-400">{t("载入中...", "Loading...")}</p>
      ) : (
        <>
          {recentHere.length > 0 && (
            <>
              <p className="px-2 pb-1 pt-1 text-xs font-semibold text-gray-400">{t("最近看过", "Recently viewed")}</p>
              <ul className="mb-1">{recentHere.map((p) => row(p, "recent-"))}</ul>
              <p className="px-2 pb-1 pt-2 text-xs font-semibold text-gray-400">{t("全部", "Everyone")}</p>
            </>
          )}
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-400">{t("没有找到", "No one found")}</p>
          ) : (
            <ul>{shown.map((p) => row(p))}</ul>
          )}
        </>
      )}
    </Sheet>
  );
}
