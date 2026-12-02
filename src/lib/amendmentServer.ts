import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { ADVANCE_METHOD } from "@/lib/rentSchedule";
import { feeKey, feesForPeriod, parseChanges, rentForPeriod } from "@/lib/amendments";
import { addDays, todayMY } from "@/lib/tenure";

/** Signed amendments of these contracts, by contract id — what the monthly bills follow. */
export async function signedAmendmentsByContract(contractIds: string[]) {
  const rows = contractIds.length
    ? await prisma.contractAmendment.findMany({
        where: { contractId: { in: contractIds }, status: "SIGNED" },
        select: { contractId: true, status: true, signedAt: true, changes: true, amendmentCode: true },
      })
    : [];
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.contractId, [...(by.get(r.contractId) ?? []), r]);
  return by;
}

/** The 5th of a billing month (like the monthly run), or a week from today when that's already
 * gone — a bill opened late for an earlier month isn't overdue the moment it appears. */
export function dueDateFor(period: string): Date {
  const fifth = `${period}-05`;
  const today = todayMY();
  return new Date(`${fifth < today ? addDays(today, 7) : fifth}T00:00:00Z`);
}

/** `prisma`, or the client of an open transaction. */
type Db = Pick<typeof prisma, "contract" | "payment" | "counter">;
const rmText = (v: number) => `RM${v.toFixed(2)}`;
const sum = (rows: { amountDue: unknown }[]) => Math.round(rows.reduce((s, r) => s + (Number(r.amountDue) || 0), 0) * 100) / 100;

export interface OpenedBill {
  paymentCode: string;
  type: "RENTAL" | "CARPARK" | "OTHER";
  label: string;
  amount: number;
  periodMonth: string;
  dueDate: Date;
}

/**
 * The moment a tenant signs an amendment (docs/RULES.md 第 14 条): move the expiry date, and bring
 * the months already billed into line — rent / carpark / fixed-fee bills nobody has paid yet take
 * the new amount (or go, when it's now 0); a missing one (carpark or fee added) is opened. A
 * bill already paid, partly paid or in review is left as it is and listed for Admin to sort out.
 * The prepaid first month stays as signed. Months not billed yet follow from the monthly run.
 * `signed` = every signed amendment of the contract, this one included.
 */
export async function applyAmendment(
  db: Db,
  contract: { id: string; roomRental: unknown; carparkRental: unknown; tenantId: string | null; tenantName: string; room: { roomCode: string } },
  amendment: { amendmentCode: string; changes: unknown },
  signed: { status: string; signedAt: Date | string | null; changes: unknown }[],
  recordedBy: string
): Promise<{ done: string[]; check: string[]; opened: OpenedBill[] }> {
  const ch = parseChanges(amendment.changes);
  const done: string[] = [];
  const check: string[] = [];
  const opened: OpenedBill[] = [];

  if (ch.expiry) {
    await db.contract.update({ where: { id: contract.id }, data: { expiredDate: new Date(`${ch.expiry}T00:00:00Z`) } });
    done.push(`到期日改成 ${ch.expiry.split("-").reverse().join("/")}`);
  }
  if (!ch.rent && !ch.fees?.length) return { done, check, opened };

  const rows = await db.payment.findMany({
    where: { contractId: contract.id, type: { in: ["RENTAL", "CARPARK", "OTHER"] }, periodMonth: { not: null } },
    select: { id: true, paymentCode: true, type: true, periodMonth: true, status: true, amountDue: true, amountPaid: true, method: true, customLabel: true },
  });
  // Months the monthly run (or Admin) has already billed: they have a rent row.
  const billed = [...new Set(rows.filter((r) => r.type === "RENTAL").map((r) => r.periodMonth!))].sort();

  /** Bring one month's bills for one thing to `want`. */
  async function settle(kind: { type: "RENTAL" | "CARPARK" | "OTHER"; label: string; customLabel?: string }, period: string, mine: typeof rows, want: number) {
    const bills = mine.filter((r) => r.status !== "CANCELLED");
    const have = sum(bills);
    if (have === want) return;
    if (!bills.length) {
      if (want <= 0) return;
      const paymentCode = await newId("PY", db);
      const dueDate = dueDateFor(period);
      await db.payment.create({
        data: {
          paymentCode,
          contractId: contract.id,
          roomCode: contract.room.roomCode,
          tenantId: contract.tenantId,
          tenantName: contract.tenantName,
          periodMonth: period,
          type: kind.type,
          customLabel: kind.customLabel ?? null,
          amountDue: want,
          amountPaid: 0,
          dueDate,
          status: "PENDING",
          recordedBy,
          notes: `合同修改 ${amendment.amendmentCode}`,
        },
      });
      opened.push({ paymentCode, type: kind.type, label: kind.label, amount: want, periodMonth: period, dueDate });
      done.push(`开了 ${period} ${kind.label} ${rmText(want)}`);
      return;
    }
    const untouched = bills.length === 1 && bills[0].status === "PENDING" && Number(bills[0].amountPaid) === 0;
    if (!untouched) {
      check.push(`${period} ${kind.label}：账单 ${bills.map((b) => b.paymentCode).join("、")} 已经付了或在审核，金额照旧 ${rmText(have)}，按修改应该是 ${rmText(want)} — 请自己调整`);
      return;
    }
    if (want > 0) {
      await db.payment.update({ where: { id: bills[0].id }, data: { amountDue: want, notes: `合同修改 ${amendment.amendmentCode}：${rmText(have)} → ${rmText(want)}` } });
      done.push(`${period} ${kind.label} 改成 ${rmText(want)}（原本 ${rmText(have)}）`);
    } else {
      await db.payment.delete({ where: { id: bills[0].id } });
      done.push(`${period} ${kind.label} 账单取消（${rmText(have)}）`);
    }
  }

  if (ch.rent) {
    for (const period of billed.filter((p) => p >= ch.rent!.from)) {
      const want = rentForPeriod(contract, signed, period);
      for (const [type, label, amount] of [
        ["RENTAL", "房租", want.room],
        ["CARPARK", "车位", want.carpark],
      ] as const) {
        const mine = rows.filter((r) => r.type === type && r.periodMonth === period);
        if (mine.some((r) => r.method === ADVANCE_METHOD)) continue; // the prepaid month stays as signed
        await settle({ type, label }, period, mine, amount);
      }
    }
  }
  for (const f of ch.fees ?? []) {
    for (const period of billed.filter((p) => p >= f.from)) {
      const want = feesForPeriod(signed, period).find((x) => feeKey(x.label) === feeKey(f.label))?.amount ?? 0;
      const mine = rows.filter((r) => r.type === "OTHER" && r.periodMonth === period && feeKey(r.customLabel ?? "") === feeKey(f.label));
      await settle({ type: "OTHER", label: `「${f.label}」`, customLabel: f.label }, period, mine, want);
    }
  }
  return { done, check, opened };
}
