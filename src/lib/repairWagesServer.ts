/**
 * Database side of 维修工钱 (docs/RULES.md 第 31 条, lib/repairWages.ts): the 报销 › 维修工钱 board,
 * 按人出工钱 + 付款单, and the 师傅上传链接 token.
 *
 * Paying is the only place a repair wage is marked paid: every repair on the voucher gets
 * costPaidAt = the payment date and its voucher number, in one transaction, inside the request's
 * withActivity — so 恢复 in 活动记录 puts them back to 待出钱 and removes the voucher, while the
 * voucher number is never handed out again (the counter isn't journalled). The expense itself was
 * booked when the job was 审核通过 (第 21 条); paying only writes 「已出钱」 on it.
 */
import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { payCodeTakenMessage, shownPayCodeError, takePayCodeSeq } from "@/lib/payCodeServer";
import { seqOfPayCode } from "@/lib/payCode";
import { dayToDate } from "@/lib/todos";
import { myDay } from "@/lib/tenure";
import { roomRefsFor, unitRefsFor } from "@/lib/roomRefServer";
import { syncMaintenanceExpense, maintenanceExpensePlan } from "@/lib/maintenanceExpense";
import {
  completionGaps,
  overQuote,
  payBlock,
  payeeKey,
  payeeMissing,
  payeeOf,
  receiptsOf,
  urlList,
  voucherCode,
  voucherPrefix,
  wageFromFiles,
  wagesTotal,
  type Gap,
  type PayeeKind,
  type WageBasis,
  type WageJob,
} from "@/lib/repairWages";

/** A fresh 师傅上传链接 code: 32 random URL-safe characters (can't be guessed). */
export function newUploadToken(): string {
  return randomBytes(24).toString("base64url");
}

const num = (v: unknown) => (v == null ? null : Number(v));

/** A MaintenanceRequest row → what the wage rules read. */
export function wageJobOf(r: {
  workerType: string | null;
  photos: unknown;
  workerBeforePhotos: unknown;
  workerAfterPhotos: unknown;
  quoteUrls: unknown;
  receiptUrls: unknown;
  invoiceUrl: string | null;
  quoteAmount: unknown;
  actualAmount: unknown;
}): WageJob {
  return {
    workerType: (r.workerType as WageJob["workerType"]) ?? null,
    photos: urlList(r.photos),
    workerBeforePhotos: urlList(r.workerBeforePhotos),
    workerAfterPhotos: urlList(r.workerAfterPhotos),
    quoteUrls: urlList(r.quoteUrls),
    receiptUrls: urlList(r.receiptUrls),
    invoiceUrl: r.invoiceUrl,
    quoteAmount: num(r.quoteAmount),
    actualAmount: num(r.actualAmount),
  };
}

export interface Payee {
  kind: PayeeKind;
  id: string;
  name: string;
  /** CTR-xxxx / CTW-xxxx / user code */
  code: string | null;
  /** The Contractor (for a Contractor itself, its own name). Null for staff. */
  contractorName: string | null;
  phone: string | null;
  icOrPassport: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
}

/** Everyone the given repairs are to be paid to, by payeeKey. */
async function loadPayees(keys: { kind: PayeeKind; id: string }[]): Promise<Map<string, Payee>> {
  const ids = (k: PayeeKind) => [...new Set(keys.filter((p) => p.kind === k).map((p) => p.id))];
  const [staff, contractors, members] = await Promise.all([
    ids("STAFF").length
      ? prisma.user.findMany({
          where: { id: { in: ids("STAFF") } },
          select: { id: true, name: true, userCode: true, phone: true, ic: true, bankName: true, bankAccountName: true, bankAccountNumber: true },
        })
      : [],
    ids("CONTRACTOR").length ? prisma.repairContractor.findMany({ where: { id: { in: ids("CONTRACTOR") } } }) : [],
    ids("MEMBER").length ? prisma.repairContractorMember.findMany({ where: { id: { in: ids("MEMBER") } }, include: { contractor: { select: { name: true } } } }) : [],
  ]);
  const out = new Map<string, Payee>();
  for (const u of staff) {
    out.set(payeeKey({ kind: "STAFF", id: u.id }), {
      kind: "STAFF", id: u.id, name: u.name, code: u.userCode, contractorName: null,
      phone: u.phone, icOrPassport: u.ic, bankName: u.bankName, bankAccountName: u.bankAccountName, bankAccountNumber: u.bankAccountNumber,
    });
  }
  for (const c of contractors) {
    out.set(payeeKey({ kind: "CONTRACTOR", id: c.id }), {
      kind: "CONTRACTOR", id: c.id, name: c.name, code: c.contractorCode, contractorName: c.name,
      phone: c.phone, icOrPassport: c.icOrPassport, bankName: c.bankName, bankAccountName: c.bankAccountName, bankAccountNumber: c.bankAccountNumber,
    });
  }
  for (const m of members) {
    out.set(payeeKey({ kind: "MEMBER", id: m.id }), {
      kind: "MEMBER", id: m.id, name: m.name, code: m.memberCode, contractorName: m.contractor.name,
      phone: m.phone, icOrPassport: m.icOrPassport, bankName: m.bankName, bankAccountName: m.bankAccountName, bankAccountNumber: m.bankAccountNumber,
    });
  }
  return out;
}

const boardSelect = {
  requestCode: true,
  title: true,
  status: true,
  area: true,
  roomCode: true,
  cost: true,
  costPaidAt: true,
  resolvedAt: true,
  updatedAt: true,
  propertyId: true,
  assignedTo: true,
  workerType: true,
  assignedWorkerId: true,
  contractorId: true,
  contractorMemberId: true,
  photos: true,
  workerBeforePhotos: true,
  workerAfterPhotos: true,
  quoteUrls: true,
  receiptUrls: true,
  invoiceUrl: true,
  quoteAmount: true,
  actualAmount: true,
  uploadToken: true,
  wagePayoutCode: true,
  property: { select: { propertyCode: true } },
  room: { select: { roomCode: true } },
} as const;

export interface BoardJob {
  requestCode: string;
  title: string;
  status: string;
  roomCode: string | null;
  propertyCode: string | null;
  worker: string;
  workerType: string | null;
  cost: number | null;
  completedAt: Date | null;
  paidAt: Date | null;
  payoutCode: string | null;
  /** P&L month the wage is booked in (null = not booked). */
  month: string | null;
  payeeKey: string | null;
  basis: WageBasis | null;
  over: number;
  gaps: Gap[];
  hasUploadLink: boolean;
  files: {
    tenantPhotos: string[];
    before: string[];
    after: string[];
    quotes: string[];
    receipts: string[];
  };
  quoteAmount: number | null;
  actualAmount: number | null;
}

export interface PayeeRow extends Payee {
  key: string;
  missing: ReturnType<typeof payeeMissing>;
  jobs: string[];
  total: number;
}

/** 报销 › 维修工钱: jobs to 核对 (外包 not finished yet), wages (booked or paid), who's waiting to be
 *  paid (one row a person) and the vouchers. */
export async function loadWageBoard() {
  const rows = await prisma.maintenanceRequest.findMany({
    where: {
      OR: [
        { cost: { gt: 0 }, OR: [{ status: "COMPLETED" }, { costPaidAt: { not: null } }] },
        { workerType: "OUTSOURCED", status: { in: ["ACKNOWLEDGED", "IN_PROGRESS", "PENDING_REVIEW"] } },
      ],
    },
    orderBy: [{ resolvedAt: "desc" }, { createdAt: "desc" }],
    select: boardSelect,
  });

  const jobs: BoardJob[] = rows.map((r) => {
    const job = wageJobOf(r);
    const cost = num(r.cost);
    const plan = maintenanceExpensePlan({ ...r, cost });
    const payee = payeeOf(r as Parameters<typeof payeeOf>[0]);
    return {
      requestCode: r.requestCode,
      title: r.title,
      status: r.status,
      roomCode: r.room?.roomCode ?? null,
      propertyCode: r.property?.propertyCode ?? null,
      worker: r.assignedTo ?? "",
      workerType: r.workerType,
      cost,
      completedAt: r.resolvedAt,
      paidAt: r.costPaidAt,
      payoutCode: r.wagePayoutCode,
      month: plan.book ? plan.month : null,
      payeeKey: payee ? payeeKey(payee) : null,
      basis: r.workerType === "OUTSOURCED" ? (wageFromFiles(job)?.basis ?? null) : null,
      over: overQuote(job),
      gaps: completionGaps(job),
      hasUploadLink: !!r.uploadToken,
      files: {
        tenantPhotos: job.photos,
        before: job.workerBeforePhotos,
        after: job.workerAfterPhotos,
        quotes: job.quoteUrls,
        receipts: receiptsOf(job),
      },
      quoteAmount: job.quoteAmount,
      actualAmount: job.actualAmount,
    };
  });

  const toCheck = jobs.filter((j) => j.status !== "COMPLETED" && j.status !== "CANCELLED" && j.workerType === "OUTSOURCED" && !j.paidAt);
  const wages = jobs.filter((j) => !toCheck.includes(j));
  wages.sort((a, b) => Number(!!a.paidAt) - Number(!!b.paidAt));

  // 待出钱: 审核通过, has a wage, not paid — one row a person.
  const unpaid = rows.filter((r) => !payBlock({ ...r, cost: num(r.cost) }));
  const keys = unpaid.map((r) => payeeOf(r as Parameters<typeof payeeOf>[0])).filter((p): p is NonNullable<typeof p> => !!p);
  const people = await loadPayees(keys);
  const groups = new Map<string, PayeeRow>();
  const unassigned: string[] = [];
  for (const r of unpaid) {
    const p = payeeOf(r as Parameters<typeof payeeOf>[0]);
    const person = p && people.get(payeeKey(p));
    if (!p || !person) {
      unassigned.push(r.requestCode);
      continue;
    }
    const key = payeeKey(p);
    const g = groups.get(key) ?? { ...person, key, missing: payeeMissing(person), jobs: [], total: 0 };
    g.jobs.push(r.requestCode);
    g.total = wagesTotal([g.total, Number(r.cost)]);
    groups.set(key, g);
  }

  const vouchers = await prisma.repairPayout.findMany({ orderBy: [{ paidAt: "desc" }, { payoutCode: "desc" }], take: 200 });
  const counts = await prisma.maintenanceRequest.groupBy({
    by: ["wagePayoutCode"],
    where: { wagePayoutCode: { in: vouchers.map((v) => v.payoutCode) } },
    _count: { _all: true },
  });

  return {
    toCheck,
    wages,
    toPay: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
    unassigned,
    vouchers: vouchers.map((v) => ({
      payoutCode: v.payoutCode,
      payeeName: v.payeeName,
      contractorName: v.contractorName,
      payeeKind: v.payeeKind,
      paidAt: myDay(v.paidAt),
      total: Number(v.total),
      count: counts.find((c) => c.wagePayoutCode === v.payoutCode)?._count._all ?? 0,
    })),
  };
}

export interface PayWagesInput {
  payeeKey: string;
  requestCodes: string[];
  /** YYYY-MM-DD, Malaysian date. */
  paidAt: string;
  method: string;
  paidFrom: string;
  /** The 付款单 number the pay page showed (it goes in the bank transfer reference). */
  voucher?: string | null;
}

export type PayWagesResult =
  | { ok: true; payoutCode: string; payeeName: string; total: number; count: number }
  | { ok: false; message: string; status: number };

/** 按人出工钱: one person, the repairs ticked, one transfer → one 付款单. */
export async function payRepairWages(input: PayWagesInput, by: { sub: string; name: string }): Promise<PayWagesResult> {
  const codes = [...new Set(input.requestCodes)];
  if (!codes.length) return { ok: false, message: "请至少选一张报修", status: 400 };

  const rows = await prisma.maintenanceRequest.findMany({ where: { requestCode: { in: codes } }, select: boardSelect });
  for (const code of codes) {
    const r = rows.find((x) => x.requestCode === code);
    if (!r) return { ok: false, message: `找不到 ${code}`, status: 404 };
    const block = payBlock({ ...r, cost: num(r.cost) });
    if (block) return { ok: false, message: `${code}：${block}`, status: 409 };
    const p = payeeOf(r as Parameters<typeof payeeOf>[0]);
    if (!p) return { ok: false, message: `${code} 指派的人不在维修工名单（手填名字的），先在维修工名单加，再重新指派`, status: 400 };
    if (payeeKey(p) !== input.payeeKey) return { ok: false, message: `${code} 不是付给这个人的，一次只能付给同一个人`, status: 400 };
  }
  const [kind, id] = input.payeeKey.split(":") as [PayeeKind, string];
  const person = (await loadPayees([{ kind, id }])).get(input.payeeKey);
  if (!person) return { ok: false, message: "找不到收钱的人", status: 404 };
  const missing = payeeMissing(person);
  if (missing.length) return { ok: false, message: `${person.name} 的资料不齐，先去维修工名单补`, status: 409 };

  const total = wagesTotal(rows.map((r) => Number(r.cost)));
  const paidDate = dayToDate(input.paidAt);
  // The number the pay page showed goes in the bank transfer reference — take exactly that one.
  const shownErr = shownPayCodeError(input.voucher, voucherPrefix(input.paidAt));
  if (shownErr) return { ok: false, message: shownErr, status: 400 };
  try {
    const code = await prisma.$transaction(async (tx) => {
      const seq = await takePayCodeSeq(tx, voucherPrefix(input.paidAt), input.voucher ? seqOfPayCode(input.voucher, voucherPrefix(input.paidAt)) : null);
      if (!seq) throw new Error("PAY_CODE_TAKEN");
      const code = voucherCode(input.paidAt, seq);
      await tx.repairPayout.create({
        data: {
          payoutCode: code,
          payeeKind: person.kind,
          payeeId: person.id,
          payeeName: person.name,
          payeeCode: person.code,
          contractorName: person.contractorName,
          phone: person.phone,
          icOrPassport: person.icOrPassport,
          bankName: person.bankName,
          bankAccountName: person.bankAccountName,
          bankAccountNumber: person.bankAccountNumber,
          paidAt: paidDate,
          total,
          method: input.method || null,
          paidFrom: input.paidFrom || null,
          createdById: by.sub,
          createdByName: by.name,
        },
      });
      for (const r of rows) {
        // Only a wage still unpaid flips, so two people paying at once can't pay twice.
        const flipped = await tx.maintenanceRequest.updateMany({
          where: { requestCode: r.requestCode, costPaidAt: null, wagePayoutCode: null },
          data: { costPaidAt: paidDate, wagePayoutCode: code },
        });
        if (flipped.count !== 1) throw new Error("ALREADY_PAID");
      }
      return code;
    });
    // The expense was booked when the job was 审核通过 — now it says 已出钱 (and which voucher).
    for (const r of rows) await syncMaintenanceExpense(r.requestCode, by.name);
    return { ok: true, payoutCode: code, payeeName: person.name, total, count: rows.length };
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY_PAID") return { ok: false, message: "有报修刚刚已经出过钱了，请重新整理页面", status: 409 };
    if (e instanceof Error && e.message === "PAY_CODE_TAKEN") return { ok: false, message: payCodeTakenMessage(input.voucher!), status: 409 };
    throw e;
  }
}

export interface VoucherLine {
  requestCode: string;
  roomRef: string;
  title: string;
  basis: WageBasis | null;
  amount: number;
}

export interface VoucherData {
  payoutCode: string;
  paidAt: string;
  payeeKind: string;
  payeeName: string;
  payeeCode: string | null;
  contractorName: string | null;
  icOrPassport: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  method: string | null;
  paidFrom: string | null;
  total: number;
  createdByName: string;
  lines: VoucherLine[];
}

/** One 付款单 with every repair on it. */
export async function loadVoucher(code: string): Promise<VoucherData | null> {
  const p = await prisma.repairPayout.findUnique({ where: { payoutCode: code } });
  if (!p) return null;
  const jobs = await prisma.maintenanceRequest.findMany({
    where: { wagePayoutCode: code },
    orderBy: { requestCode: "asc" },
    select: { ...boardSelect },
  });
  const [rooms, units] = await Promise.all([
    roomRefsFor(jobs.map((j) => j.room?.roomCode)),
    unitRefsFor(jobs.map((j) => j.property?.propertyCode)),
  ]);
  return {
    payoutCode: p.payoutCode,
    paidAt: myDay(p.paidAt)!,
    payeeKind: p.payeeKind,
    payeeName: p.payeeName,
    payeeCode: p.payeeCode,
    contractorName: p.contractorName,
    icOrPassport: p.icOrPassport,
    bankName: p.bankName,
    bankAccountName: p.bankAccountName,
    bankAccountNumber: p.bankAccountNumber,
    method: p.method,
    paidFrom: p.paidFrom,
    total: Number(p.total),
    createdByName: p.createdByName,
    lines: jobs.map((j) => {
      const job = wageJobOf(j);
      const ref = j.room?.roomCode
        ? (rooms.get(j.room.roomCode) ?? j.room.roomCode)
        : j.property?.propertyCode
          ? `${units.get(j.property.propertyCode) ?? j.property.propertyCode}${j.area === "COMMON" ? " (common area)" : " (whole unit)"}`
          : j.roomCode;
      return {
        requestCode: j.requestCode,
        roomRef: ref,
        title: j.title,
        basis: j.workerType === "OUTSOURCED" ? (wageFromFiles(job)?.basis ?? (receiptsOf(job).length ? "RECEIPT" : null)) : null,
        amount: Number(j.cost ?? 0),
      };
    }),
  };
}
