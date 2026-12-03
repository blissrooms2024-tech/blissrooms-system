/**
 * 未清账单 — which bills are still owed, and how much of each (docs/RULES.md 第 5 条). The one
 * answer for the dashboard tiles, the 未清账单 page and the property overview, so they always
 * agree with the contract's own 还欠:
 *  - only bills (rows with a due date) — a rejected slip with no bill behind it is a record, not
 *    a debt;
 *  - a move-in package item (押金 … 房租) owes what billsStillOwed says: money recorded another
 *    way (收款, the booking) already covers it, and a forfeited booking owes nothing;
 *  - any other bill (电费、冷气、其他 …) owes amountDue − amountPaid.
 */
import {
  billsStillOwed,
  cents,
  isBill,
  isBreakdownItem,
  rm,
  type ContractFieldsForBreakdown,
  type PaymentFieldsForBreakdown,
} from "@/lib/billBreakdown";

export const OPEN_BILL_STATUSES = ["PENDING", "PENDING_REVIEW", "REJECTED"] as const;

export interface OpenBill<P> {
  payment: P;
  /** RM still owed on it, > 0. */
  owed: number;
}

/** A contract's bills still owed, with what each still owes. */
export function openBillsOf<P extends PaymentFieldsForBreakdown>(
  contract: ContractFieldsForBreakdown,
  payments: P[],
  isCarpark: boolean
): OpenBill<P>[] {
  const stillOwed = billsStillOwed(contract, payments, isCarpark);
  const out: OpenBill<P>[] = [];
  for (const p of payments) {
    if (!isBill(p) || !(OPEN_BILL_STATUSES as readonly string[]).includes(p.status)) continue;
    const owedC = isBreakdownItem(p.type) ? (stillOwed.get(p.paymentCode) ?? 0) : Math.max(cents(p.amountDue) - cents(p.amountPaid), 0);
    if (owedC > 0) out.push({ payment: p, owed: rm(owedC) });
  }
  return out;
}

/** Count and RM of a list of open bills. */
export function sumOpen(bills: { owed: number }[]): { count: number; amount: number } {
  return { count: bills.length, amount: rm(bills.reduce((s, b) => s + cents(b.owed), 0)) };
}
