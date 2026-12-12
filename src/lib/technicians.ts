/**
 * 维修工名单 — docs/RULES.md 第 25 条. Who can be sent to fix things:
 *   - 内部：公司自己的人（账号有 Worker 身份），资料存在 User 上
 *   - 外包：Contractor（公司 / 承包商），下面可以有分包商 (subcontractor) 和工人
 * Everyone keeps 名字、电话、IC / Passport、银行、户口号码、负责什么. IC and bank are only for
 * Boss / Admin. Pure functions only (no database), so tests can lock every rule.
 */

type Who = { role: string };

/** Boss / Admin see the list (IC + bank inside) and change it. */
export function canManageTechnicians(who: Who | null | undefined): boolean {
  return !!who && (who.role === "BOSS" || who.role === "ADMIN");
}

/** 负责什么 — the usual kinds of work; anything else can be typed in. */
export const REPAIR_SCOPES: readonly string[] = [
  "冷气",
  "水喉",
  "电工",
  "隔间 / 装修",
  "油漆",
  "木工 / 家具",
  "锁 / 门卡",
  "家电维修",
  "热水器",
  "网络 / WiFi",
  "清洁",
  "搬运",
];

export type MemberKind = "SUBCONTRACTOR" | "WORKER";
export const MEMBER_KIND_LABELS: Record<MemberKind, { zh: string; en: string }> = {
  SUBCONTRACTOR: { zh: "分包商", en: "Subcontractor" },
  WORKER: { zh: "工人", en: "Worker" },
};

/** Trimmed, no blanks, no repeats (case-insensitive), at most 20. */
export function cleanScope(list: readonly string[] | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list ?? []) {
    const s = raw.trim().replace(/\s+/g, " ");
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s.slice(0, 40));
    if (out.length >= 20) break;
  }
  return out;
}

/** 车牌 written one way: capitals, no spaces or dashes — "wrf 8100" and "WRF-8100" are both
 * "WRF8100". "" if nothing is left. */
export function cleanCarPlate(raw: string | null | undefined): string {
  return (raw ?? "").toUpperCase().replace(/[\s\-–—]+/g, "").slice(0, 15);
}

/** A person's 车牌: each cleaned, blanks dropped, the same plate kept once, at most 10. */
export function cleanCarPlates(list: readonly string[] | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of list ?? []) {
    const p = cleanCarPlate(raw);
    if (!p || out.includes(p)) continue;
    out.push(p);
    if (out.length >= 10) break;
  }
  return out;
}

export type PersonInfo = {
  phone?: string | null;
  icOrPassport?: string | null;
  bankName?: string | null;
  bankAccountName?: string | null;
  bankAccountNumber?: string | null;
};

/** What's still missing for this person (shown as 「资料不齐」 so it gets filled in before paying;
 * 维修工钱 can't be paid out until it's all there — docs/RULES.md 第 31 条). */
export function missingInfo(p: PersonInfo): ("phone" | "ic" | "bankName" | "bankAccountName" | "bankAccount")[] {
  const blank = (v?: string | null) => !v || !v.trim();
  const out: ("phone" | "ic" | "bankName" | "bankAccountName" | "bankAccount")[] = [];
  if (blank(p.phone)) out.push("phone");
  if (blank(p.icOrPassport)) out.push("ic");
  if (blank(p.bankName)) out.push("bankName");
  if (blank(p.bankAccountName)) out.push("bankAccountName");
  if (blank(p.bankAccountNumber)) out.push("bankAccount");
  return out;
}

export const MISSING_LABELS: Record<ReturnType<typeof missingInfo>[number], { zh: string; en: string }> = {
  phone: { zh: "电话", en: "Phone" },
  ic: { zh: "IC / Passport", en: "IC / Passport" },
  bankName: { zh: "银行", en: "Bank" },
  bankAccountName: { zh: "户口名字", en: "Account name" },
  bankAccount: { zh: "户口号码", en: "Account no." },
};

/** Phone as typed → digits for a WhatsApp link (Malaysia: 012… → 6012…). Null if it isn't a number. */
export function waNumber(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  if (d.length < 8) return null;
  if (d.startsWith("60")) return d;
  if (d.startsWith("0")) return "6" + d;
  return d;
}

/**
 * The name a 外包 job is saved under (`MaintenanceRequest.assignedTo`), so it still reads right
 * after the contractor leaves the list, and the 会计导出 adds wages up per person:
 * "Anson Renovation" or "Anson Renovation · Ali".
 */
export function assigneeLabel(contractorName: string, memberName?: string | null): string {
  const c = contractorName.trim();
  const m = (memberName ?? "").trim();
  return m ? `${c} · ${m}` : c;
}
