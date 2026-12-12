import { prisma } from "@/lib/prisma";
import { unitRef } from "@/lib/roomRef";
import { myDay, todayMY } from "@/lib/tenure";
import { round2 } from "@/lib/ownerReport";
import { ownerPayTo } from "@/lib/unitInfo";
import {
  depositBackOn,
  groupOwners,
  leaseState,
  unitKind,
  type DepositOut,
  type OwnerUnit,
} from "@/lib/ownerLedger";

/** 屋主清单: Boss / Admin only (屋主资料, RULES 第 13 条). 押金清单: Boss / Admin / 会计 (look only) — 第 30 条. */
export const canSeeOwners = (u: { role: string }) => ["BOSS", "ADMIN"].includes(u.role);
export const canSeeDepositsOut = (u: { role: string }) => ["BOSS", "ADMIN", "ACCOUNTANT"].includes(u.role);

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

async function loadUnits() {
  return prisma.property.findMany({
    where: { NOT: [{ status: "Testing" }] },
    select: {
      propertyCode: true,
      name: true,
      status: true,
      landlord: true,
      ownerRentalAmount: true,
      ownerDeposit: true,
      managementFeeRate: true,
      building: { select: { code: true } },
      info: {
        select: { unitNo: true, ownerPhone: true, ownerPayeeName: true, ownerPayeePhone: true, ownerLeaseStart: true, ownerLeaseEnd: true, renewalNoticeDays: true },
      },
      accessCards: { select: { cardType: true, serialNo: true, holder: true, status: true, deposit: true } },
      utilities: { select: { utilityType: true, provider: true, accountNo: true, deposit: true, contractEnd: true } },
    },
    orderBy: { propertyCode: "asc" },
  });
}

const refOf = (u: Awaited<ReturnType<typeof loadUnits>>[number]) =>
  unitRef({ buildingCode: u.building?.code, unitNo: u.info?.unitNo, unitName: u.name });

/** Every owner of an active unit, from the units' 屋主资料 — nothing stored twice. */
export async function ownerList() {
  const today = todayMY();
  const units = (await loadUnits()).filter((u) => u.status !== "Inactive");
  const rows: (OwnerUnit & { landlord: string | null })[] = units.map((u) => {
    const money = { ownerRentalAmount: n(u.ownerRentalAmount), managementFeeRate: n(u.managementFeeRate) };
    const payTo = ownerPayTo({ landlord: u.landlord, ownerPayeeName: u.info?.ownerPayeeName, ownerPayeePhone: u.info?.ownerPayeePhone });
    return {
      landlord: u.landlord,
      propertyCode: u.propertyCode,
      unitRef: refOf(u),
      name: u.name,
      kind: unitKind(money),
      rent: money.ownerRentalAmount,
      deposit: n(u.ownerDeposit),
      feeRate: money.managementFeeRate,
      leaseStart: myDay(u.info?.ownerLeaseStart),
      leaseEnd: myDay(u.info?.ownerLeaseEnd),
      noticeDays: u.info?.renewalNoticeDays ?? null,
      phone: u.info?.ownerPhone?.trim() || null,
      payeeName: payTo.isPayee ? payTo.name : null,
    };
  });
  const owners = groupOwners(rows, today);
  const noOwner = units.filter((u) => !u.landlord?.trim() && (u.ownerRentalAmount || u.managementFeeRate)).map((u) => ({ propertyCode: u.propertyCode, unitRef: refOf(u), name: u.name }));
  return { today, owners, noOwner };
}

const CARD_LABEL: Record<string, string> = { ACCESS_CARD: "门卡", RFID: "RFID / 车卡", REMOTE: "遥控器", KEY: "钥匙", MAILBOX_KEY: "信箱钥匙", OTHER: "其他" };
const UTIL_LABEL: Record<string, string> = { ELECTRIC: "电", WATER: "水", SEWERAGE: "Indah Water", WIFI: "WiFi", GAS: "煤气", OTHER: "其他" };

/** 公司付出去的押金: 屋主押金 (包租 units, ended ones too until it's back), card deposits (not lost),
 * utility / WiFi deposits — each with when it should come back. */
export async function depositsOut() {
  const today = todayMY();
  const out: DepositOut[] = [];
  for (const u of await loadUnits()) {
    const leaseEnd = myDay(u.info?.ownerLeaseEnd);
    const base = { propertyCode: u.propertyCode, unitRef: refOf(u), unitName: u.name };
    const owner = u.landlord?.trim().replace(/\s+/g, " ") || null;
    const state = (d: string | null) => leaseState(d, today, u.info?.renewalNoticeDays);
    const ownerDep = n(u.ownerDeposit);
    if (u.ownerRentalAmount && ownerDep) {
      out.push({ ...base, kind: "OWNER", heldBy: owner, label: "租金押金 + 水电押金（屋主合约）", amount: round2(ownerDep), backOn: leaseEnd, state: state(leaseEnd) });
    }
    for (const c of u.accessCards) {
      const amt = n(c.deposit);
      if (!amt || c.status === "LOST") continue;
      out.push({ ...base, kind: "CARD", heldBy: c.holder === "OWNER" ? owner : "管理处", label: `${CARD_LABEL[c.cardType] ?? c.cardType}${c.serialNo ? ` ${c.serialNo}` : ""}`, amount: round2(amt), backOn: leaseEnd, state: state(leaseEnd) });
    }
    for (const a of u.utilities) {
      const amt = n(a.deposit);
      if (!amt) continue;
      const back = depositBackOn(myDay(a.contractEnd), leaseEnd);
      out.push({ ...base, kind: "UTILITY", heldBy: a.provider, label: `${UTIL_LABEL[a.utilityType] ?? a.utilityType}${a.accountNo ? ` ${a.accountNo}` : ""}`, amount: round2(amt), backOn: back, state: state(back) });
    }
  }
  const rank = { ENDED: 0, EXPIRING: 1, OK: 2, NO_DATE: 3 } as const;
  out.sort((a, b) => rank[a.state] - rank[b.state] || (a.backOn ?? "9").localeCompare(b.backOn ?? "9"));
  return { today, rows: out };
}
