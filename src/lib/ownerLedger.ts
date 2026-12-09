/**
 * 屋主清单、公司付出去的押金 (docs/RULES.md 第 26 条). Pure rules — the pages, API and tests share them.
 * Nothing is stored twice: owners come from each unit's 屋主资料 (Property.landlord + PropertyInfo),
 * deposits from Property.ownerDeposit, AccessCard.deposit and UtilityAccount.deposit.
 */
import { addDays } from "@/lib/tenure";

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Days before a lease ends that it counts as 快到期 when the unit has no 续约通知期 of its own. */
export const OWNER_LEASE_NOTICE_DAYS = 90;

export type LeaseState = "ENDED" | "EXPIRING" | "OK" | "NO_DATE";

/** ENDED = end date passed; EXPIRING = within the notice period (the unit's 续约通知期, else 90 days). */
export function leaseState(end: string | null, today: string, noticeDays?: number | null): LeaseState {
  if (!end) return "NO_DATE";
  if (end < today) return "ENDED";
  return end <= addDays(today, noticeDays || OWNER_LEASE_NOTICE_DAYS) ? "EXPIRING" : "OK";
}

export const LEASE_STATE: Record<LeaseState, { zh: string; en: string; tone: "rose" | "amber" | "teal" | "gray" }> = {
  ENDED: { zh: "已到期", en: "Ended", tone: "rose" },
  EXPIRING: { zh: "快到期", en: "Expiring", tone: "amber" },
  OK: { zh: "生效中", en: "Active", tone: "teal" },
  NO_DATE: { zh: "没有到期日", en: "No end date", tone: "gray" },
};

/** 包租 = we pay the owner a fixed rent; 代管 = we manage for a % fee. */
export type UnitKind = "LEASED" | "MANAGED";
export const unitKind = (u: { ownerRentalAmount: number | null; managementFeeRate: number | null }): UnitKind | null =>
  u.ownerRentalAmount ? "LEASED" : u.managementFeeRate ? "MANAGED" : null;

export interface OwnerUnit {
  propertyCode: string;
  unitRef: string | null;
  name: string;
  kind: UnitKind | null;
  rent: number | null;
  deposit: number | null;
  feeRate: number | null;
  leaseStart: string | null;
  leaseEnd: string | null;
  noticeDays: number | null;
  phone: string | null;
  payeeName: string | null;
}

export interface OwnerRow {
  key: string;
  name: string;
  phones: string[];
  units: OwnerUnit[];
  /** 包租 rent paid to this owner each month. */
  monthlyRent: number;
  /** 屋主押金 the company paid this owner. */
  deposit: number;
  /** Earliest lease end among the units (the one to act on first). */
  nextEnd: string | null;
  state: LeaseState;
}

/** The 屋主名字 ignoring case and extra spaces — same rule as 屋主报表 (第 25 条). */
export const ownerKeyOf = (name: string | null | undefined) =>
  (name ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/** One row per owner (units with the same 屋主名字 together), soonest lease end first. */
export function groupOwners(units: (OwnerUnit & { landlord: string | null })[], today: string): OwnerRow[] {
  const map = new Map<string, OwnerRow>();
  for (const u of units) {
    const key = ownerKeyOf(u.landlord);
    if (!key) continue;
    const name = (u.landlord ?? "").trim().replace(/\s+/g, " ");
    const row = map.get(key) ?? { key, name, phones: [], units: [], monthlyRent: 0, deposit: 0, nextEnd: null, state: "NO_DATE" as LeaseState };
    if (row.name === row.name.toLowerCase() && name !== name.toLowerCase()) row.name = name;
    if (u.phone && !row.phones.includes(u.phone)) row.phones.push(u.phone);
    row.units.push(u);
    if (u.kind === "LEASED") row.monthlyRent = round2(row.monthlyRent + (u.rent ?? 0));
    if (u.kind === "LEASED") row.deposit = round2(row.deposit + (u.deposit ?? 0));
    map.set(key, row);
  }
  const rank: Record<LeaseState, number> = { ENDED: 0, EXPIRING: 1, OK: 2, NO_DATE: 3 };
  for (const r of map.values()) {
    const states = r.units.map((u) => ({ end: u.leaseEnd, s: leaseState(u.leaseEnd, today, u.noticeDays) }));
    const first = states.sort((a, b) => rank[a.s] - rank[b.s] || (a.end ?? "9").localeCompare(b.end ?? "9"))[0];
    r.state = first?.s ?? "NO_DATE";
    r.nextEnd = r.units.map((u) => u.leaseEnd).filter((d): d is string => !!d).sort()[0] ?? null;
  }
  return [...map.values()].sort((a, b) => rank[a.state] - rank[b.state] || (a.nextEnd ?? "9").localeCompare(b.nextEnd ?? "9") || a.name.localeCompare(b.name));
}

export type DepositKind = "OWNER" | "CARD" | "UTILITY";
export const DEPOSIT_KIND: Record<DepositKind, { zh: string; en: string }> = {
  OWNER: { zh: "屋主押金", en: "Owner deposit" },
  CARD: { zh: "门卡 / 车卡押金", en: "Card deposit" },
  UTILITY: { zh: "水电 / WiFi 押金", en: "Utility / WiFi deposit" },
};

export interface DepositOut {
  kind: DepositKind;
  propertyCode: string;
  unitRef: string | null;
  unitName: string;
  /** Who holds the money: owner, management office, TNB, TIME… */
  heldBy: string | null;
  label: string;
  amount: number;
  /** When it should come back: utility contract end, else the owner lease end. */
  backOn: string | null;
  state: LeaseState;
}

/** When a deposit should come back: its own contract end (WiFi plan), else the unit's owner lease end. */
export const depositBackOn = (own: string | null, leaseEnd: string | null) => own || leaseEnd || null;

export function depositTotals(rows: DepositOut[]) {
  const by: Record<DepositKind, number> = { OWNER: 0, CARD: 0, UTILITY: 0 };
  for (const r of rows) by[r.kind] = round2(by[r.kind] + r.amount);
  const due = round2(rows.filter((r) => r.state === "ENDED").reduce((s, r) => s + r.amount, 0));
  return { by, total: round2(by.OWNER + by.CARD + by.UTILITY), due };
}
