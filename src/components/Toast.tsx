"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useT } from "./LanguageProvider";

type ToastType = "success" | "danger" | "warning" | "info";
interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
}

interface ToastContextValue {
  success: (message: string) => void;
  danger: (message: string) => void;
  warning: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const STYLES: Record<ToastType, { bg: string; border: string; text: string; icon: string }> = {
  success: { bg: "bg-emerald-50", border: "border-emerald-300", text: "text-emerald-800", icon: "✅" },
  danger: { bg: "bg-red-50", border: "border-red-300", text: "text-red-800", icon: "⛔" },
  warning: { bg: "bg-amber-50", border: "border-amber-300", text: "text-amber-800", icon: "⚠️" },
  info: { bg: "bg-violet-50", border: "border-violet-300", text: "text-violet-800", icon: "💡" },
};

let idSeq = 0;

/** How long the「撤回」bar stays after a delete. */
const UNDO_SECONDS = 10;
interface UndoOffer {
  id: string;
  message: string;
  left: number;
}

/** App-wide popup notifications (danger/warning/success/info) — mounted once in the root layout. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const tt = useT();
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const remove = useCallback((id: number) => {
    setItems((list) => list.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const push = useCallback(
    (type: ToastType, message: string) => {
      if (!message) return;
      const id = ++idSeq;
      setItems((list) => [...list, { id, type, message }]);
      timers.current.set(
        id,
        setTimeout(() => remove(id), 5000)
      );
    },
    [remove]
  );

  // 「撤回」after any delete in the app: the server marks a delete's response with
  // undo: { id, toast: true } (src/lib/activity.ts), so every delete button gets the same
  // 10-second bar without each page wiring it up.
  const [undo, setUndo] = useState<UndoOffer | null>(null);
  const [undoing, setUndoing] = useState(false);
  useEffect(() => {
    if (!undo) return;
    const timer = setInterval(() => {
      setUndo((u) => (u && u.left > 1 ? { ...u, left: u.left - 1 } : null));
    }, 1000);
    return () => clearInterval(timer);
  }, [undo?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const original = window.fetch;
    const watched: typeof fetch = async (input, init) => {
      const res = await original(input, init);
      try {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/api/") && !url.includes("/api/undo/") && (res.headers.get("content-type") ?? "").includes("application/json")) {
          res
            .clone()
            .json()
            .then((d: { success?: boolean; message?: string; undo?: { id?: unknown; toast?: unknown } }) => {
              if (d?.success && d.undo?.toast === true && typeof d.undo.id === "string") {
                setUndo({ id: d.undo.id, message: (d.message ?? "").replace(/^\s*✅\s*/, ""), left: UNDO_SECONDS });
              }
            })
            .catch(() => {});
        }
      } catch {
        // never let the watcher break the request itself
      }
      return res;
    };
    window.fetch = watched;
    return () => {
      if (window.fetch === watched) window.fetch = original;
    };
  }, []);

  async function takeBack(offer: UndoOffer) {
    setUndoing(true);
    try {
      const res = await fetch(`/api/undo/${offer.id}`, { method: "POST" });
      const d = await res.json();
      if (d.success) {
        setUndo(null);
        push("success", d.message);
        // Bring the page back in line with what was put back.
        setTimeout(() => window.location.reload(), 700);
      } else push("danger", d.message);
    } catch {
      push("danger", tt("网络出错，撤回不了，请到活动记录里恢复", "Network error — couldn't undo. Restore it from the Activity log."));
    } finally {
      setUndoing(false);
    }
  }

  const value = useMemo<ToastContextValue>(
    () => ({
      success: (m) => push("success", m),
      danger: (m) => push("danger", m),
      warning: (m) => push("warning", m),
      info: (m) => push("info", m),
    }),
    [push]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 top-4 z-[100] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2">
        {items.map((t) => {
          const s = STYLES[t.type];
          return (
            <div
              key={t.id}
              className={`toast-pop pointer-events-auto flex items-start gap-2.5 rounded-xl border ${s.border} ${s.bg} px-4 py-3 text-sm shadow-lg`}
            >
              <span className="shrink-0">{s.icon}</span>
              <span className={`flex-1 ${s.text}`}>{t.message}</span>
              <button
                onClick={() => remove(t.id)}
                className={`shrink-0 ${s.text} opacity-50 hover:opacity-100`}
                aria-label={tt("关闭", "Close")}
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>
      {undo && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[5.5rem] z-[100] flex justify-center px-4 md:bottom-6">
          <div className="toast-pop pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl bg-gray-900 px-4 py-3 text-sm text-white shadow-xl">
            <span className="min-w-0 flex-1 truncate">🗑️ {undo.message || tt("已删除", "Deleted")}</span>
            <button
              type="button"
              onClick={() => takeBack(undo)}
              disabled={undoing}
              className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-gray-900 hover:bg-gray-100 disabled:opacity-60"
            >
              {undoing ? tt("撤回中…", "Undoing…") : `${tt("撤回", "Undo")} (${undo.left})`}
            </button>
            <button type="button" onClick={() => setUndo(null)} className="shrink-0 opacity-60 hover:opacity-100" aria-label={tt("关闭", "Close")}>
              ✕
            </button>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}
