"use client";

import { COMPANY, CONTRACT_IMAGES } from "@/lib/config";
import { fmtDate, fmtMoney } from "@/lib/format";
import { amountInWordsRM } from "@/lib/numberToWords";
import { DOC_STYLE } from "@/components/PayslipDocument";
import type { ReceiptData } from "@/lib/commissionPayoutServer";

const money = (n: number) => n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 佣金 Receipt — the company's proof of one commission transfer to one Agent (docs/RULES.md
 *  第 6 条). Same printed look as the Payslip. Only the last 4 digits of the account are shown. */
export default function CommissionReceiptDocument({ r }: { r: ReceiptData }) {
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
          <div className="title">RECEIPT</div>
          <div className="titleMeta">
            Receipt No.: <b>{r.payoutCode}</b>
            <br />
            Pay Type: <b>Agent Commission</b>
            <br />
            Payment Date: <b>{fmtDate(r.paidAt)}</b>
          </div>
        </div>
      </div>

      <div className="infoGrid">
        <div>
          <div className="lbl">PAID TO</div>
          <div className="val">{r.agentName}</div>
          <div className="lbl">AGENT ID</div>
          <div className="val">{r.agentCode || "-"}</div>
        </div>
        <div>
          <div className="lbl">BANK</div>
          <div className="val">{r.bankName || "-"}</div>
          <div className="lbl">ACCOUNT NO.</div>
          <div className="val">{r.accountLast4 ? `**** ${r.accountLast4}` : "-"}</div>
        </div>
      </div>

      <table className="pay">
        <thead>
          <tr>
            <th>Contract</th>
            <th>Room Code</th>
            <th>Tenancy</th>
            <th className="num">Monthly Rent (RM)</th>
            <th className="num">Commission (RM)</th>
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l) => (
            <tr key={l.contractCode}>
              <td>
                {l.contractCode}
                <div style={{ fontSize: 10.5, color: "#777" }}>{l.tenantName}</div>
              </td>
              <td>{l.roomRef}</td>
              <td>
                {l.months ? `${l.months} months` : "-"}
                <div style={{ fontSize: 10.5, color: "#777" }}>
                  {fmtDate(l.startDate)} – {fmtDate(l.endDate)}
                </div>
              </td>
              <td className="num">{money(l.monthlyRent)}</td>
              <td className="num">{money(l.commission)}</td>
            </tr>
          ))}
          <tr className="subRow">
            <td colSpan={4}>Total ({r.lines.length} {r.lines.length === 1 ? "contract" : "contracts"})</td>
            <td className="num">{fmtMoney(r.total)}</td>
          </tr>
        </tbody>
      </table>

      <div className="netPay">
        <span className="lbl">TOTAL PAID</span>
        <span className="amt">{fmtMoney(r.total)}</span>
      </div>
      <div className="words">{amountInWordsRM(r.total)}</div>
      <div style={{ marginTop: 10, fontSize: 12 }}>
        Payment method: <b>{r.method === "现金" ? "Cash" : r.method === "转账" || !r.method ? "Bank transfer" : r.method}</b>
      </div>

      <div className="paidStamp">PAID</div>

      <p className="note">This receipt is computer-generated and valid without a signature.</p>
    </div>
  );
}
