"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Sheet from "@/components/Sheet";
import { IconChat, IconCopy, IconDownload, IconReceipt } from "@/components/icons";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import { useCodeText } from "@/components/RoomRef";
import { fmtMoney } from "@/lib/format";
import { COMPANY, roomStatusLabel } from "@/lib/config";
import { buildQuoteText, computeQuote, lineLabel, QUOTE_DEFAULTS, quoteDefaultsFor, quoteShareText, waNumber, type QuoteInput } from "@/lib/quote";
import { hasUnprintable } from "@/lib/ownerReport";
import type { QuoteOptions } from "@/lib/quoteOptions";
import UnitRoomSelect, { EMPTY_PICK, pickOfRoom, roomLabel, useUnitTree, type PickRoom, type UnitRoomValue } from "@/components/UnitRoomSelect";

const CUSTOM_CARPARK = "__custom__";

function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className="mb-1 block text-sm text-gray-600">{label}</label>
      {children}
    </div>
  );
}

const n = (s: string) => (s.trim() === "" ? NaN : Number(s));
const optional = (s: string) => (s.trim() === "" ? null : Number(s));

/** Opened from the home page's 快速报价 shortcut or the "+" button (both fire the
 * "open-quick-quote" event). The form keeps what was typed when the sheet is closed, so
 * reopening it carries on where you left off; 重新开始 clears it. */
export default function QuickQuote({ options, today, forAgent = false }: { options: QuoteOptions; today: string; forAgent?: boolean }) {
  const { t, locale } = useLanguage();
  const codeText = useCodeText();
  const toast = useToast();

  const fresh = () => ({
    roomCode: "",
    roomRent: "",
    carpark: "",
    carparkRent: "",
    moveInDate: today,
    // Picked by hand, same as on a new contract — never guessed from the move-in date.
    commencementDate: "",
    chargeProrata: true,
    tenureMonths: String(QUOTE_DEFAULTS.tenureMonths),
    securityMonths: String(QUOTE_DEFAULTS.securityMonths),
    depositIncludesCarpark: QUOTE_DEFAULTS.depositIncludesCarpark as boolean,
    utilitiesMonths: String(QUOTE_DEFAULTS.utilitiesMonths),
    advanceMonths: String(QUOTE_DEFAULTS.advanceMonths),
    accessCardSets: String(QUOTE_DEFAULTS.accessCardSets),
    accessCardPerSet: String(QUOTE_DEFAULTS.accessCardPerSet),
    adminFee: String(QUOTE_DEFAULTS.adminFee),
    securityCustom: "",
    utilitiesCustom: "",
    prorataCustom: "",
    payBy: "",
  });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(fresh);
  // 楼盘 → 单位号码 → 房间. Once a room is chosen the dropdowns follow f.roomCode.
  const tree = useUnitTree();
  const [pickPart, setPickPart] = useState<UnitRoomValue>(EMPTY_PICK);
  const pick = f.roomCode && tree ? pickOfRoom(tree, f.roomCode) : pickPart;
  const quotable = useMemo(() => new Map(options.rooms.map((r) => [r.roomCode, r])), [options.rooms]);
  const canQuote = useCallback((r: PickRoom) => quotable.has(r.roomCode), [quotable]);
  const [showFees, setShowFees] = useState(false);
  const [lang, setLang] = useState<"en" | "zh">("en");
  const [agentIdx, setAgentIdx] = useState("");
  const [phone, setPhone] = useState("");
  const [tenantName, setTenantName] = useState("");
  const [pdfDoc, setPdfDoc] = useState<{ key: string; file: File } | null>(null);

  useEffect(() => {
    // "open-quick-quote" may name a room (an Agent's 报价 button on a room): start on that room.
    const show = (e: Event) => {
      const code = (e as CustomEvent<{ roomCode?: string } | undefined>).detail?.roomCode;
      if (code && options.rooms.some((r) => r.roomCode === code)) pickRoom(code);
      setOpen(true);
    };
    window.addEventListener("open-quick-quote", show);
    return () => window.removeEventListener("open-quick-quote", show);
    // options come from the server once per page; pickRoom only reads them
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const room = options.rooms.find((r) => r.roomCode === f.roomCode) ?? null;
  const carparks = useMemo(
    () => (room ? options.carparks.filter((c) => c.propertyId && c.propertyId === room.propertyId) : []),
    [options.carparks, room]
  );
  const selectedCarpark = carparks.find((c) => c.roomCode === f.carpark) ?? null;

  function pickRoom(code: string) {
    const r = options.rooms.find((x) => x.roomCode === code);
    // Deposits and fees by the room's building's 押金规则 — the same figures its contract gets.
    const d = quoteDefaultsFor(r?.depositPlan);
    setF((s) => ({
      ...s,
      roomCode: code,
      roomRent: r ? String(r.rent || "") : "",
      carpark: "",
      carparkRent: "",
      securityMonths: String(d.securityMonths),
      utilitiesMonths: String(d.utilitiesMonths),
      advanceMonths: String(d.advanceMonths),
      accessCardSets: String(d.accessCardSets),
      accessCardPerSet: String(d.accessCardPerSet),
      adminFee: String(d.adminFee),
    }));
  }
  function pickCarpark(v: string) {
    if (v === CUSTOM_CARPARK) setF((s) => ({ ...s, carpark: v, carparkRent: room && room.carparkRent > 0 ? String(room.carparkRent) : "" }));
    else {
      const c = carparks.find((x) => x.roomCode === v);
      setF((s) => ({ ...s, carpark: v, carparkRent: c ? String(c.rent || "") : "" }));
    }
  }
  function setMoveIn(v: string) {
    setF((s) => ({ ...s, moveInDate: v }));
  }

  const input: QuoteInput | null = room
    ? {
        // The quote (and the transfer reference it asks for) names the room by its Room code.
        roomCode: codeText.roomLabel(room.roomCode),
        propertyName: room.propertyName,
        roomRent: n(f.roomRent),
        carparkRent: f.carpark ? n(f.carparkRent || "0") : 0,
        carparkLabel: selectedCarpark ? (selectedCarpark.lot ? `Lot ${selectedCarpark.lot}` : codeText.roomLabel(selectedCarpark.roomCode)) : null,
        depositIncludesCarpark: f.depositIncludesCarpark,
        securityMonths: n(f.securityMonths),
        utilitiesMonths: n(f.utilitiesMonths),
        advanceMonths: n(f.advanceMonths),
        accessCardSets: n(f.accessCardSets),
        accessCardPerSet: n(f.accessCardPerSet),
        adminFee: n(f.adminFee || "0"),
        moveInDate: f.moveInDate,
        commencementDate: f.commencementDate,
        chargeProrata: f.chargeProrata,
        tenureMonths: n(f.tenureMonths || "0"),
        payBy: f.payBy || null,
        overrides: { security: optional(f.securityCustom), utilities: optional(f.utilitiesCustom), prorata: optional(f.prorataCustom) },
      }
    : null;
  const result = input ? computeQuote(input) : null;
  const text =
    input && result?.ok
      ? buildQuoteText(input, result, {
          lang,
          companyName: COMPANY.NAME,
          today,
          // Always attached, with the room code as the transfer reference so payments can be matched.
          bank: { name: COMPANY.BANK, accNo: COMPANY.ACC_NO, holder: COMPANY.NAME },
        })
      : "";

  const errorText: Record<string, string> = {
    NO_RENT: t("请填房租", "Please enter the rent"),
    INVALID_NUMBER: t("有数字填错了", "One of the numbers isn't valid"),
    INVALID_DATE: t("请选入住日期", "Pick the move-in date"),
    NO_START: t("请选租约开始日（跟开新合同一样，自己选）", "Pick the tenancy start date (same as on a new contract)"),
  };

  const wa = waNumber(phone);
  const waHref = text ? `https://wa.me/${wa ?? ""}?text=${encodeURIComponent(text)}` : "#";

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("报价已复制", "Quote copied"));
    } catch {
      toast.warning(t("复制失败，请手动复制", "Couldn't copy — please copy it manually"));
    }
  }

  // The PDF is made as soon as the quote is complete, so 「PDF 发给租客」 can open the phone's
  // share sheet straight away (phones only allow that right after the tap). Same figures as the
  // text — both come from computeQuote.
  const pdfKey = input && result?.ok ? JSON.stringify([input, tenantName.trim(), today]) : "";
  const pdf = pdfDoc && pdfDoc.key === pdfKey ? pdfDoc.file : null;
  useEffect(() => {
    if (!pdfKey || !input || !result?.ok) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const { buildQuotePdf, quotePdfName } = await import("@/lib/quotePdf");
        const bytes = await buildQuotePdf(input, result, { today, tenantName });
        if (!stale) setPdfDoc({ key: pdfKey, file: new File([bytes], quotePdfName(input, today), { type: "application/pdf" }) });
      } catch {
        // stays on 「PDF 准备中」; the text buttons still work
      }
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // pdfKey covers everything the PDF prints
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfKey]);

  const shareText = input && result?.ok ? quoteShareText(input, result, { lang, tenantName }) : "";

  function downloadPdf() {
    if (!pdf) return;
    const url = URL.createObjectURL(pdf);
    const a = document.createElement("a");
    a.href = url;
    a.download = pdf.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function sendPdf() {
    if (!pdf) return;
    if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [pdf] })) {
      try {
        await navigator.share({ files: [pdf], title: pdf.name, text: shareText });
      } catch {
        // cancelled — nothing sent
      }
      return;
    }
    // Computer: download the PDF and open WhatsApp; the PDF is attached in the chat.
    downloadPdf();
    window.open(`https://wa.me/${wa ?? ""}?text=${encodeURIComponent(shareText)}`, "_blank", "noopener");
    toast.info(t("PDF 已下载，在 WhatsApp 里把它附上再发", "PDF downloaded — attach it in the WhatsApp chat"));
  }

  const feeSummary = room
    ? [
        f.securityCustom.trim() ? t(`押金 RM${f.securityCustom}`, `Deposit RM${f.securityCustom}`) : t(`押金 ${f.securityMonths} 个月`, `Deposit ${f.securityMonths} mth`),
        f.utilitiesCustom.trim()
          ? t(`水电押金 RM${f.utilitiesCustom}`, `Utilities RM${f.utilitiesCustom}`)
          : Number(f.utilitiesMonths) > 0
            ? t(`水电押金 ${f.utilitiesMonths} 个月`, `Utilities ${f.utilitiesMonths} mth`)
            : t("不收水电押金", "No utilities deposit"),
        Number(f.accessCardSets) > 0
          ? t(`门卡 ${f.accessCardSets} 套 × RM${f.accessCardPerSet}`, `Access card ${f.accessCardSets} × RM${f.accessCardPerSet}`)
          : t("没有门卡", "No access card"),
        `Admin Fee RM${f.adminFee || 0}`,
      ].join(" · ")
    : "";

  const set = (k: keyof ReturnType<typeof fresh>) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  return (
    <Sheet open={open} onClose={() => setOpen(false)} title={t("快速报价", "Quick quote")}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <p className="text-xs text-gray-500">
          {forAgent
            ? t("选房间和入住日期，自动算押金、pro-rata；出 PDF 发给租客", "Pick a room and move-in date — deposits and pro-rata are worked out; send the tenant a PDF")
            : t("选房间和入住日期，自动算押金、pro-rata；出 PDF 发给租客，或 WhatsApp 文字给 Agent", "Pick a room and move-in date — deposits and pro-rata are worked out; send the tenant a PDF or WhatsApp the text to an agent")}
        </p>
        <button
          type="button"
          onClick={() => {
            setF(fresh());
            setPickPart(EMPTY_PICK);
          }}
          className="shrink-0 text-xs font-medium text-brand hover:underline"
        >
          {t("重新开始", "Start over")}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <UnitRoomSelect
            units={tree ?? []}
            value={pick}
            onChange={(v) => {
              setPickPart(v);
              pickRoom(v.room);
            }}
            rooms="required"
            roomFilter={canQuote}
            hideEmpty
            roomText={(r, u) => {
              const q = quotable.get(r.roomCode);
              return `${roomLabel(r.roomCode, u.propertyCode)} · ${roomStatusLabel(q?.status ?? r.status ?? "", locale)}${q?.rent ? ` · ${fmtMoney(q.rent)}` : ""}`;
            }}
          />
        </div>

        {room && (
          <>
            <Field label={t("每月房租 (RM)", "Monthly rent (RM)")}>
              <input className="input" type="number" inputMode="decimal" value={f.roomRent} onChange={set("roomRent")} />
            </Field>
            <Field label={t("车位", "Carpark")}>
              <select className="input" value={f.carpark} onChange={(e) => pickCarpark(e.target.value)}>
                <option value="">{t("没有车位", "No carpark")}</option>
                {carparks.map((c) => (
                  <option key={c.roomCode} value={c.roomCode}>
                    {codeText.roomLabel(c.roomCode)}
                    {c.lot ? ` · Lot ${c.lot}` : ""}
                    {c.rent ? ` · ${fmtMoney(c.rent)}` : ""}
                  </option>
                ))}
                <option value={CUSTOM_CARPARK}>{t("其他车位（自己填租金）", "Other carpark (enter rent)")}</option>
              </select>
            </Field>
            {f.carpark && (
              <Field label={t("车位月租 (RM)", "Carpark rent (RM)")}>
                <input className="input" type="number" inputMode="decimal" value={f.carparkRent} onChange={set("carparkRent")} />
              </Field>
            )}
            <Field label={t("入住日期", "Move-in date")}>
              <input className="input" type="date" value={f.moveInDate} onChange={(e) => setMoveIn(e.target.value)} />
            </Field>
            <Field label={t("租约开始日", "Tenancy start")}>
              <input
                className="input"
                type="date"
                value={f.commencementDate}
                onChange={(e) => setF((s) => ({ ...s, commencementDate: e.target.value }))}
              />
            </Field>
            <Field label={t("租期（月）", "Tenure (months)")}>
              <input className="input" type="number" inputMode="numeric" value={f.tenureMonths} onChange={set("tenureMonths")} />
            </Field>
            <label className="flex items-center gap-2 text-sm sm:pt-6">
              <input type="checkbox" checked={f.chargeProrata} onChange={(e) => setF((s) => ({ ...s, chargeProrata: e.target.checked }))} />
              <span>
                {t("有 Pro-rata（入住日算到月尾）", "Pro-rata (move-in day to the month end)")}
                {result?.prorataNotNeeded && (
                  <span className="block text-xs text-amber-700">
                    {t("入住日在第一个完整的月里面，那个月已经是预付租金，不用 Pro-rata", "Move-in falls inside the first full month — that month is the advance, so no pro-rata")}
                  </span>
                )}
              </span>
            </label>
          </>
        )}
      </div>

      {room && (
        <div className="mt-3">
          <button onClick={() => setShowFees((v) => !v)} className="text-left text-sm font-semibold text-brand">
            {showFees ? "▾" : "▸"} {t("押金和费用：默认按楼盘，要改按这里", "Deposits & fees: building defaults — tap to change")}
          </button>
          {!showFees && <p className="mt-0.5 text-xs text-gray-500">{feeSummary}</p>}
          {showFees && (
            <div className="mt-2 grid grid-cols-2 gap-3 rounded-lg bg-gray-50 p-3 sm:grid-cols-3">
              <Field label={t("押金（月）", "Security deposit (months)")}>
                <input className="input" type="number" inputMode="decimal" step="0.5" value={f.securityMonths} onChange={set("securityMonths")} />
              </Field>
              <Field label={t("或押金固定金额 RM", "Or fixed deposit RM")}>
                <input className="input" type="number" inputMode="decimal" placeholder={t("自动", "auto")} value={f.securityCustom} onChange={set("securityCustom")} />
              </Field>
              <label className="col-span-2 flex items-center gap-2 text-sm sm:col-span-1 sm:pt-6">
                <input type="checkbox" checked={f.depositIncludesCarpark} onChange={(e) => setF((s) => ({ ...s, depositIncludesCarpark: e.target.checked }))} />
                {t("押金也按车位租金算", "Deposit includes carpark rent")}
              </label>
              <Field label={t("水电押金（月）", "Utilities deposit (months)")}>
                <input className="input" type="number" inputMode="decimal" step="0.5" value={f.utilitiesMonths} onChange={set("utilitiesMonths")} />
              </Field>
              <Field label={t("或水电押金 RM", "Or fixed utilities RM")}>
                <input className="input" type="number" inputMode="decimal" placeholder={t("自动", "auto")} value={f.utilitiesCustom} onChange={set("utilitiesCustom")} />
              </Field>
              <Field label={t("预付租金（月）", "Advance rental (months)")}>
                <input className="input" type="number" inputMode="decimal" value={f.advanceMonths} onChange={set("advanceMonths")} />
              </Field>
              <Field label={t("门卡（套）", "Access cards (sets)")}>
                <input className="input" type="number" inputMode="numeric" value={f.accessCardSets} onChange={set("accessCardSets")} />
              </Field>
              <Field label={t("每套门卡 RM", "Per set RM")}>
                <input className="input" type="number" inputMode="decimal" value={f.accessCardPerSet} onChange={set("accessCardPerSet")} />
              </Field>
              <Field label={t("Admin fee RM", "Admin fee RM")}>
                <input className="input" type="number" inputMode="decimal" value={f.adminFee} onChange={set("adminFee")} />
              </Field>
              <Field label={t("或 pro-rata 固定金额 RM", "Or fixed pro-rata RM")}>
                <input className="input" type="number" inputMode="decimal" placeholder={t("自动", "auto")} value={f.prorataCustom} onChange={set("prorataCustom")} />
              </Field>
              <Field label={t("付款期限（可不填）", "Pay by (optional)")}>
                <input className="input" type="date" value={f.payBy} onChange={set("payBy")} />
              </Field>
            </div>
          )}
        </div>
      )}

      {result && !result.ok && <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{errorText[result.error ?? ""] ?? result.error}</div>}

      {result?.ok && (
        <>
          <div className="mt-4 rounded-xl border border-brand/20 bg-brand-light/40 p-3.5">
            <div className="mb-2 text-xs text-gray-500">
              {t("每月租金", "Monthly rental")} {fmtMoney(result.monthlyRent)}
              {result.prorataDays > 0 && ` · ${t(`Pro-rata ${result.prorataDays} 天`, `Pro-rata ${result.prorataDays} days`)}`}
            </div>
            <div className="space-y-1 text-sm">
              {result.lines.map((l) => (
                <div key={l.key} className="flex justify-between gap-3">
                  <span className="text-gray-700">{lineLabel(l, locale === "en" ? "en" : "zh")}</span>
                  <span className="shrink-0 font-semibold">{fmtMoney(l.amount)}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 flex items-end justify-between border-t border-brand/20 pt-2">
              <span className="text-sm text-gray-600">{t("交钥匙前总额", "Total before key handover")}</span>
              <span className="text-xl font-bold text-brand">{fmtMoney(result.total)}</span>
            </div>
            <div className="text-right text-xs text-gray-500">
              {t("其中可退还押金", "Refundable deposits")} {fmtMoney(result.refundable)}
            </div>
            {input && (
              <div className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
                {t("转账备注一定要写房号", "Transfer reference must be the room code")} <b className="text-sm">{input.roomCode}</b>
                {t("（PDF 和文字都会大字提醒租客）", " (the PDF and the text both remind the tenant in bold)")}
              </div>
            )}
          </div>

          <div className="mt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-gray-700">{forAgent ? t("发给租客", "Send to the tenant") : t("发给租客 / Agent", "Send to tenant / agent")}</span>
              <div className="flex rounded-lg bg-brand-light p-0.5 text-xs">
                {(["en", "zh"] as const).map((l) => (
                  <button key={l} onClick={() => setLang(l)} className={`rounded-md px-2.5 py-1 font-semibold ${lang === l ? "bg-brand text-white" : "text-brand"}`}>
                    {l === "en" ? "English" : "中文"}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {!forAgent && (
                <select
                  className="input"
                  value={agentIdx}
                  onChange={(e) => {
                    setAgentIdx(e.target.value);
                    const a = e.target.value === "" ? null : options.agents[Number(e.target.value)];
                    setPhone(a?.phone ?? "");
                  }}
                >
                  <option value="">{t("— 选 Agent（或自己填租客号码）—", "— Choose an agent (or type the tenant's number) —")}</option>
                  {options.agents.map((a, i) => (
                    <option key={`${a.name}-${i}`} value={i}>
                      {a.name}
                      {a.phone ? ` · ${a.phone}` : ` · ${t("没有电话", "no phone")}`}
                    </option>
                  ))}
                </select>
              )}
              <input className="input" type="tel" inputMode="tel" placeholder={forAgent ? t("租客 WhatsApp 号码", "Tenant's WhatsApp no.") : t("WhatsApp 号码，例如 012-345 6789", "WhatsApp no., e.g. 012-345 6789")} value={phone} onChange={(e) => setPhone(e.target.value)} />
              <input
                className="input sm:col-span-2"
                placeholder={t("租客名字（印在 PDF 上，可不填）", "Tenant's name (printed on the PDF, optional)")}
                value={tenantName}
                onChange={(e) => setTenantName(e.target.value)}
              />
            </div>
            {phone && !wa && <div className="mt-1 text-xs text-red-600">{t("号码好像不对，WhatsApp 会让你自己选联系人", "That number doesn't look right — WhatsApp will ask you to pick a chat")}</div>}
            {hasUnprintable(tenantName) && (
              <div className="mt-1 text-xs text-amber-700">{t("PDF 只印英文，名字里的中文会被拿掉", "The PDF prints English only — Chinese letters in the name are left out")}</div>
            )}

            <div className="mt-3 flex gap-2">
              <button onClick={sendPdf} disabled={!pdf} className="btn-primary flex flex-1 items-center justify-center gap-1.5 py-3 sm:py-2.5">
                <IconReceipt size={18} />
                {pdf ? t("PDF 发给租客", "Send PDF to tenant") : t("PDF 准备中…", "Preparing PDF…")}
              </button>
              <button
                onClick={downloadPdf}
                disabled={!pdf}
                aria-label={t("下载 PDF", "Download PDF")}
                title={t("下载 PDF", "Download PDF")}
                className="btn-soft flex w-12 shrink-0 items-center justify-center px-0 disabled:opacity-50"
              >
                <IconDownload size={19} />
              </button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <a href={waHref} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#25D366] px-2 py-2.5 text-sm font-semibold text-white hover:opacity-90">
                <IconChat size={18} />
                {t("WhatsApp 文字", "WhatsApp text")}
              </a>
              <button onClick={copy} className="btn-soft flex items-center justify-center gap-1.5 py-2.5">
                <IconCopy size={17} />
                {t("复制文字", "Copy text")}
              </button>
            </div>
            <p className="mt-1.5 text-xs text-gray-400">
              {t(
                "PDF 只有英文。手机：按「PDF 发给租客」→ 选 WhatsApp。电脑：会下载 PDF、打开 WhatsApp，把 PDF 附上再发。",
                "The PDF is in English. Phone: tap Send PDF → pick WhatsApp. Computer: the PDF downloads and WhatsApp opens — attach it there."
              )}
            </p>

            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-semibold text-brand">{t("看文字内容", "Show the text")}</summary>
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-50 p-3 font-sans text-[13px] leading-relaxed text-gray-800">{text}</pre>
              <p className="mt-1 text-xs text-gray-400">{t("WhatsApp 会把 *星号* 中间的字显示成粗体。", "WhatsApp shows text between *asterisks* in bold.")}</p>
            </details>
          </div>
        </>
      )}
    </Sheet>
  );
}
