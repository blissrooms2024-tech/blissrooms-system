/**
 * Database side of 按人发放 + 佣金 Receipt (docs/RULES.md 第 6 条, lib/commissionPayout.ts).
 * The only place a commission is paid out: every commission paid is locked (amount written onto
 * the contract), marked Paid on the payment date, put on the Receipt and booked as a COMMISSION
 * expense whose note names the Receipt. All of it in one transaction, inside the request's
 * withActivity — so 恢复 in 活动记录 puts every commission back to 待发, removes the expenses and
 * the Receipt, while the Receipt number is never handed out again (the counter isn't journalled).
 */
import { prisma } from "@/lib/prisma";
import { payCodeTakenMessage, shownPayCodeError, takePayCodeSeq } from "@/lib/payCodeServer";
import { seqOfPayCode } from "@/lib/payCode";
import { loadCommissions } from "@/lib/commissions";
import { newId } from "@/lib/id";
import { dayToDate } from "@/lib/todos";
import { myDay } from "@/lib/tenure";
import { roomRefsFor } from "@/lib/roomRefServer";
import { accountLast4, payoutCode, payoutPrefix, payoutTotal } from "@/lib/commissionPayout";

export interface PayoutInput {
  agentId: string;
  contractCodes: string[];
  /** YYYY-MM-DD, Malaysian date. */
  paidAt: string;
  method: string;
  paidFrom: string;
  slip: string;
  /** The Receipt number the pay page showed (it goes in the bank transfer reference). */
  voucher?: string | null;
}

export type PayoutResult =
  | { ok: true; payoutCode: string; agentName: string; agentEmail: string | null; total: number; count: number; noUnit: string[] }
  | { ok: false; message: string; status: number };

/** The Receipt number for this payment: exactly the one the pay page showed (it goes in the bank
 *  transfer reference — src/lib/payCode.ts), or the next free one. Same atomic counter as newId. */
async function takePayoutCode(tx: Pick<typeof prisma, "counter">, paidDay: string, shown?: string | null): Promise<string> {
  const prefix = payoutPrefix(paidDay);
  const seq = await takePayCodeSeq(tx, prefix, shown ? seqOfPayCode(shown, prefix) : null);
  if (!seq) throw new Error("PAY_CODE_TAKEN");
  return payoutCode(paidDay, seq);
}

export async function payCommissions(input: PayoutInput, by: { sub: string; name: string }): Promise<PayoutResult> {
  const codes = [...new Set(input.contractCodes)];
  if (!codes.length) return { ok: false, message: "请至少选一笔佣金", status: 400 };

  const agent = await prisma.user.findUnique({
    where: { id: input.agentId },
    select: { id: true, name: true, email: true, bankName: true, bankAccountNumber: true },
  });
  if (!agent) return { ok: false, message: "找不到这个 Agent", status: 404 };

  const rows = await loadCommissions({ contractCode: { in: codes } });
  for (const code of codes) {
    const r = rows.find((x) => x.contractCode === code);
    if (!r) return { ok: false, message: `${code} 没有佣金`, status: 409 };
    if (r.agentId !== agent.id) return { ok: false, message: `${code} 不是 ${agent.name} 的佣金，一次只能发给同一个 Agent`, status: 400 };
    if (r.commission.state === "PAID") return { ok: false, message: `${code} 的佣金已经发过了`, status: 409 };
    if (r.commission.state !== "READY") return { ok: false, message: `${code} 还不能发（等入住 / 押金）`, status: 409 };
    if (!(r.commission.amount > 0)) return { ok: false, message: `${code} 的佣金是 RM0，不用发`, status: 409 };
  }

  const places = await prisma.contract.findMany({
    where: { contractCode: { in: codes } },
    select: { id: true, contractCode: true, tenantName: true, room: { select: { propertyId: true } } },
  });
  const paidDate = dayToDate(input.paidAt);
  const month = input.paidAt.slice(0, 7);
  const total = payoutTotal(rows.map((r) => r.commission.amount));
  const noUnit: string[] = [];
  const shownErr = shownPayCodeError(input.voucher, payoutPrefix(input.paidAt));
  if (shownErr) return { ok: false, message: shownErr, status: 400 };

  try {
    const code = await prisma.$transaction(async (tx) => {
      const code = await takePayoutCode(tx, input.paidAt, input.voucher);
      await tx.commissionPayout.create({
        data: {
          payoutCode: code,
          agentId: agent.id,
          agentName: agent.name,
          paidAt: paidDate,
          total,
          method: input.method || null,
          paidFrom: input.paidFrom || null,
          slip: input.slip || null,
          bankName: agent.bankName || null,
          accountLast4: accountLast4(agent.bankAccountNumber),
          createdById: by.sub,
          createdByName: by.name,
        },
      });
      for (const r of rows) {
        const amount = r.commission.amount;
        // Only a commission still unpaid flips, so two people paying at once can't pay twice.
        const flipped = await tx.contract.updateMany({
          where: { id: r.id, OR: [{ commStatus: null }, { commStatus: { not: "Paid" } }] },
          data: { commAmount: amount, commStatus: "Paid", commPaidAt: paidDate, commPayoutCode: code },
        });
        if (flipped.count !== 1) throw new Error("ALREADY_PAID");
        const place = places.find((p) => p.id === r.id);
        const propertyId = place?.room.propertyId;
        if (!propertyId) {
          noUnit.push(r.contractCode);
          continue;
        }
        await tx.expense.create({
          data: {
            expenseCode: await newId("EX", tx),
            propertyId,
            category: "COMMISSION",
            customLabel: agent.name,
            amount,
            periodMonth: month,
            expenseDate: paidDate,
            notes: `Agent 佣金 ${code} — ${agent.name} (合同 ${r.contractCode}, 租客 ${r.tenantName})`,
            recordedBy: by.name,
          },
        });
      }
      return code;
    });
    return { ok: true, payoutCode: code, agentName: agent.name, agentEmail: agent.email, total, count: rows.length, noUnit };
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY_PAID") return { ok: false, message: "有佣金刚刚已经发过了，请重新整理页面", status: 409 };
    if (e instanceof Error && e.message === "PAY_CODE_TAKEN") return { ok: false, message: payCodeTakenMessage(input.voucher!), status: 409 };
    throw e;
  }
}

export interface ReceiptLine {
  contractCode: string;
  roomRef: string;
  tenantName: string;
  startDate: string | null;
  endDate: string | null;
  months: number | null;
  monthlyRent: number;
  commission: number;
}

export interface ReceiptData {
  payoutCode: string;
  paidAt: string;
  agentId: string;
  agentName: string;
  agentCode: string | null;
  bankName: string | null;
  accountLast4: string | null;
  method: string | null;
  paidFrom: string | null;
  slip: string | null;
  total: number;
  createdByName: string;
  lines: ReceiptLine[];
}

/** One Receipt with every commission on it, Room codes as printed (roomRefServer). */
export async function loadReceipt(code: string): Promise<ReceiptData | null> {
  const p = await prisma.commissionPayout.findUnique({ where: { payoutCode: code } });
  if (!p) return null;
  const [contracts, agent] = await Promise.all([
    prisma.contract.findMany({
      where: { commPayoutCode: code },
      select: {
        contractCode: true,
        tenantName: true,
        commencementDate: true,
        expiredDate: true,
        tenureMonths: true,
        roomRental: true,
        carparkRental: true,
        commAmount: true,
        room: { select: { roomCode: true } },
      },
      orderBy: { contractCode: "asc" },
    }),
    prisma.user.findUnique({ where: { id: p.agentId }, select: { userCode: true } }),
  ]);
  const refs = await roomRefsFor(contracts.map((c) => c.room.roomCode));
  return {
    payoutCode: p.payoutCode,
    paidAt: myDay(p.paidAt)!,
    agentId: p.agentId,
    agentName: p.agentName,
    agentCode: agent?.userCode ?? null,
    bankName: p.bankName,
    accountLast4: p.accountLast4,
    method: p.method,
    paidFrom: p.paidFrom,
    slip: p.slip,
    total: Number(p.total),
    createdByName: p.createdByName,
    lines: contracts.map((c) => ({
      contractCode: c.contractCode,
      roomRef: refs.get(c.room.roomCode) ?? c.room.roomCode,
      tenantName: c.tenantName,
      startDate: myDay(c.commencementDate),
      endDate: myDay(c.expiredDate),
      months: c.tenureMonths ?? null,
      monthlyRent: Number(c.roomRental ?? 0) + Number(c.carparkRental ?? 0),
      commission: Number(c.commAmount ?? 0),
    })),
  };
}
