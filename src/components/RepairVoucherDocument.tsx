"use client";

import { COMPANY, CONTRACT_IMAGES } from "@/lib/config";
import { fmtDate, fmtMoney } from "@/lib/format";
import { amountInWordsRM } from "@/lib/numberToWords";
import { DOC_STYLE } from "@/components/PayslipDocument";
import type { VoucherData } from "@/lib/repairWagesServer";

const money = (n: number) => n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const KIND: Record<string, string> = { STAFF: "In-house staff", CONTRACTOR: "Contractor", MEMBER: "Subcontractor / worker" };

/** 维修工钱付款单 PAYMENT VOUCHER (docs/RULES.md 第 31 条): one transfer to one person for several
 *  repairs. Same printed look as the Payslip and the commission Receipt. */
export default function RepairVoucherDocument({ v }: { v: VoucherData }) {
  return (
    <div className="docSheet">
      <style>{DOC_STYLE}</style>

      <div className="hd">
        <div className="brand">
          {CONTRACT_IMAGES.logo && <img src={CONTRACT_IMAGES.logo} alt="logo" />}
          <div>
            <div className="nm">{COMPANY.NAME}</div>
            <div className="meta">
              Reg. No.: {COMPANY.REG_NO}
              <br />
              {COMPANY.ADDRESS}
            </div>
          </div>
        </div>
        <div className="titleBlock">
          <div className="title">PAYMENT VOUCHER</div>
          <div className="titleMeta">
            Voucher No.: <b>{v.payoutCode}</b>
            <br />
            Pay Type: <b>Repair / Maintenance</b>
            <br />
            Payment Date: <b>{fmtDate(v.paidAt)}</b>
            <br />
            Paid From: <b>{v.paidFrom || "-"}</b>
          </div>
        </div>
      </div>

      <div className="infoGrid">
        <div>
          <div className="lbl">PAID TO</div>
          <div className="val">{v.payeeName}</div>
          <div className="lbl">{v.payeeKind === "STAFF" ? "TYPE" : "CONTRACTOR"}</div>
          <div className="val">{v.payeeKind === "STAFF" ? KIND.STAFF : `${v.contractorName || "-"}${v.payeeKind === "MEMBER" ? ` (${KIND.MEMBER})` : ""}`}</div>
          <div className="lbl">ID</div>
          <div className="val">{v.payeeCode || "-"}</div>
          <div className="lbl">IC / PASSPORT</div>
          <div className="val">{v.icOrPassport || "-"}</div>
        </div>
        <div>
          <div className="lbl">BANK</div>
          <div className="val">{v.bankName || "-"}</div>
          <div className="lbl">ACCOUNT NAME</div>
          <div className="val">{v.bankAccountName || "-"}</div>
          <div className="lbl">ACCOUNT NO.</div>
          <div className="val">{v.bankAccountNumber || "-"}</div>
        </div>
      </div>

      <table className="pay">
        <thead>
          <tr>
            <th>Repair No.</th>
            <th>Room Code</th>
            <th>Job</th>
            <th>Based On</th>
            <th className="num">Amount (RM)</th>
          </tr>
        </thead>
        <tbody>
          {v.lines.map((l) => (
            <tr key={l.requestCode}>
              <td>{l.requestCode}</td>
              <td>{l.roomRef}</td>
              <td>{l.title}</td>
              <td>{l.basis === "RECEIPT" ? "Receipt" : l.basis === "QUOTE" ? "Quotation" : "-"}</td>
              <td className="num">{money(l.amount)}</td>
            </tr>
          ))}
          <tr className="subRow">
            <td colSpan={4}>
              Total ({v.lines.length} {v.lines.length === 1 ? "repair" : "repairs"})
            </td>
            <td className="num">{fmtMoney(v.total)}</td>
          </tr>
        </tbody>
      </table>

      <div className="netPay">
        <span className="lbl">TOTAL PAID</span>
        <span className="amt">{fmtMoney(v.total)}</span>
      </div>
      <div className="words">{amountInWordsRM(v.total)}</div>
      <div style={{ marginTop: 10, fontSize: 12 }}>
        Payment method: <b>{v.method === "现金" ? "Cash" : v.method === "转账" || !v.method ? "Bank transfer" : v.method}</b>
      </div>

      <div className="paidStamp">PAID</div>

      <p className="note">
        Photos, quotations and receipts for each repair are kept in the system.
        <br />
        This voucher is computer-generated and valid without a signature.
      </p>
    </div>
  );
}
