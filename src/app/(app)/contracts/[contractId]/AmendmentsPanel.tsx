"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Modal from "@/components/Modal";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { amendmentError, describeChanges, earliestRentMonth, nextPeriod, parseChanges, type AmendmentChanges } from "@/lib/amendments";

interface AmendmentRow {
  amendmentCode: string;
  title: string;
  details: string;
  status: "SENT" | "QUESTION" | "SIGNED" | "CANCELLED";
  linesZh: string[];
  linesEn: string[];
  createdByName: string;
  createdAt: string;
  signedAt: string | null;
  tenantSignature: string | null;
  question: string | null;
  questionAt: string | null;
  appliedNote: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
}

interface Loaded {
  canCreate: boolean;
  why: string | null;
  contract: {
    contractCode: string;
    status: string;
    roomRental: number;
    carparkRental: number;
    commencementDate: string | null;
    expiredDate: string | null;
    firstFullMonth: string | null;
    period: string;
  };
  now: { room: number; carpark: number; fees: { label: string; amount: number }[] };
  amendments: AmendmentRow[];
}

const STATUS: Record<AmendmentRow["status"], { zh: string; en: string; cls: string }> = {
  SENT: { zh: "等租客签", en: "Waiting for tenant", cls: "bg-amber-50 text-amber-700" },
  QUESTION: { zh: "租客有问题", en: "Tenant has a question", cls: "bg-rose-50 text-rose-700" },
  SIGNED: { zh: "已签", en: "Signed", cls: "bg-teal-50 text-teal-700" },
  CANCELLED: { zh: "已取消", en: "Withdrawn", cls: "bg-gray-100 text-gray-500" },
};

/** 合同修改 on the contract page (docs/RULES.md 第 14 条): each one with where it stands and its
 * times, what's in force this month, and — for Admin — writing a new one or withdrawing one the
 * tenant hasn't signed. */
export default function AmendmentsPanel({ contractCode, role, onChanged }: { contractCode: string; role: string; onChanged: () => void }) {
  const { locale, t } = useLanguage();
  const toast = useToast();
  const [data, setData] = useState<Loaded | null>(null);
  const [writing, setWriting] = useState(false);
  const [cancelling, setCancelling] = useState<AmendmentRow | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/contracts/${contractCode}/amendments`).then((r) => r.json()).catch(() => null);
    if (res?.success) setData(res);
  }, [contractCode]);

  useEffect(() => {
    // setState happens after the fetch's await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function cancel() {
    const a = cancelling;
    setCancelling(null);
    if (!a) return;
    const res = await fetch(`/api/amendments/${a.amendmentCode}/cancel`, { method: "POST" }).then((r) => r.json()).catch(() => null);
    if (res?.success) toast.success(res.message);
    else toast.danger(res?.message ?? t("系统出错，请稍后再试", "System error — please try again later"));
    load();
  }

  if (!data) return null;
  const isAdmin = role === "ADMIN";
  if (!data.amendments.length && !isAdmin) return null;
  const c = data.contract;
  const changedNow = data.now.room !== c.roomRental || data.now.carpark !== c.carparkRental || data.now.fees.length > 0;

  return (
    <div className="rounded-xl bg-white p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-brand">✍️ {t("合同修改", "Amendments")}</h3>
        {isAdmin && data.canCreate && (
          <button type="button" onClick={() => setWriting(true)} className="rounded-lg bg-brand px-3.5 py-2 text-sm font-semibold text-white hover:opacity-90">
            ＋ {t("新的合同修改", "New amendment")}
          </button>
        )}
      </div>
      <p className="mb-3 text-xs text-gray-500">
        {t(
          "改了合同（例如月租、到期日、每月固定费用），要租客在系统里同意并签名才生效，每一步都记下时间。",
          "A change to the agreement (rent, expiry, a monthly fee) only takes effect once the tenant agrees and signs in the system; every step is time-stamped."
        )}
        {isAdmin && !data.canCreate && data.why ? ` ${data.why}` : ""}
      </p>

      {changedNow && (
        <div className="mb-3 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800">
          {t("这个月起按修改：", "In force this month: ")}
          {t("房租", "Rent")} {fmtMoney(data.now.room)}
          {data.now.carpark > 0 && ` · ${t("车位", "Carpark")} ${fmtMoney(data.now.carpark)}`}
          {data.now.fees.map((f) => ` · ${f.label} ${fmtMoney(f.amount)}`).join("")}
        </div>
      )}

      {!data.amendments.length && <p className="text-sm text-gray-400">{t("还没有合同修改。", "No amendments yet.")}</p>}
      <ul className="space-y-2.5">
        {data.amendments.map((a) => {
          const st = STATUS[a.status];
          const lines = locale === "en" ? a.linesEn : a.linesZh;
          return (
            <li key={a.amendmentCode} className={`rounded-lg border p-3 ${a.status === "CANCELLED" ? "border-gray-100 opacity-70" : "border-gray-200"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-gray-900">{a.title}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${st.cls}`}>{t(st.zh, st.en)}</span>
                <span className="text-xs text-gray-400">{a.amendmentCode}</span>
              </div>
              <p className="mt-1 whitespace-pre-line text-sm text-gray-700">{a.details}</p>
              {lines.length > 0 && (
                <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-gray-700">
                  {lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              )}
              <div className="mt-2 space-y-0.5 text-xs text-gray-500">
                <div>
                  {t("开的", "Written")}: {a.createdByName} · {fmtDateTime(a.createdAt)}
                </div>
                {a.question && (
                  <div className="whitespace-pre-line rounded bg-rose-50 px-2 py-1 text-rose-700">
                    {t("租客的问题", "Tenant's question")}:{"\n"}
                    {a.question}
                  </div>
                )}
                {a.signedAt && (
                  <div className="flex items-center gap-2 text-teal-700">
                    {t("租客签了", "Signed by tenant")}: {fmtDateTime(a.signedAt)}
                    {a.tenantSignature && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={a.tenantSignature} alt="" className="h-7 rounded bg-white ring-1 ring-gray-200" />
                    )}
                  </div>
                )}
                {a.appliedNote && <div className="whitespace-pre-line text-gray-600">{a.appliedNote}</div>}
                {a.cancelledAt && (
                  <div>
                    {t("取消", "Withdrawn")}: {a.cancelledByName} · {fmtDateTime(a.cancelledAt)}
                  </div>
                )}
              </div>
              {isAdmin && (a.status === "SENT" || a.status === "QUESTION") && (
                <button type="button" onClick={() => setCancelling(a)} className="mt-2 text-xs font-semibold text-rose-600 hover:underline">
                  {t("取消这份（租客不用签）", "Withdraw (tenant won't need to sign)")}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {writing && (
        <AmendmentModal
          data={data}
          onClose={() => setWriting(false)}
          onSent={() => {
            setWriting(false);
            load();
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={!!cancelling}
        danger
        title={t("取消合同修改", "Withdraw amendment")}
        message={t(
          `取消「${cancelling?.title ?? ""}」？租客那边不用再签，会收到 email 说已经取消。`,
          `Withdraw "${cancelling?.title ?? ""}"? The tenant won't need to sign it and will be emailed that it's withdrawn.`
        )}
        confirmLabel={t("确定取消", "Withdraw")}
        onConfirm={cancel}
        onCancel={() => setCancelling(null)}
      />
    </div>
  );
}

type FeeDraft = { label: string; amount: string; from: string };

/** Writing a new amendment: what changes in words (the tenant reads this), and — ticked only when
 * wanted — what the system applies once signed. A live preview shows the lines the tenant sees. */
function AmendmentModal({ data, onClose, onSent }: { data: Loaded; onClose: () => void; onSent: () => void }) {
  const { locale, t } = useLanguage();
  const toast = useToast();
  const c = data.contract;
  const earliest = earliestRentMonth(c.firstFullMonth);
  const startMonth = earliest && earliest > nextPeriod(c.period) ? earliest : nextPeriod(c.period);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [rentOn, setRentOn] = useState(false);
  const [rentFrom, setRentFrom] = useState(startMonth);
  const [room, setRoom] = useState(String(data.now.room));
  const [carpark, setCarpark] = useState(String(data.now.carpark));
  const [expiryOn, setExpiryOn] = useState(false);
  const [expiry, setExpiry] = useState(c.expiredDate ?? "");
  const [feesOn, setFeesOn] = useState(false);
  const [fees, setFees] = useState<FeeDraft[]>([{ label: "", amount: "", from: startMonth }]);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  // Only what really changes goes in (an untouched carpark figure isn't a change).
  const changes: AmendmentChanges = useMemo(() => {
    const out: AmendmentChanges = {};
    if (rentOn) {
      const r: { from: string; room?: number; carpark?: number } = { from: rentFrom };
      if (room !== "" && Number(room) !== data.now.room) r.room = Number(room);
      if (carpark !== "" && Number(carpark) !== data.now.carpark) r.carpark = Number(carpark);
      if (r.room !== undefined || r.carpark !== undefined) out.rent = r;
    }
    if (expiryOn && expiry && expiry !== c.expiredDate) out.expiry = expiry;
    if (feesOn) {
      const list = fees.filter((f) => f.label.trim() || f.amount !== "").map((f) => ({ label: f.label.trim(), amount: Number(f.amount) || 0, from: f.from }));
      if (list.length) out.fees = list;
    }
    return parseChanges(out);
  }, [rentOn, rentFrom, room, carpark, expiryOn, expiry, feesOn, fees, data.now, c.expiredDate]);

  const preview = describeChanges(changes, { room: data.now.room, carpark: data.now.carpark, expiry: c.expiredDate }, locale === "en" ? "en" : "zh");
  const error =
    rentOn && !changes.rent
      ? t("新月租：金额跟现在一样，没有改到", "New rent: the amounts are the same as now")
      : expiryOn && !changes.expiry
        ? t("新到期日跟现在一样", "The new expiry date is the same as now")
        : amendmentError({ title, details, changes }, { commencementDate: c.commencementDate, firstFullMonth: c.firstFullMonth });

  async function send() {
    setConfirming(false);
    setSaving(true);
    try {
      const res = await fetch(`/api/contracts/${c.contractCode}/amendments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, details, rent: changes.rent ?? null, expiry: changes.expiry ?? null, fees: changes.fees ?? null }),
      });
      const d = await res.json();
      if (d.success) {
        toast.success(d.message);
        onSent();
      } else toast.danger(d.message);
    } catch {
      toast.danger(t("系统出错，请稍后再试", "System error — please try again later"));
    } finally {
      setSaving(false);
    }
  }

  const box = "rounded-lg border border-gray-200 p-3";
  const lab = "mb-1 block text-xs text-gray-500";
  return (
    <Modal onClose={onClose}>
      <h3 className="mb-1 text-lg font-bold text-brand">✍️ {t("新的合同修改", "New amendment")} — {c.contractCode}</h3>
      <p className="mb-3 text-sm text-gray-500">
        {t("送出后租客会收到 email，在「我的租约」同意并签名才生效；没签之前什么都不会改。", "The tenant gets an email and signs in My Tenancy; nothing changes until they sign.")}
      </p>
      <div className="space-y-3">
        <div>
          <label className={lab}>{t("标题", "Title")}</label>
          <input className="input w-full" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder={t("例如：调整月租 / 延长租约 / 加清洁费", "e.g. Rent adjustment / Extend the tenancy / Add cleaning fee")} />
        </div>
        <div>
          <label className={lab}>{t("改了什么（租客会看到这段）", "What changes (the tenant reads this)")}</label>
          <textarea className="input min-h-[90px] w-full" value={details} maxLength={2000} onChange={(e) => setDetails(e.target.value)} />
        </div>

        <div className={box}>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={rentOn} onChange={(e) => setRentOn(e.target.checked)} /> {t("改月租（房租 / 车位）", "Change the monthly rent")}
          </label>
          {rentOn && (
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div>
                <label className={lab}>{t("从哪个月起", "From month")}</label>
                <input type="month" className="input w-full" value={rentFrom} min={earliest ?? undefined} onChange={(e) => setRentFrom(e.target.value)} />
              </div>
              <div>
                <label className={lab}>{t(`新房租 RM（现在 ${data.now.room}）`, `New room rent RM (now ${data.now.room})`)}</label>
                <input type="number" inputMode="decimal" className="input w-full" value={room} onChange={(e) => setRoom(e.target.value)} />
              </div>
              <div>
                <label className={lab}>{t(`新车位 RM（现在 ${data.now.carpark}，0 = 不收）`, `New carpark RM (now ${data.now.carpark}, 0 = none)`)}</label>
                <input type="number" inputMode="decimal" className="input w-full" value={carpark} onChange={(e) => setCarpark(e.target.value)} />
              </div>
              <p className="text-xs text-gray-500 sm:col-span-3">
                {t("那个月起的月租单按新的开；已经开了、还没付的单会跟着改。押金、预付的那个月、Agent 佣金照原本的。", "Rent bills from that month use the new amount; ones already issued and unpaid are updated. Deposits, the prepaid month and the agent's commission stay as signed.")}
              </p>
            </div>
          )}
        </div>

        <div className={box}>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={expiryOn} onChange={(e) => setExpiryOn(e.target.checked)} /> {t("改到期日", "Change the expiry date")}
          </label>
          {expiryOn && (
            <div className="mt-2">
              <label className={lab}>{t(`新到期日（现在 ${fmtDate(c.expiredDate)}）`, `New expiry (now ${fmtDate(c.expiredDate)})`)}</label>
              <input type="date" className="input" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
              <p className="mt-1 text-xs text-gray-500">
                {t("合约上的租期（佣金用的月数）不变。延长一整期请用「续约」。", "The tenure on the agreement (used for commission) stays. For a full new term, use Renew.")}
              </p>
            </div>
          )}
        </div>

        <div className={box}>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={feesOn} onChange={(e) => setFeesOn(e.target.checked)} /> {t("每月固定费用（加 / 停）", "Monthly fixed fee (add / stop)")}
          </label>
          {feesOn && (
            <div className="mt-2 space-y-2">
              {data.now.fees.length > 0 && (
                <p className="text-xs text-gray-500">
                  {t("现在每月有：", "Currently monthly: ")}
                  {data.now.fees.map((f) => `${f.label} ${fmtMoney(f.amount)}`).join("、")} — {t("要停就写同一个名字、金额 0。", "to stop one, use the same name with amount 0.")}
                </p>
              )}
              {fees.map((f, i) => (
                <div key={i} className="grid grid-cols-[1fr_90px_130px] gap-2">
                  <input
                    className="input"
                    placeholder={t("名字，例如：清洁费", "Name, e.g. Cleaning fee")}
                    value={f.label}
                    maxLength={40}
                    onChange={(e) => setFees(fees.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  />
                  <input
                    type="number"
                    inputMode="decimal"
                    className="input"
                    placeholder="RM"
                    value={f.amount}
                    onChange={(e) => setFees(fees.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))}
                  />
                  <input type="month" className="input" value={f.from} onChange={(e) => setFees(fees.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} />
                </div>
              ))}
              {fees.length < 10 && (
                <button type="button" onClick={() => setFees([...fees, { label: "", amount: "", from: startMonth }])} className="text-xs font-semibold text-brand hover:underline">
                  ＋ {t("再加一项", "Add another")}
                </button>
              )}
              <p className="text-xs text-gray-500">{t("从那个月起每个月开一张单；金额 0 = 从那个月起停。", "Billed every month from that month; amount 0 = stops from that month.")}</p>
            </div>
          )}
        </div>

        {preview.length > 0 && (
          <div className="rounded-lg bg-brand-light px-3 py-2 text-sm text-gray-800">
            <div className="mb-1 text-xs font-semibold text-brand">{t("租客签了之后：", "Once signed:")}</div>
            <ul className="list-disc space-y-0.5 pl-5">
              {preview.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        )}
        {error && (title || details || rentOn || expiryOn || feesOn) && <p className="text-sm text-rose-600">{error}</p>}
        <button type="button" disabled={!!error || saving} onClick={() => setConfirming(true)} className="btn-primary w-full disabled:opacity-50">
          {saving ? t("送出中...", "Sending...") : t("送给租客签", "Send to tenant to sign")}
        </button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={t("送给租客签", "Send to tenant")}
        message={t("送出后租客会收到 email。签了之后会自动照上面改，签了就不能取消（要改回去请再开一份）。", "The tenant will be emailed. Once they sign, the changes above apply and it can't be withdrawn (write another one to change it back).")}
        confirmLabel={t("确定送出", "Send")}
        onConfirm={send}
        onCancel={() => setConfirming(false)}
      />
    </Modal>
  );
}
