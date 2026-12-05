/**
 * 采购 — docs/RULES.md 第 24 条. 采购员 (or 装修部 / Boss / Admin) asks to buy something with a
 * budget → a shareholder working as Boss approves → it's bought with company money → recorded
 * with the receipt, which books an Expense (that unit's, or company overhead) in the P&L month of
 * the receipt date. Money a person paid out of their own pocket goes through 报销 instead.
 * Pure functions only (no database), so tests/rules.test.ts can lock every rule.
 */
import { isBossUser } from "./roles";

type Who = { sub: string; role: string };

export type PurchaseStatus =
  | "PENDING"
  | "RETURNED"
  | "REJECTED"
  | "APPROVED"
  | "BOUGHT";
export const PURCHASE_STATUSES: readonly PurchaseStatus[] = [
  "PENDING",
  "RETURNED",
  "REJECTED",
  "APPROVED",
  "BOUGHT",
];

export const PURCHASE_STATUS_LABELS: Record<
  PurchaseStatus,
  { zh: string; en: string }
> = {
  PENDING: { zh: "待审批", en: "Pending" },
  RETURNED: { zh: "退回修改", en: "Returned" },
  REJECTED: { zh: "已拒绝", en: "Rejected" },
  APPROVED: { zh: "已批准·待买", en: "Approved · to buy" },
  BOUGHT: { zh: "已买", en: "Bought" },
};

/** What a purchase is for — the Expense category it's booked under. */
export const PURCHASE_CATEGORIES = [
  "FURNITURE",
  "SUPPLIES",
  "MAINTENANCE",
  "CLEANING",
  "OFFICE",
  "OTHER",
] as const;
export type PurchaseCategory = (typeof PURCHASE_CATEGORIES)[number];

export const MAX_PURCHASE_RECEIPTS = 6;

/** Who uses 采购 (asks to buy, sees every purchase): Boss, Admin, 采购员, 装修部. */
export const PURCHASE_ROLES = [
  "BOSS",
  "ADMIN",
  "PURCHASER",
  "RENOVATION",
] as const;

export function canUsePurchases(user: { role: string } | null): boolean {
  return !!user && (PURCHASE_ROLES as readonly string[]).includes(user.role);
}

/** Approve / 退回修改 / reject: working as Boss (isBossUser), own requests too (like 报销). */
export function canApprovePurchases(user: Who | null): boolean {
  return !!user && isBossUser(user);
}

/** Record that it was bought (with the receipt): 采购员, Boss, Admin. */
export function canRecordBought(user: { role: string } | null): boolean {
  return !!user && ["BOSS", "ADMIN", "PURCHASER"].includes(user.role);
}

export const isOwnPurchase = (
  user: { sub: string },
  p: { requestedById: string },
) => p.requestedById === user.sub;

/** The person who asked changes it only before it's approved: 待审批 or 退回修改 (and it goes back to 待审批). */
export function requesterCanEdit(status: PurchaseStatus): boolean {
  return status === "PENDING" || status === "RETURNED";
}

/** Boss / Admin change it any time before it's bought; the person who asked, as above. */
export function canEditPurchase(
  user: Who,
  p: { requestedById: string; status: PurchaseStatus },
): boolean {
  if (p.status === "BOUGHT" || p.status === "REJECTED") return false;
  if (user.role === "BOSS" || user.role === "ADMIN") return true;
  return isOwnPurchase(user, p) && requesterCanEdit(p.status);
}

/** Delete (10 秒内可撤回): anything not bought yet, by the person who asked or Boss / Admin. A
 * bought one has its expense booked — Boss takes the 已买 back first. */
export function canDeletePurchase(
  user: Who,
  p: { requestedById: string; status: PurchaseStatus },
): boolean {
  if (p.status === "BOUGHT") return false;
  return (
    user.role === "BOSS" || user.role === "ADMIN" || isOwnPurchase(user, p)
  );
}

/** After an edit: back to 待审批 if it was 退回修改, or if an approved one's budget went up. */
export function statusAfterEdit(
  status: PurchaseStatus,
  oldBudget: number,
  newBudget: number,
): PurchaseStatus {
  if (status === "RETURNED") return "PENDING";
  if (status === "APPROVED" && newBudget > oldBudget + 0.005) return "PENDING";
  return status;
}

/** How much the real price went over the approved budget (0 = within it). Still recorded, but
 * the shareholders get an email and the list shows it in red. */
export function overBudget(budget: number, paid: number): number {
  const over = Math.round((paid - budget) * 100) / 100;
  return over > 0 ? over : 0;
}

/** P&L month = the receipt's date (YYYY-MM), like 报销. */
export function purchasePeriodMonth(purchaseDate: string): string {
  return purchaseDate.slice(0, 7);
}
