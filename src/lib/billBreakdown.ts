const BREAKDOWN_ITEMS = [
  "DEPOSIT", "UTILITIES", "ADMIN_FEE", "RENEWAL_FEE", "ACCESS_CARD", "CARPARK", "RENTAL",
  "ELECTRIC", "AC", "DRYER", "OTHER", "LATE_FEE",
] as const;
/** 只租车位 (the contract's room is a carpark): 押金, Admin Fee, 门卡押 and the carpark rent — no
 * 水电押 or room rent (docs/RULES.md 第 2 条). 押金 / Admin Fee can be 0 on the contract. */
const CARPARK_ONLY_ITEMS = ["DEPOSIT", "ADMIN_FEE", "RENEWAL_FEE", "ACCESS_CARD", "CARPARK", "OTHER", "LATE_FEE"] as const;
export type BreakdownItemType = (typeof BREAKDOWN_ITEMS)[number];
export const BREAKDOWN_ITEM_TYPES: readonly BreakdownItemType[] = BREAKDOWN_ITEMS;

/** 押金 = 押金 + 水电押金 + 门卡押金 — everywhere: the tenant's Move-in gate, the Agent's 押金欠
 * column, the commission's 待发 check (docs/RULES.md「押金」). */
export const DEPOSIT_ITEMS = ["DEPOSIT", "UTILITIES", "ACCESS_CARD"] as const;
const isDepositItem = (item: string) => (DEPOSIT_ITEMS as readonly string[]).includes(item);

/** Paid once, at move-in: what's owed is the amount on the contract (docs/RULES.md 第 5 条). */
export const ONE_TIME_ITEMS = ["DEPOSIT", "UTILITIES", "ADMIN_FEE", "RENEWAL_FEE", "ACCESS_CARD"] as const;
const isOneTime = (item: string) => (ONE_TIME_ITEMS as readonly string[]).includes(item);
/** Charged only by their bills — nothing on the contract (docs/RULES.md 第 5 条): 续约行政费 and
 * the other charges (电费、冷气、洗衣烘干、其他、迟交罚款). Owed = what was billed (or paid). */
export const BILLED_ONLY_ITEMS = ["RENEWAL_FEE", "ELECTRIC", "AC", "DRYER", "OTHER", "LATE_FEE"] as const;
const isBilledOnly = (item: string) => (BILLED_ONLY_ITEMS as readonly string[]).includes(item);
export const isBreakdownItem = (item: string): item is BreakdownItemType =>
  (BREAKDOWN_ITEMS as readonly string[]).includes(item);

/** 押金还欠: what's still owed on the three deposits of a breakdown. */
export function depositsOwed(b: Pick<BillBreakdown, "breakdown">): number {
  return b.breakdown.filter((r) => isDepositItem(r.item)).reduce((s, r) => s + r.outstanding, 0);
}

/** 押金 due / paid / owed on a breakdown (the Agent pages show all three). */
export function depositTotals(b: Pick<BillBreakdown, "breakdown">) {
  const rows = b.breakdown.filter((r) => isDepositItem(r.item));
  return {
    due: rm(rows.reduce((s, r) => s + cents(r.due), 0)),
    paid: rm(rows.reduce((s, r) => s + cents(r.paid), 0)),
    owed: rm(rows.reduce((s, r) => s + cents(r.outstanding), 0)),
  };
}

export interface ContractFieldsForBreakdown {
  securityDeposit: unknown;
  utilitiesDeposit: unknown;
  adminFee: unknown;
  accessCardDeposit: unknown;
  carparkRental: unknown;
  roomRental: unknown;
  /** Pro-rata on the agreement (docs/RULES.md 第 3 条): owed on top of the advance month, never
   * inside it (第 5 条). Required, so no page can forget it. */
  prorataAmount: unknown;
  /** Set when the tenant cancelled and the booking was kept (「取消 + 没收 Booking」): nothing
   * more is owed — 总款 = 已收 (docs/RULES.md 第 5 条). Required, so no page can forget it. */
  bookingForfeitedAt: Date | string | null;
}

/** Was this contract cancelled with its booking kept (「取消 + 没收 Booking」)? */
export const isBookingForfeited = (c: Pick<ContractFieldsForBreakdown, "bookingForfeitedAt">) => c.bookingForfeitedAt != null;
export interface PaymentFieldsForBreakdown {
  type: string;
  amountDue: unknown;
  amountPaid: unknown;
  status: string;
  /** Set on a bill (Admin's 开账单, the monthly rent, Pro-rata, the renewal fee). A payment
   * recorded on its own — 收款, the booking receipt, the tenant's own 一次付清 slip — has none. */
  dueDate: Date | string | null;
  /** PY-0001, PY-0002 … — the order the rows were recorded in. */
  paymentCode: string;
}

export interface BreakdownRow {
  item: BreakdownItemType;
  due: number;
  paid: number;
  outstanding: number;
  /** Slips for this item still waiting for Admin's review (not counted as paid yet). */
  reviewing: number;
  /** The part of this item's 还欠 the 预收余额 covers. */
  offset: number;
}

export interface BillBreakdown {
  items: readonly BreakdownItemType[];
  breakdown: BreakdownRow[];
  totalDue: number;
  totalPaid: number;
  totalOutstanding: number;
  /** Paid beyond everything owed (shown with 还欠, not as a box of its own). */
  overpaid: number;
}

/** Money is worked out in sen, so 0.1 + 0.2 never leaves a RM0.00000001 "还欠". */
export const cents = (v: unknown) => Math.round(Number(v) * 100) || 0;
export const rm = (c: number) => Math.round(c) / 100;

/** A bill asks for money; a payment row without a due date only records money received. */
export const isBill = (p: { dueDate: Date | string | null }) => p.dueDate != null;

/** Number at the end of a payment code (PY-0012 → 12), for "recorded in this order". */
export function codeNo(code: string): number {
  const m = /(\d+)\D*$/.exec(code);
  return m ? Number(m[1]) : 0;
}
export function byRecorded(a: { paymentCode: string }, b: { paymentCode: string }) {
  return codeNo(a.paymentCode) - codeNo(b.paymentCode) || a.paymentCode.localeCompare(b.paymentCode);
}

export function contractAmount(contract: ContractFieldsForBreakdown, item: BreakdownItemType): unknown {
  switch (item) {
    case "DEPOSIT":
      return contract.securityDeposit;
    case "UTILITIES":
      return contract.utilitiesDeposit;
    case "ADMIN_FEE":
      return contract.adminFee;
    case "RENEWAL_FEE":
    case "ELECTRIC":
    case "AC":
    case "DRYER":
    case "OTHER":
    case "LATE_FEE":
      // Not on the contract: what's owed is what was billed (or recorded) for it.
      return 0;
    case "ACCESS_CARD":
      return contract.accessCardDeposit;
    case "CARPARK":
      return contract.carparkRental;
    case "RENTAL":
      // The agreement asks for the advance month and, on top, the Pro-rata (docs/RULES.md 第 3、5
      // 条) — both are room rent. So the Pro-rata bill opened with the contract is a request for
      // part of this, and the advance is still owed beside it.
      return rm(cents(contract.roomRental) + cents(contract.prorataAmount));
  }
}

/** One item's rows run through the rule: what's owed (sen), and for a monthly item how much of
 * each payment went to the advance month on the contract (the rest paid bills). */
function itemLedger<P extends PaymentFieldsForBreakdown>(item: BreakdownItemType, refC: number, rows: P[]) {
  const paidC = rows.filter((p) => p.status === "Paid").reduce((s, p) => s + cents(p.amountPaid), 0);
  const reviewingC = rows.filter((p) => p.status === "PENDING_REVIEW").reduce((s, p) => s + cents(p.amountPaid), 0);
  const toAdvance = new Map<P, number>();
  let dueC: number;
  if (isOneTime(item) || isBilledOnly(item)) {
    // The contract's amount is what's owed. A bill only asks for (part of) it — so a bill for the
    // balance, or a second bill for the same deposit, never makes it owed twice. Only bills that
    // add up to more than the contract raise it.
    const billedC = rows.filter(isBill).reduce((s, p) => s + cents(p.amountDue), 0);
    // Money recorded as this item is a charge for it, never a 多付 (e.g. a 续约行政费 recorded as
    // Admin Fee on top of the move-in one): 总款 covers it, so 总款 − 已收 = 还欠.
    dueC = Math.max(refC, billedC, paidC);
  } else {
    // The contract's amount is the advance (the first full month), plus for room rent the
    // Pro-rata on the agreement (contractAmount). A bill asking for that — the Pro-rata bill
    // opened with the contract — fits inside it; every bill beyond adds on top. A payment
    // recorded without a bill counts towards the contract's amount while it isn't covered yet;
    // beyond that it pays the bills — it never becomes a second charge itself.
    let chargedC = 0;
    for (const p of [...rows].sort(byRecorded)) {
      if (isBill(p)) chargedC += cents(p.amountDue);
      else if (p.status === "Paid") {
        const a = Math.min(cents(p.amountPaid), Math.max(refC - chargedC, 0));
        toAdvance.set(p, a);
        chargedC += a;
      }
    }
    dueC = Math.max(refC, chargedC, paidC);
  }
  return { dueC, paidC, reviewingC, outstandingC: Math.max(dueC - paidC, 0), toAdvance };
}

/** 预收余额: money kept from a 收款 that was more than what was owed then (CREDIT rows, the
 * draw-downs negative). Never below 0. */
function creditCents(payments: PaymentFieldsForBreakdown[]): number {
  return Math.max(payments.filter((p) => p.type === "CREDIT" && p.status === "Paid").reduce((s, p) => s + cents(p.amountPaid), 0), 0);
}

/**
 * Every item's ledger, with the 预收余额 netted off (docs/RULES.md 第 5 条): it covers the items
 * still owing in the 收款 order (押金 → 水电押 → Admin Fee → 续约行政费 → 门卡押 → 车位 → 房租 → 电费 … 罚款), so 还欠 =
 * 总款 − 已收 and money paid ahead isn't a box of its own. (Money recorded as an item is that
 * item's charge — itemLedger — so only the 预收余额 is netted.) A cancelled booking owes nothing,
 * so nothing is netted on it.
 */
function nettedLedgers(contract: ContractFieldsForBreakdown, payments: PaymentFieldsForBreakdown[], items: readonly BreakdownItemType[]) {
  const ledgers = items.map((item) => ({ item, ...itemLedger(item, cents(contractAmount(contract, item)), payments.filter((p) => p.type === item)) }));
  const forfeited = isBookingForfeited(contract);
  const creditC = forfeited ? 0 : creditCents(payments);
  let extraC = creditC;
  const netted = ledgers.map((l) => {
    const offsetC = Math.min(l.outstandingC, extraC);
    extraC -= offsetC;
    return { ...l, offsetC, owedC: l.outstandingC - offsetC };
  });
  return { netted, creditC, overpaidC: extraC };
}

/**
 * 总款 / 已收 / 还欠 per move-in-package item — the single source of truth for every page that
 * shows or checks what a contract owes (Admin, Agent and tenant alike: docs/RULES.md 第 5 条).
 *
 *  - 押金 / 水电押金 / 门卡押金 / Admin Fee: owed = the amount on the contract (or the bills, if
 *    they add up to more). Bills are requests for that amount, not extra charges.
 *  - 房租 / 车位: owed = the contract's monthly amount (the advance month) + every bill on top;
 *    for 房租 the Pro-rata on the agreement too (it was hidden inside the advance month until the
 *    first full month's row came, so 总款 / 还欠 came out lower than the agreement — CT-0101).
 *  - 续约行政费, 电费 / 冷气 / 洗衣烘干, 其他, 迟交罚款: owed = their bills (nothing on the contract).
 *  - Paid = every row marked Paid. A slip still waiting for review (or rejected) is neither owed
 *    nor paid — it used to be counted as a new charge, so a balance the tenant uploaded and the
 *    Agent also recorded kept showing as 还欠.
 */
export function computeBillBreakdown(
  contract: ContractFieldsForBreakdown,
  payments: PaymentFieldsForBreakdown[],
  isCarpark: boolean
): BillBreakdown {
  const items = isCarpark ? CARPARK_ONLY_ITEMS : BREAKDOWN_ITEMS;
  // A cancelled booking: the money already received is kept and nothing more is owed.
  const forfeited = isBookingForfeited(contract);
  const { netted, creditC, overpaidC } = nettedLedgers(contract, payments, items);
  // A bill-only charge with nothing billed, paid or under review isn't a row at all (no 电费 /
  // 罚款 line full of RM0 on every contract).
  const shown = netted.filter((l) => !isBilledOnly(l.item) || l.dueC > 0 || l.paidC > 0 || l.reviewingC > 0);
  const breakdown: BreakdownRow[] = shown.map((l) => ({
    item: l.item,
    due: rm(forfeited ? l.paidC : l.dueC),
    paid: rm(l.paidC),
    outstanding: forfeited ? 0 : rm(l.owedC),
    reviewing: rm(l.reviewingC),
    offset: forfeited ? 0 : rm(l.offsetC),
  }));

  const totalDue = rm(breakdown.reduce((s, b) => s + cents(b.due), 0));
  // 已收 counts the 预收余额 too: it's money received, and it covers what's owed above.
  const totalPaid = rm(breakdown.reduce((s, b) => s + cents(b.paid), 0) + creditC);
  const totalOutstanding = rm(breakdown.reduce((s, b) => s + cents(b.outstanding), 0));

  return { items, breakdown, totalDue, totalPaid, totalOutstanding, overpaid: rm(overpaidC) };
}

const UNPAID_BILL = new Set(["PENDING", "PENDING_REVIEW", "REJECTED"]);
const dueTime = (p: { dueDate: Date | string | null }) => (p.dueDate ? new Date(p.dueDate).getTime() : 0);
const oldestFirst = <P extends PaymentFieldsForBreakdown>(a: P, b: P) => dueTime(a) - dueTime(b) || byRecorded(a, b);

/**
 * How much of each unpaid bill is really still owed. Money is put on the oldest bills first, so
 * an item's 还欠 sits on its newest unpaid bills; an older bill whose money was recorded another
 * way (收款 without picking that bill, the booking receipt …) is already covered (0).
 * Keyed by paymentCode, in sen.
 */
export function billsStillOwed(
  contract: ContractFieldsForBreakdown,
  payments: PaymentFieldsForBreakdown[],
  isCarpark: boolean
): Map<string, number> {
  return owedOnBills(contract, payments, isCarpark, true);
}

/** `netted`: the 预收余额 covers the bills too — what the tenant really still owes. Not netted:
 * only this item's own payments (tidying bills up). */
function owedOnBills(
  contract: ContractFieldsForBreakdown,
  payments: PaymentFieldsForBreakdown[],
  isCarpark: boolean,
  netted: boolean
): Map<string, number> {
  const out = new Map<string, number>();
  const items = isCarpark ? CARPARK_ONLY_ITEMS : BREAKDOWN_ITEMS;
  const owedOf = new Map(nettedLedgers(contract, payments, items).netted.map((l) => [l.item, netted ? l.owedC : l.outstandingC]));
  for (const item of items) {
    const rows = payments.filter((p) => p.type === item);
    // A cancelled booking owes nothing, so no bill on it is still owed (no late fee, no letter).
    let leftC = isBookingForfeited(contract) ? 0 : (owedOf.get(item) ?? 0);
    const unpaid = rows.filter((p) => isBill(p) && UNPAID_BILL.has(p.status)).sort(oldestFirst);
    for (let i = unpaid.length - 1; i >= 0; i--) {
      const owed = Math.min(cents(unpaid[i].amountDue), leftC);
      out.set(unpaid[i].paymentCode, owed);
      leftC -= owed;
    }
  }
  // A bill for an item this contract doesn't owe (a room-rent bill on 只租车位) asks for nothing:
  // no fine, reminder or warning letter for it.
  for (const p of payments) {
    if (isBreakdownItem(p.type) && !(items as readonly string[]).includes(p.type) && isBill(p) && UNPAID_BILL.has(p.status)) out.set(p.paymentCode, 0);
  }
  return out;
}

/** One step of tidying a covered bill: a payment row becomes (part of) the bill it paid. */
export type HealStep<P> =
  | { kind: "attach"; row: P; bill: P }
  | { kind: "split"; row: P; bill: P; amount: number }
  | { kind: "shrinkBill"; bill: P; amountDue: number }
  | { kind: "deleteBill"; bill: P };

/**
 * Plan for bills still shown as unpaid although their money was already recorded another way:
 * those payment rows become parts of the bill (they take its due date and month), and the bill
 * shrinks by the same amount — removed once nothing is left on it. So the bill stops asking the
 * tenant for money they already paid (and stops collecting late fees), while 总款 / 已收 / 还欠
 * stay exactly the same — checked before anything is planned; an item that wouldn't come out the
 * same is left alone. Bills waiting for review are left for Admin.
 */
export function planBillTidy<P extends PaymentFieldsForBreakdown>(
  contract: ContractFieldsForBreakdown,
  payments: P[],
  isCarpark: boolean
): HealStep<P>[] {
  const steps: HealStep<P>[] = [];
  if (isBookingForfeited(contract)) return steps; // nothing is owed on it — nothing to tidy
  // Only an item's own payment rows can become (part of) its bill, so not netted here.
  const owed = owedOnBills(contract, payments, isCarpark, false);
  const items = isCarpark ? CARPARK_ONLY_ITEMS : BREAKDOWN_ITEMS;
  for (const item of items) {
    const rows = payments.filter((p) => p.type === item);
    const refC = cents(contractAmount(contract, item));
    const covered = rows
      .filter((p) => isBill(p) && (p.status === "PENDING" || p.status === "REJECTED"))
      .sort(oldestFirst)
      .map((bill) => ({ bill, coverC: cents(bill.amountDue) - (owed.get(bill.paymentCode) ?? 0) }))
      .filter((x) => x.coverC > 0);
    if (!covered.length) continue;

    // Payment rows not tied to a bill, oldest first, with the part of each that paid bills (for a
    // monthly item, the part that went to the advance month stays as it is).
    const ledger = itemLedger(item, refC, rows);
    const free = rows
      .filter((p) => !isBill(p) && p.status === "Paid")
      .sort(byRecorded)
      .map((row) => ({ row, freeC: cents(row.amountPaid) - (ledger.toAdvance.get(row) ?? 0) }))
      .filter((x) => x.freeC > 0);

    const itemSteps: HealStep<P>[] = [];
    // Simulated rows, to prove the tidy-up changes nothing before planning it.
    const simByRow = new Map<P, PaymentFieldsForBreakdown>(rows.map((p) => [p, { ...p }]));
    const added: PaymentFieldsForBreakdown[] = [];
    const removed = new Set<PaymentFieldsForBreakdown>();
    const simOf = (p: P) => simByRow.get(p)!;
    let nextCode = 1_000_000_000;

    for (const { bill, coverC } of covered) {
      let needC = coverC;
      for (const f of free) {
        if (needC <= 0) break;
        if (f.freeC <= 0) continue;
        const takeC = Math.min(f.freeC, needC);
        const rowC = cents(f.row.amountPaid);
        if (takeC === rowC && f.freeC === rowC) {
          itemSteps.push({ kind: "attach", row: f.row, bill });
          simOf(f.row).dueDate = bill.dueDate;
        } else {
          itemSteps.push({ kind: "split", row: f.row, bill, amount: rm(takeC) });
          const s = simOf(f.row);
          s.amountPaid = rm(cents(s.amountPaid) - takeC);
          s.amountDue = rm(Math.max(cents(s.amountDue) - takeC, cents(s.amountPaid)));
          added.push({ ...bill, status: "Paid", amountDue: rm(takeC), amountPaid: rm(takeC), paymentCode: `PY-${nextCode++}` });
        }
        f.freeC -= takeC;
        needC -= takeC;
      }
      const placedC = coverC - needC;
      if (placedC <= 0) continue;
      const leftC = cents(bill.amountDue) - placedC;
      if (leftC > 0) {
        itemSteps.push({ kind: "shrinkBill", bill, amountDue: rm(leftC) });
        simOf(bill).amountDue = rm(leftC);
      } else {
        itemSteps.push({ kind: "deleteBill", bill });
        removed.add(simOf(bill));
      }
    }

    const sim = [...simByRow.values()].filter((s) => !removed.has(s)).concat(added);
    const before = itemLedger(item, refC, rows);
    const after = itemLedger(item, refC, sim);
    if (before.dueC === after.dueC && before.paidC === after.paidC && itemSteps.length) steps.push(...itemSteps);
  }
  return steps;
}
