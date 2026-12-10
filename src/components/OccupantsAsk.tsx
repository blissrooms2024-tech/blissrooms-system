"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { OCCUPANT_CHOICES } from "@/lib/occupants";

type AskCard = { contractCode: string; roomCode: string; occupantsNeeded?: boolean };

/** Every tenant page: while a room contract still has 几个人住 unconfirmed, a popup with no close
 * button covers the page — the tenant answers first, then carries on (docs/RULES.md 第 22 条). */
export function OccupantsGate() {
  const [cards, setCards] = useState<AskCard[]>([]);
  const load = () =>
    fetch("/api/contracts/my-cards")
      .then((r) => r.json())
      .then((d) => setCards(d?.success ? d.cards : []))
      .catch(() => setCards([]));
  useEffect(() => {
    load();
  }, []);
  if (!cards.some((c) => c.occupantsNeeded)) return null;
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-5">
      <div className="w-full rounded-t-2xl bg-white p-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] sm:max-w-lg sm:rounded-xl">
        <OccupantsAsk contracts={cards} onDone={load} />
      </div>
    </div>
  );
}

/** 这间房住几个人？ — asked once per room contract that never had the number confirmed
 * (docs/RULES.md 第 22 条). After the tenant answers only Admin can change it. */
export default function OccupantsAsk({
  contracts,
  onDone,
}: {
  contracts: AskCard[];
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const ask = contracts.filter((c) => c.occupantsNeeded);
  if (ask.length === 0) return null;

  async function save(code: string) {
    const n = picked[code];
    if (!n) return;
    setSaving(code);
    try {
      const res = await fetch(`/api/contracts/${code}/occupants`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ occupants: n }),
      });
      const data = await res.json().catch(() => ({ success: false, message: t("系统出错，请稍后再试", "System error — please try again later") }));
      if (data.success) {
        toast.success(t("谢谢！已记下", "Thank you — saved"));
        onDone();
      } else toast.warning(data.message);
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="p-4 sm:p-5">
      <div className="text-[15px] font-semibold text-gray-900">{t("这间房住几个人？", "How many people live in your room?")}</div>
      <p className="mt-1 text-[13px] leading-snug text-gray-600">
        {t(
          "请先填这个才可以继续用。单位的电费有时按人数分，只需要填一次；填了之后要改，请联系我们。",
          "Please answer this first to carry on. The unit's electricity is sometimes shared by headcount — you only answer once. To change it later, contact us."
        )}
      </p>
      <div className="mt-3 space-y-3">
        {ask.map((c) => (
          <div key={c.contractCode}>
            <div className="mb-1 text-xs text-gray-500">{c.roomCode}</div>
            <div className="flex flex-wrap items-center gap-2">
              {OCCUPANT_CHOICES.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setPicked((p) => ({ ...p, [c.contractCode]: n }))}
                  className={`h-10 min-w-10 rounded-full border px-3 text-sm ${picked[c.contractCode] === n ? "border-teal-600 bg-teal-600 text-white" : "border-gray-300 bg-white text-gray-700"}`}
                >
                  {t(`${n} 人`, String(n))}
                </button>
              ))}
              <button
                type="button"
                disabled={!picked[c.contractCode] || saving === c.contractCode}
                onClick={() => save(c.contractCode)}
                className="btn-primary h-10 px-4 text-sm disabled:opacity-50"
              >
                {saving === c.contractCode ? "…" : t("确定", "Confirm")}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
