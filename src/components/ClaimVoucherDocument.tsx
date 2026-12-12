"use client";

import { COMPANY, CONTRACT_IMAGES } from "@/lib/config";
import { fmtDate, fmtMoney } from "@/lib/format";
import { amountInWordsRM } from "@/lib/numberToWords";
import { DOC_STYLE } from "@/components/PayslipDocument";
import type { ClaimVoucherData } from "@/lib/claimServer";

const money = (n: number) => n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 报销付款单 PAYMENT VOUCHER (docs/RULES.md 第 17 条): one transfer paying back one person's claims.
 *  Its number goes in the bank transfer reference, so the bank statement matches it (对账). Same
 *  printed look as the repair voucher and the commission Receipt. */
export default function ClaimVoucherDocument({ v }: { v: ClaimVoucherData }) {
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
            Voucher No.: <b>{v.voucherCode}</b>
            <br />
            Pay Type: <b>Expense Claim</b>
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
          <div className="val">{v.payee.name}</div>
          <div className="lbl">BANK</div>
          <div className="val">{v.payee.bankName || "-"}</div>
        </div>
        <div>
          <div className="lbl">ACCOUNT NAME</div>
          <div className="val">{v.payee.bankAccountName || "-"}</div>
          <div className="lbl">ACCOUNT NO.</div>
          <div className="val">{v.payee.bankAccountNumber || "-"}</div>
        </div>
      </div>

      <table className="pay">
        <thead>
          <tr>
            <th>Claim No.</th>
            <th>Date</th>
            <th>Category</th>
            <th>Unit / Room</th>
            <th>Details</th>
            <th className="num">Amount (RM)</th>
          </tr>
        </thead>
        <tbody>
          {v.lines.map((l) => (
            <tr key={l.claimCode}>
              <td>{l.claimCode}</td>
              <td>{fmtDate(l.expenseDate)}</td>
              <td>{l.category}</td>
              <td>{l.place}</td>
              <td>{l.merchant || "-"}</td>
              <td className="num">{money(l.amount)}</td>
            </tr>
          ))}
          <tr className="subRow">
            <td colSpan={5}>
              Total ({v.lines.length} {v.lines.length === 1 ? "claim" : "claims"})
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
        {v.paidRef && (
          <>
            {" "}
            · Bank reference: <b>{v.paidRef}</b>
          </>
        )}
      </div>

      <div className="paidStamp">PAID</div>

      <p className="note">
        The transfer reference carries the voucher number {v.voucherCode}. Receipts for each claim are kept in the system.
        <br />
        This voucher is computer-generated and valid without a signature.
      </p>
    </div>
  );
}
