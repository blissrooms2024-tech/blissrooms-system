import { Resend } from "resend";
import nodemailer from "nodemailer";
import { prisma } from "@/lib/prisma";
import { newId } from "@/lib/id";
import { fmtDate, fmtDateTimeMY } from "@/lib/format";
import { longDateZh, type Digest } from "@/lib/todoText";
import { FINE_PER_DAY, finedDaily } from "@/lib/lateFees";
import { TERMS } from "@/lib/contractContent";
import { COMPANY } from "@/lib/config";
// Emails name rooms by their Room code (PXC-2503-05), as every page does — docs/RULES.md 第 10 条.
import { roomRefLabel, roomRefsFor } from "@/lib/roomRefServer";
import { BOSS_USERS_WHERE } from "@/lib/roles";

// English labels for email content — the in-app UI stays Chinese (see lib/config.ts), but
// all outbound email is English-only.
const PAYMENT_TYPE_LABELS_EN: Record<string, string> = {
  DEPOSIT: "Deposit",
  UTILITIES: "Utilities Deposit",
  RENTAL: "Rental",
  ADMIN_FEE: "Admin Fee",
  RENEWAL_FEE: "Renewal Admin Fee",
  ACCESS_CARD: "Access Card Deposit",
  AC: "Air-Cond Top-Up",
  DRYER: "Washer & Dryer",
  ELECTRIC: "Electricity",
  CARPARK: "Car Park Rental",
  LATE_FEE: "Late Payment Penalty",
  OTHER: "Other",
};

const MAINTENANCE_STATUS_LABELS_EN: Record<string, string> = {
  SUBMITTED: "Submitted",
  ACKNOWLEDGED: "Acknowledged",
  IN_PROGRESS: "In Progress",
  PENDING_REVIEW: "Pending Review",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

// Falls back to Vercel's own auto-provided deployment URL when NEXT_PUBLIC_APP_URL isn't
// set, so email links never silently point at localhost in production.
// On a Vercel *Preview* the links must point back at that same preview: it has its own database,
// so a password-reset / verify link sent from a preview but opening the live site (whose
// database never saw that token) would always say "链接无效".
const APP_URL =
  (process.env.VERCEL_ENV === "preview" && (process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL)
    ? `https://${process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL}`
    : null) ||
  process.env.NEXT_PUBLIC_APP_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

// Gmail SMTP is preferred when configured: unlike Resend's default onboarding@resend.dev
// sender, a real Gmail account can actually deliver to any recipient without needing a
// verified custom domain — no domain purchase required. Falls back to Resend, then to a
// console.log-only dev stub if neither is configured.
const gmailUser = process.env.GMAIL_USER;
const gmailAppPassword = process.env.GMAIL_APP_PASSWORD;
const gmailTransport =
  gmailUser && gmailAppPassword
    ? nodemailer.createTransport({
        service: "gmail",
        auth: { user: gmailUser, pass: gmailAppPassword },
      })
    : null;

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const RESEND_FROM = process.env.EMAIL_FROM || "Bliss Rooms <onboarding@resend.dev>";

/**
 * Preview deployments (Vercel "Preview") never email real people: every message goes to
 * MAIL_REDIRECT_TO (default: the company inbox) instead, with the real recipient shown in the
 * subject and at the top. Production is untouched. Set MAIL_REDIRECT_TO on any environment to
 * force the same behaviour there (e.g. local testing).
 */
const MAIL_REDIRECT_TO =
  process.env.MAIL_REDIRECT_TO || (process.env.VERCEL_ENV === "preview" ? "blissrooms2024@gmail.com" : "");

async function send(to: string, subject: string, html: string, type: string, relatedId: string, triggeredBy: string) {
  let status = "sent";
  if (MAIL_REDIRECT_TO && to !== MAIL_REDIRECT_TO) {
    html =
      `<p style="background:#fff3cd;padding:8px 12px;border-radius:6px;font-family:Arial;font-size:12px;">` +
      `🧪 PREVIEW / TEST — this would have gone to <b>${to}</b></p>` +
      html;
    subject = `[PREVIEW → ${to}] ${subject}`;
    to = MAIL_REDIRECT_TO;
    status = "sent-redirected";
  }
  try {
    if (gmailTransport) {
      await gmailTransport.sendMail({ from: `Bliss Rooms <${gmailUser}>`, to, subject, html });
    } else if (resend) {
      await resend.emails.send({ from: RESEND_FROM, to, subject, html });
    } else {
      // No mail provider configured yet — log instead of throwing, so local dev keeps working.
      console.log(`[mail:${type}] (no mail provider configured, not actually sent) to=${to} subject=${subject}`);
      status = "skipped-no-api-key";
    }
  } catch (e) {
    status = "failed: " + (e instanceof Error ? e.message : String(e));
  }
  await prisma.log.create({
    data: { logCode: await newId("LG"), type, toEmail: to, subject, status, relatedId, triggeredBy },
  });
  return status;
}

export async function sendVerifyEmail(
  user: { name: string; email: string },
  token: string,
  password: string,
  triggeredBy: string
) {
  const verifyLink = `${APP_URL}/api/auth/verify?token=${token}`;
  const loginLink = `${APP_URL}/login`;
  const html = wrap(
    "Welcome to Bliss Rooms",
    `<p>Hi ${user.name},</p>
     <p>Welcome to Bliss Rooms! Please click the button below to verify your email first:</p>
     <p><a href="${verifyLink}" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">✅ Verify Email</a></p>
     <p>Then use the link and login details below to log in to the website:</p>
     <p><a href="${loginLink}" style="background:#1e7e34;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">🔑 Go to Login Page</a></p>
     <p>Login ID (Email): <b>${user.email}</b><br/>Password: <b>${password}</b></p>
     <p style="color:#888;font-size:12px;">If the buttons don't work, copy these links:<br/>Verify: ${verifyLink}<br/>Login: ${loginLink}</p>
     <p>If you run into any problem, please WhatsApp <b>0124392491</b> to report it and we'll help sort it out.</p>`
  );
  return send(user.email, "Welcome to Bliss Rooms — Verify Your Email", html, "VerifyEmail", user.email, triggeredBy);
}

export async function sendResetEmail(user: { name: string; email: string }, token: string) {
  const link = `${APP_URL}/reset-password?token=${token}`;
  const html = `<div style="font-family:Arial;font-size:14px;line-height:1.6;">
    <h2 style="color:#0b5394;">Bliss Rooms — Reset Password</h2>
    <p>Hi ${user.name},</p>
    <p>Click the button below to reset your password (valid for 1 hour):</p>
    <p><a href="${link}" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">🔑 Reset Password</a></p>
    <p style="color:#888;font-size:12px;">If you didn't request this, please ignore this email.</p></div>`;
  return send(user.email, "Bliss Rooms — Reset Password", html, "ResetPassword", user.email, "system");
}

function wrap(title: string, bodyHtml: string, accentColor = "#0b5394") {
  return `<div style="font-family:Arial;font-size:14px;line-height:1.6;">
    <h2 style="color:${accentColor};">Bliss Rooms — ${title}</h2>
    ${bodyHtml}
    <p style="color:#888;font-size:12px;">Bliss Rooms Enterprise</p></div>`;
}

function typeLabel(type: string, periodMonth?: string | null) {
  // An AC bill with a billing month is metered usage (抄表开单), not a prepaid top-up.
  if (type === "AC" && periodMonth) return "Air-Con Usage";
  return PAYMENT_TYPE_LABELS_EN[type] ?? type;
}

/**
 * A contract an Agent has just opened is still a draft until Admin approves it — the Agent
 * may have typed something wrong, so the tenant hears nothing about it (no bill emails, no
 * reminders) until then. Held bill emails go out from the approve step instead.
 */
const NOT_YET_APPROVED = new Set(["DRAFT", "PENDING_APPROVE"]);
export async function contractAwaitingApproval(contractCode: string | null | undefined): Promise<boolean> {
  if (!contractCode) return false;
  const c = await prisma.contract.findUnique({ where: { contractCode }, select: { status: true } });
  return !!c && NOT_YET_APPROVED.has(c.status);
}

interface BillInfo {
  paymentCode: string;
  contractCode: string;
  roomCode: string;
  type: string;
  amountDue: number;
  amountPaid: number;
  dueDate?: string | null;
  periodMonth?: string | null;
  /** An OTHER bill's own name (customLabel), shown instead of "Other". */
  label?: string | null;
}

/** Fires whenever a tenant uploads a slip — every ACTIVE Admin gets pinged to go review it. */
export async function notifyAdminsSlipUploaded(bill: BillInfo, tenantName: string, triggeredBy: string) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const link = `${APP_URL}/payments/review`;
  // Aircon top-ups block the tenant's AC immediately, so flag these orange to catch Admin's
  // eye in the inbox and get handled faster than an ordinary slip review.
  const isAcTopup = bill.type === "AC" && !bill.periodMonth;
  const accentColor = isAcTopup ? "#e67e22" : "#0b5394";
  const html = wrap(
    "New Transaction Slip Pending Review",
    `<p>${tenantName} uploaded a transaction slip that needs review:</p>
     <p><b style="${isAcTopup ? `color:${accentColor};` : ""}">${bill.contractCode}</b> · ${await roomRefLabel(bill.roomCode)} · ${typeLabel(bill.type, bill.periodMonth)} · RM${bill.amountPaid.toFixed(2)}</p>
     <p><a href="${link}" style="background:${accentColor};color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Go Review</a></p>`,
    accentColor
  );
  const subject = `${isAcTopup ? "🟠 " : ""}Bliss Rooms — Pending Review: ${bill.contractCode} ${typeLabel(bill.type, bill.periodMonth)} RM${bill.amountPaid.toFixed(2)}`;
  return Promise.all(admins.map((a) => send(a.email, subject, html, "SlipUploaded", bill.paymentCode, triggeredBy)));
}

/** 一起付: the tenant paid several bills with one transfer and uploaded one slip — Admins get a
 * single email listing every item and the total to check against the slip. */
export async function notifyAdminsCombinedSlip(
  bills: BillInfo[],
  contractCode: string,
  roomCode: string,
  tenantName: string,
  triggeredBy: string
) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const total = bills.reduce((s, b) => s + b.amountPaid, 0);
  const lines = bills.map((b) => `<li>${b.label || typeLabel(b.type, b.periodMonth)}${b.label && b.periodMonth ? ` ${b.periodMonth}` : ""} — RM${b.amountPaid.toFixed(2)}</li>`).join("");
  const html = wrap(
    "Combined Transaction Slip Pending Review",
    `<p>${tenantName} paid ${bills.length} bills with <b>one transfer</b> and uploaded one slip:</p>
     <p><b>${contractCode}</b> · ${await roomRefLabel(roomCode)}</p>
     <ul>${lines}</ul>
     <p><b>Total: RM${total.toFixed(2)}</b> — check this against the slip.</p>
     <p><a href="${APP_URL}/payments/review" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Go Review</a></p>`
  );
  const subject = `Bliss Rooms — Pending Review: ${contractCode} combined ${bills.length} bills RM${total.toFixed(2)}`;
  return Promise.all(admins.map((a) => send(a.email, subject, html, "SlipUploaded", bills[0]?.paymentCode ?? contractCode, triggeredBy)));
}

/** Admin issues a new bill (rent due, utility bill, etc.) — tells the tenant to pay & upload proof. */
export async function notifyTenantBillCreated(tenant: { name: string; email: string }, bill: BillInfo, triggeredBy: string) {
  if (await contractAwaitingApproval(bill.contractCode)) return null; // held until Admin approves
  const html = wrap(
    "New Bill",
    `<p>Hi ${tenant.name},</p>
     <p>You have a new bill. Please pay and upload your transaction slip as soon as possible:</p>
     <p><b>${bill.label || typeLabel(bill.type, bill.periodMonth)}</b> · RM${bill.amountDue.toFixed(2)}${bill.periodMonth ? ` · ${bill.periodMonth}` : ""}</p>
     <p>Due date: ${fmtDate(bill.dueDate)}</p>
     <p style="color:#c0392b;">${
       finedDaily(bill.type)
         ? `A late payment penalty of RM${FINE_PER_DAY.toFixed(2)}/day applies if the transaction slip isn't uploaded by the due date.`
         : "If it stays unpaid after the due date, the company may charge a late payment penalty under your tenancy agreement."
     }</p>
     <p><a href="${APP_URL}/my-tenancy" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Upload Transaction Slip</a></p>`
  );
  return send(tenant.email, `Bliss Rooms — New Bill: ${bill.label || typeLabel(bill.type, bill.periodMonth)} RM${bill.amountDue.toFixed(2)}`, html, "BillCreated", bill.paymentCode, triggeredBy);
}

/** Admin issues a voucher ahead of time — tenant redeems it themselves later from 我的代金券. */
export async function notifyTenantVoucherIssued(
  tenant: { name: string; email: string },
  voucher: { voucherCode: string; amount: number; reason: string; expiryDate: Date },
  triggeredBy: string
) {
  const html = wrap(
    "You've Got a Voucher!",
    `<p>Hi ${tenant.name},</p>
     <p>🎟️ Bliss Rooms has given you a voucher worth <b>RM${voucher.amount.toFixed(2)}</b>: ${voucher.reason}</p>
     <p>It can be used to pay off your rent or other bills — just redeem it from "My Vouchers" before it expires.</p>
     <p>Expires: ${fmtDate(voucher.expiryDate.toISOString())}</p>
     <p><a href="${APP_URL}/my-vouchers" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">View My Vouchers</a></p>`
  );
  return send(tenant.email, `Bliss Rooms — You've Got a RM${voucher.amount.toFixed(2)} Voucher!`, html, "VoucherIssued", voucher.voucherCode, triggeredBy);
}

/** Admin approves or rejects an uploaded slip — tenant gets told either way. */
export async function notifyTenantBillReviewed(
  tenant: { name: string; email: string },
  bill: BillInfo,
  approved: boolean,
  reason: string | null,
  triggeredBy: string
) {
  const label = approved ? (bill.type === "AC" && !bill.periodMonth ? "Topped Up" : "Approved") : "Rejected";
  const html = wrap(
    `Bill ${approved ? "Approved" : "Rejected"}`,
    `<p>Hi ${tenant.name},</p>
     <p>Your bill <b>${typeLabel(bill.type, bill.periodMonth)} RM${bill.amountPaid.toFixed(2)}</b> has been ${label}.</p>
     ${!approved ? `<p style="color:#c0392b;">Reason: ${reason}</p><p>Please re-upload the correct transaction slip.</p>` : ""}
     <p><a href="${APP_URL}/my-tenancy" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">View My Tenancy</a></p>`
  );
  return send(
    tenant.email,
    `Bliss Rooms — Bill ${approved ? "Approved" : "Rejected"}: ${typeLabel(bill.type, bill.periodMonth)}`,
    html,
    "BillReviewed",
    bill.paymentCode,
    triggeredBy
  );
}

/** A slip was approved for less than the bill (docs/RULES.md 第 5 条): what came in is recorded,
 * and the tenant is asked for the balance. `amountPaid` = received, `amountDue` = still owed. */
export async function notifyTenantSlipShort(tenant: { name: string; email: string }, bill: BillInfo, triggeredBy: string) {
  const what = `${bill.label || typeLabel(bill.type, bill.periodMonth)}${bill.periodMonth ? ` (${bill.periodMonth})` : ""}`;
  const html = wrap(
    "Payment Received — Balance Still Due",
    `<p>Hi ${tenant.name},</p>
     <p>We received <b>RM${bill.amountPaid.toFixed(2)}</b> for your <b>${what}</b>. <b>RM${bill.amountDue.toFixed(2)}</b> is still due on this bill.</p>
     <p>Please pay the balance and upload the transaction slip for it.</p>
     <p><a href="${APP_URL}/my-bills" style="background:#c0392b;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Pay the Balance</a></p>`,
    "#c0392b"
  );
  return send(tenant.email, `Bliss Rooms — Balance Due RM${bill.amountDue.toFixed(2)}: ${what}`, html, "SlipShort", bill.paymentCode, triggeredBy);
}

/** 抄表开单 — one email per tenant listing this month's electricity / washer & dryer / aircon
 * bills with how each was worked out. These bills don't get the automatic RM30/day penalty,
 * but the email still warns that the company may charge one under the agreement if unpaid. */
export async function notifyTenantUtilityBills(
  tenant: { name: string; email: string },
  info: { period: string; roomCode: string; dueDate: string; lines: { label: string; amount: number; note: string }[]; runCode: string },
  triggeredBy: string
) {
  const total = info.lines.reduce((s, l) => s + l.amount, 0);
  const rows = info.lines
    .map(
      (l) =>
        `<tr><td style="padding:6px 10px 6px 0;vertical-align:top;"><b>${l.label}</b><br><span style="color:#666;font-size:12px;">${l.note}</span></td><td style="padding:6px 0;text-align:right;vertical-align:top;white-space:nowrap;">RM${l.amount.toFixed(2)}</td></tr>`
    )
    .join("");
  const html = wrap(
    `Utility Bill ${info.period}`,
    `<p>Hi ${tenant.name},</p>
     <p>Your utility usage bill for <b>${await roomRefLabel(info.roomCode)}</b>, ${info.period}:</p>
     <table style="border-collapse:collapse;min-width:280px;">${rows}
       <tr><td style="padding:8px 10px 0 0;border-top:1px solid #ddd;"><b>Total</b></td><td style="padding:8px 0 0;border-top:1px solid #ddd;text-align:right;"><b>RM${total.toFixed(2)}</b></td></tr>
     </table>
     <p>Please pay by <b>${fmtDate(info.dueDate)}</b> (put your room code in the transfer reference) and upload the transaction slip in the app.</p>
     <p style="color:#c0392b;">If it stays unpaid after the due date, the company may charge a late payment penalty under your tenancy agreement.</p>
     <p><a href="${APP_URL}/my-bills" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">View &amp; Pay</a></p>`
  );
  return send(tenant.email, `Bliss Rooms — Utility Bill ${info.period}: RM${total.toFixed(2)}`, html, "UtilityBill", info.runCode, triggeredBy);
}

/** Daily cron, for an unpaid bill that is reminded rather than fined (deposits, admin fee, usage
 * bills, other charges — docs/RULES.md 第 8 条): day 1 overdue, then every 3 days. */
export async function notifyTenantBillOverdue(tenant: { name: string; email: string }, bill: BillInfo, daysOverdue: number) {
  if (await contractAwaitingApproval(bill.contractCode)) return null; // held until Admin approves
  const usage = ["ELECTRIC", "DRYER", "AC"].includes(bill.type);
  const html = wrap(
    usage ? "Utility Bill Overdue" : "Bill Overdue",
    `<p>Hi ${tenant.name},</p>
     <p>Your <b>${typeLabel(bill.type, bill.periodMonth)}</b> bill of <b>RM${bill.amountDue.toFixed(2)}</b>${bill.periodMonth ? ` (${bill.periodMonth})` : ""} for ${await roomRefLabel(bill.roomCode)} is now <b>${daysOverdue} day${daysOverdue === 1 ? "" : "s"} overdue</b>.</p>
     <p>Please pay and upload the transaction slip as soon as possible. The company may charge a late payment penalty under your tenancy agreement for bills that remain unpaid.</p>
     ${bill.type === "AC" && bill.periodMonth ? `<p><b>Under the tenancy agreement, the company may also suspend the air-conditioner supply until this bill is paid.</b></p>` : ""}
     <p><a href="${APP_URL}/my-bills" style="background:#c0392b;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Pay Now</a></p>`,
    "#c0392b"
  );
  return send(
    tenant.email,
    `Bliss Rooms — Overdue: ${typeLabel(bill.type, bill.periodMonth)} RM${bill.amountDue.toFixed(2)}`,
    html,
    usage ? "UtilityOverdue" : "BillOverdue",
    bill.paymentCode,
    "system-cron"
  );
}

/** 延期付款 (docs/RULES.md 第 8 条): Admin agreed the tenant pays this bill later — confirmed in
 * writing, with what happens if it's missed. `newDue` / `oldDue` are "DD/MM/YYYY". */
export async function notifyTenantPaymentExtended(
  tenant: { name: string; email: string },
  bill: BillInfo,
  oldDue: string,
  newDue: string,
  triggeredBy: string
) {
  const what = `${bill.label || typeLabel(bill.type, bill.periodMonth)}${bill.periodMonth ? ` (${bill.periodMonth})` : ""}`;
  const html = wrap(
    "Payment Date Extended",
    `<p>Hi ${tenant.name},</p>
     <p>As discussed, we agree that your <b>${what}</b> of <b>RM${bill.amountDue.toFixed(2)}</b> for ${await roomRefLabel(bill.roomCode)} (contract ${bill.contractCode}), originally due on ${oldDue}, may be paid by <b>${newDue}</b>.</p>
     <p>If payment is not received by ${newDue}, the late payment penalty and warning letters under your Tenancy Agreement will apply from the following day. This extension applies to this bill only.</p>
     <p><a href="${APP_URL}/my-bills" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">View My Bills</a></p>
     <p style="color:#64748b;font-size:12px;">This email is computer-generated by the BLISS ROOMS ENTERPRISE management system and serves as written confirmation of the extension.</p>`
  );
  return send(tenant.email, `Bliss Rooms — Payment Date Extended to ${newDue}: ${what}`, html, "PaymentExtended", bill.paymentCode, triggeredBy);
}

/** Reminder to pay, one email per tenant listing their unpaid bills: before the due date
 * (SOON), on it (TODAY at 10am, FINAL at 10pm), or sent by Admin from 未清账单 (MANUAL). */
export async function notifyTenantPaymentReminder(
  tenant: { name: string; email: string },
  bills: (BillInfo & { dueDate: string | null })[],
  kind: "SOON" | "TODAY" | "FINAL" | "MANUAL",
  relatedId: string,
  triggeredBy: string
) {
  const open: typeof bills = [];
  for (const b of bills) if (!(await contractAwaitingApproval(b.contractCode))) open.push(b);
  if (!open.length) return null;
  const fined = open.some((b) => finedDaily(b.type));
  const total = open.reduce((s, b) => s + b.amountDue - b.amountPaid, 0);
  const due = open.map((b) => b.dueDate).filter((d): d is string => !!d).sort()[0] ?? null;
  const dueText = due ? fmtDate(due) : "";
  const intro =
    kind === "SOON"
      ? `This is a friendly reminder that the following bill${open.length > 1 ? "s are" : " is"} due on <b>${dueText}</b>:`
      : kind === "TODAY"
        ? `Today (<b>${dueText}</b>) is the last day to pay the following bill${open.length > 1 ? "s" : ""}:`
        : kind === "FINAL"
          ? `<b>Final reminder:</b> today (<b>${dueText}</b>) is the last day to pay. We have not received payment for:`
          : `This is a reminder to pay the following bill${open.length > 1 ? "s" : ""}:`;
  const rooms = await roomRefsFor(open.map((b) => b.roomCode));
  const rows = open
    .map((b) => `<li><b>${b.label || typeLabel(b.type, b.periodMonth)}</b>${b.periodMonth ? ` (${b.periodMonth})` : ""} · ${rooms.get(b.roomCode) ?? b.roomCode} · RM${(b.amountDue - b.amountPaid).toFixed(2)}${b.dueDate ? ` · due ${fmtDate(b.dueDate)}` : ""}</li>`)
    .join("");
  const html = wrap(
    kind === "FINAL" ? "Final Payment Reminder" : "Payment Reminder",
    `<p>Hi ${tenant.name},</p>
     <p>${intro}</p>
     <ul>${rows}</ul>
     <p>Total: <b>RM${total.toFixed(2)}</b></p>
     ${
       fined
         ? `<p style="color:#c0392b;">Under your tenancy agreement, a late payment penalty of RM${FINE_PER_DAY.toFixed(2)} is charged for each day the rent / car park bill stays unpaid after the due date.</p>`
         : ""
     }
     <p>Already paid? Please upload your transaction slip in the system so we can record it.</p>
     <p><a href="${APP_URL}/my-bills" style="background:${kind === "FINAL" ? "#c0392b" : "#0b5394"};color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Pay &amp; Upload Slip</a></p>`,
    kind === "FINAL" ? "#c0392b" : undefined
  );
  const subject =
    kind === "FINAL"
      ? `Bliss Rooms — Final Reminder: pay today (${dueText}) RM${total.toFixed(2)}`
      : kind === "TODAY"
        ? `Bliss Rooms — Due Today (${dueText}): RM${total.toFixed(2)}`
        : `Bliss Rooms — Payment Reminder: RM${total.toFixed(2)}${dueText ? ` due ${dueText}` : ""}`;
  const type = { SOON: "DueSoon", TODAY: "DueToday", FINAL: "DueFinal", MANUAL: "PaymentReminder" }[kind];
  return send(tenant.email, subject, html, type, relatedId, triggeredBy);
}

/** Daily cron: today's RM30 fine for a contract with rent / carpark overdue — one a day per
 * contract however many of those bills are late (docs/RULES.md 第 8 条). */
export async function notifyTenantLateFee(tenant: { name: string; email: string }, bill: BillInfo, lateTypes: string | string[], totalFine = bill.amountDue) {
  if (await contractAwaitingApproval(bill.contractCode)) return null; // held until Admin approves
  const types = (Array.isArray(lateTypes) ? lateTypes : [lateTypes]).map((t) => typeLabel(t));
  const what = types.length > 1 ? `${types.slice(0, -1).join(", ")} and ${types[types.length - 1]} bills are` : `${types[0] ?? "Room Rental"} bill is`;
  const html = wrap(
    "Late Payment Penalty",
    `<p>Hi ${tenant.name},</p>
     <p>Your <b>${what}</b> overdue, so today's late payment penalty of RM${bill.amountDue.toFixed(2)} has been charged.${totalFine > bill.amountDue ? ` All the penalty days are on one bill — <b>RM${totalFine.toFixed(2)}</b> in total so far — so you can pay them with one transfer and one slip.` : ""}</p>
     <p>Under your tenancy agreement this penalty is charged for each day of delayed payment — please upload the transaction slip for the overdue bill${types.length > 1 ? "s" : ""} and the penalty as soon as possible to avoid further charges.</p>
     <p><a href="${APP_URL}/my-tenancy" style="background:#c0392b;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Handle Now</a></p>`
  );
  return send(tenant.email, `Bliss Rooms — Late Payment Penalty RM${totalFine.toFixed(2)}`, html, "LateFee", bill.paymentCode, "system-cron");
}

/** Admin-triggered formal warning letter (House Rules violation, repeated lateness, etc.) — free-text body. */
export async function sendWarningLetter(
  tenant: { name: string; email: string },
  contractCode: string,
  message: string,
  triggeredBy: string,
  title = "Warning Letter",
  /** Log key — the automatic letters pass their own, so a deleted letter record isn't re-sent. */
  relatedId = contractCode
) {
  const html = wrap(
    title,
    `<p>Hi ${tenant.name},</p>
     <p>Contract: <b>${contractCode}</b></p>
     <div style="border-left:3px solid #c0392b;padding:8px 14px;margin:12px 0;background:#fdf2f2;white-space:pre-wrap;">${message}</div>
     <p>Please contact Admin if you have any questions.</p>`
  );
  return send(tenant.email, `Bliss Rooms — ${title} (${contractCode})`, html, "WarningLetter", relatedId, triggeredBy);
}

interface MaintenanceInfo {
  requestCode: string;
  contractCode: string;
  roomCode: string;
  title: string;
  status: string;
}

/** Tenant submits a repair/maintenance request — every ACTIVE Admin gets pinged to review it. */
export async function notifyAdminsMaintenanceSubmitted(req: MaintenanceInfo, tenantName: string, triggeredBy: string) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const link = `${APP_URL}/maintenance`;
  const html = wrap(
    "New Maintenance Request",
    `<p>${tenantName} submitted a maintenance request:</p>
     <p>Room: <b>${await roomRefLabel(req.roomCode)}</b> (${req.contractCode})<br/>Title: <b>${req.title}</b></p>
     <p><a href="${link}" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Go Handle It</a></p>`
  );
  return Promise.all(
    admins.map((a) => send(a.email, `Bliss Rooms — New Maintenance Request: ${req.title}`, html, "MaintenanceSubmitted", req.requestCode, triggeredBy))
  );
}

/** In-house worker submits their after-photos as done — every ACTIVE Admin gets pinged to check
 * the work and close it out with a cost. */
export async function notifyAdminsMaintenanceWorkerSubmitted(req: MaintenanceInfo, workerName: string, triggeredBy: string) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const link = `${APP_URL}/maintenance`;
  const html = wrap(
    "Maintenance Job Submitted for Review",
    `<p>${workerName} finished a repair job and submitted it for review:</p>
     <p>Room: <b>${await roomRefLabel(req.roomCode)}</b> (${req.contractCode})<br/>Title: <b>${req.title}</b></p>
     <p><a href="${link}" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Go Review It</a></p>`
  );
  return Promise.all(
    admins.map((a) => send(a.email, `Bliss Rooms — Job Ready for Review: ${req.title}`, html, "MaintenanceWorkerSubmitted", req.requestCode, triggeredBy))
  );
}

/** Admin updates a maintenance request's status — tenant gets told. */
export async function notifyTenantMaintenanceUpdated(
  tenant: { name: string; email: string },
  req: MaintenanceInfo,
  triggeredBy: string
) {
  const label = MAINTENANCE_STATUS_LABELS_EN[req.status] ?? req.status;
  const html = wrap(
    "Maintenance Update",
    `<p>Hi ${tenant.name},</p>
     <p>Your maintenance request <b>${req.title}</b> (${await roomRefLabel(req.roomCode)}) status has been updated to: <b>${label}</b></p>
     <p><a href="${APP_URL}/my-maintenance" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">View Details</a></p>`
  );
  return send(tenant.email, `Bliss Rooms — Maintenance Update: ${label}`, html, "MaintenanceUpdated", req.requestCode, triggeredBy);
}

/** Admin leaves a remark on an open request (e.g. explaining a delay) without necessarily
 * changing its status — tenant gets told so they're not left guessing why nothing's moving. */
export async function notifyTenantMaintenanceNoteAdded(
  tenant: { name: string; email: string },
  req: MaintenanceInfo,
  note: string,
  triggeredBy: string
) {
  const html = wrap(
    "Maintenance Update",
    `<p>Hi ${tenant.name},</p>
     <p>A note was added to your maintenance request <b>${req.title}</b> (${await roomRefLabel(req.roomCode)}):</p>
     <p style="background:#fff8e1;padding:10px 14px;border-radius:6px;">${note}</p>
     <p><a href="${APP_URL}/my-maintenance" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">View Details</a></p>`
  );
  return send(tenant.email, `Bliss Rooms — Maintenance Update: ${req.title}`, html, "MaintenanceNoteAdded", req.requestCode, triggeredBy);
}

/** Rent arrears cross the escalation threshold (default day 10) — every ACTIVE Admin gets told
 * this contract needs a manual decision on terminating the contract and forfeiting the deposit.
 * This is deliberately notify-only: the system never executes that itself. */
export async function notifyAdminsRentEscalation(
  bill: BillInfo,
  contractCode: string,
  tenantName: string,
  daysOverdue: number
) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const link = `${APP_URL}/contracts`;
  const html = wrap(
    "Rent Arrears — Action Needed",
    `<p><b>${tenantName}</b> (Contract <b>${contractCode}</b>, Room ${await roomRefLabel(bill.roomCode)}) has rent overdue by <b>${daysOverdue} days</b>.</p>
     <p>This has crossed the company policy threshold — please review whether to terminate the contract and forfeit the deposit. The system will not do this automatically; it requires manual confirmation from Admin on the contracts page.</p>
     <p><a href="${link}" style="background:#c0392b;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Go Handle It</a></p>`
  );
  return Promise.all(
    admins.map((a) =>
      send(a.email, `Bliss Rooms — ${contractCode} Rent Overdue ${daysOverdue} Days, Action Needed`, html, "RentEscalation", bill.paymentCode, "system-cron")
    )
  );
}

/** A draft contract past its 3 days that the job can't delete, because money (the booking) is
 * already recorded on it — so it stays, and its room stays held for it. Sent once, to its Agent
 * and every Admin (docs/RULES.md 第 12 条). Staff email, in Chinese. */
export async function notifyStaleDraft(
  draft: { contractCode: string; roomCode: string; tenantName: string; agentName: string; createdAt: Date; received: number; roomHeld: boolean },
  to: { name: string; email: string }[]
) {
  const html = wrap(
    "草稿合同超过 3 天",
    `<p>合同 <b>${esc(draft.contractCode)}</b>（${esc(await roomRefLabel(draft.roomCode))}，租客 ${esc(draft.tenantName)}，Agent ${esc(draft.agentName)}）在 ${fmtDate(draft.createdAt.toISOString())} 开了草稿，超过 3 天还没送审批。</p>
     <p>${draft.received > 0 ? `已经收了 RM${draft.received.toFixed(2)}，` : "这份合同已经有账单，"}所以系统不会自动删掉它，房间也继续留给这份合同。</p>
     ${draft.roomHeld ? "" : `<p style="color:#c0392b;"><b>注意：这间房现在没有留给这份合同（以前被系统放回了空房），请检查有没有人订了同一间。</b></p>`}
     <p>请处理：资料齐了就送审批；租客不租了，就由 Admin 在合同页取消或删除这份合同。</p>
     <p><a href="${APP_URL}/contracts/${encodeURIComponent(draft.contractCode)}" style="background:#d97706;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">打开合同</a></p>`,
    "#d97706"
  );
  const seen = new Set<string>();
  const sends: Promise<string>[] = [];
  for (const p of to) {
    const key = p.email.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    sends.push(send(p.email, `Bliss Rooms — 草稿合同 ${draft.contractCode} 超过 3 天还没送审批`, html, "DraftStale", draft.contractCode, "system-cron"));
  }
  return Promise.all(sends);
}

/** Cron auto-disabled a tenant's login because every contract they're on has been expired
 * past the grace period with no renewal — tells the tenant why, and how to get it back. */
export async function notifyTenantAccountDisabledExpired(tenant: { name: string; email: string }, contractCodes: string[]) {
  const html = wrap(
    "Account Disabled — Lease Expired",
    `<p>Hi ${tenant.name},</p>
     <p>Your lease (${contractCodes.join(", ")}) has expired and the grace period has passed, so your account login has been disabled.</p>
     <p>If you're renewing, or need more time, please contact Admin as soon as possible to have your account reactivated.</p>`,
    "#c0392b"
  );
  return send(
    tenant.email,
    "Bliss Rooms — Account Disabled (Lease Expired)",
    html,
    "AccountDisabledExpired",
    contractCodes[0] ?? "",
    "system-cron"
  );
}

/** Same event, to every ACTIVE Admin — so it's visible and reversible (via the Users page's
 * 启用/停用 toggle) if it was premature, e.g. a renewal that hasn't been entered yet. */
export async function notifyAdminsTenantDisabledExpired(tenant: { name: string; userCode: string }, contractCodes: string[]) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const link = `${APP_URL}/users`;
  const html = wrap(
    "Tenant Account Auto-Disabled — Lease Expired",
    `<p><b>${tenant.name}</b>'s account has been automatically disabled: every contract they're on (${contractCodes.join(", ")}) expired more than the grace period ago with no renewal on file.</p>
     <p>If this was a mistake (e.g. renewal not yet entered), you can re-enable the account on the Users page.</p>
     <p><a href="${link}" style="background:#c0392b;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Go to Users</a></p>`
  );
  return Promise.all(
    admins.map((a) =>
      send(a.email, `Bliss Rooms — ${tenant.name} Auto-Disabled (Lease Expired)`, html, "TenantDisabledExpired", tenant.userCode, "system-cron")
    )
  );
}

export async function notifyAdminsMoveOutNotice(
  contractCode: string,
  roomCode: string,
  tenantName: string,
  moveOutDate: string,
  triggeredBy: string
) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const link = `${APP_URL}/contracts/${contractCode}`;
  const html = wrap(
    "Tenant Won't Renew — Move-Out Notice",
    `<p><b>${tenantName}</b> (Contract <b>${contractCode}</b>, Room ${await roomRefLabel(roomCode)}) has given notice they will not be renewing and expect to move out on <b>${fmtDate(moveOutDate)}</b>.</p>
     <p>Please follow up to confirm and start re-marketing the room.</p>
     <p><a href="${link}" style="background:#7c3aed;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">View Contract</a></p>`
  );
  return Promise.all(
    admins.map((a) =>
      send(a.email, `Bliss Rooms — ${contractCode} Move-Out Notice`, html, "MoveOutNotice", contractCode, triggeredBy)
    )
  );
}

/** Best-effort local-to-international normalization for a Malaysian mobile number (the only
 * market this system serves) so a wa.me link actually opens the right chat — strips
 * formatting, and swaps a leading "0" for the "60" country code. Returns null when there's
 * nothing usable, since wa.me needs digits, not a guess. */
function toWhatsAppNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("0")) return "60" + digits.slice(1);
  if (digits.startsWith("60")) return digits;
  return digits;
}

export async function notifyAdminsRenewalRequested(
  contractCode: string,
  roomCode: string,
  tenantName: string,
  tenantPhone: string | null,
  months: number,
  triggeredBy: string
) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const link = `${APP_URL}/contracts/renewal`;
  const waNumber = toWhatsAppNumber(tenantPhone);
  const waText = encodeURIComponent(
    `Hi ${tenantName}, this is Bliss Rooms regarding your renewal request for ${contractCode} (${months} months). `
  );
  const waLink = waNumber ? `https://wa.me/${waNumber}?text=${waText}` : null;
  const html = wrap(
    "Tenant Requested Renewal",
    `<p><b>${tenantName}</b> (Contract <b>${contractCode}</b>, Room ${await roomRefLabel(roomCode)}) has requested to renew for <b>${months} months</b>.</p>
     <p>Please review and process on the 续约管理 (Renewal) page — the contract reserves your right to decline.</p>
     <p><a href="${link}" style="background:#7c3aed;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Go to Renewal Page</a>${
      waLink
        ? ` &nbsp; <a href="${waLink}" style="background:#25d366;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">WhatsApp Tenant</a>`
        : ""
    }</p>`
  );
  return Promise.all(
    admins.map((a) =>
      send(a.email, `Bliss Rooms — ${contractCode} Renewal Requested (${months} months)`, html, "RenewalRequested", contractCode, triggeredBy)
    )
  );
}

/** Admin manually confirms terminating a contract for rent arrears (deposit forfeited). */
export async function notifyTenantContractTerminated(
  tenant: { name: string; email: string },
  contractCode: string,
  triggeredBy: string
) {
  const html = wrap(
    "Contract Terminated",
    `<p>Hi ${tenant.name},</p>
     <p>Due to prolonged unpaid rent, your contract <b>${contractCode}</b> has been terminated, and the deposit has been forfeited as compensation for the outstanding amount/breach of contract.</p>
     <p>Please contact Admin as soon as possible to arrange your move-out.</p>`
  );
  return send(tenant.email, `Bliss Rooms — Contract Terminated (${contractCode})`, html, "ContractTerminated", contractCode, triggeredBy);
}

// --- 取消 + 没收 Booking (docs/RULES.md 第 5 条) ---------------------------------------------

/** The agreement's earnest-deposit clause number ("If the Tenant cancels the tenancy before moving
 * in, the Earnest Deposit shall be forfeited"), as printed on the tenancy agreement. */
const EARNEST_CLAUSE = TERMS.findIndex((t) => /cancels the tenancy before moving in/i.test(t)) + 1 || null;

const LETTER_SIGN_OFF = `<p>Yours faithfully,<br><b>${COMPANY.NAME}</b><br>Reg. No. ${COMPANY.REG_NO}<br>${COMPANY.ADDRESS}</p>`;

export interface ForfeitNotice {
  contractCode: string;
  roomCode: string;
  propertyAddress: string | null;
  tenantName: string;
  commencementDate: string | null;
  /** The day it was cancelled, YYYY-MM-DD or ISO. */
  cancelledOn: string;
  received: number;
  cancelledBills: number;
}

/** 取消 + 没收 Booking — formal notice to the tenant, who paid the booking: it's cancelled, the
 * money received is kept under the agreement's earnest-deposit clause, nothing more is owed
 * (Chloe 2 Dec 2026, 22C). Draft wording — Chloe to confirm before it goes live. */
export function bookingForfeitedTenantLetter(tenant: { name: string }, n: ForfeitNotice) {
  const day = fmtDate(n.cancelledOn);
  const bills = n.cancelledBills;
  return {
    subject: `Bliss Rooms — Notice of Booking Cancellation (${n.contractCode})`,
    html: wrap(
      "Notice of Booking Cancellation",
      `<p>Date: ${day}</p>
     <p>Dear ${esc(tenant.name)},</p>
     <p><b>RE: CANCELLATION OF TENANCY BOOKING — ROOM ${esc(n.roomCode)}${n.propertyAddress ? `, ${esc(n.propertyAddress)}` : ""}</b></p>
     <p>We refer to your booking of the above room under Contract No. <b>${esc(n.contractCode)}</b>${n.commencementDate ? `, with the tenancy due to commence on ${fmtDate(n.commencementDate)}` : ""}.</p>
     <p>As you have informed us that you will not proceed with the tenancy, we confirm that the booking was cancelled on <b>${day}</b>.</p>
     <p>Pursuant to ${EARNEST_CLAUSE ? `Clause ${EARNEST_CLAUSE} of the Terms of ` : ""}the Tenancy Agreement, where the Tenant cancels the tenancy before moving in, the Earnest Deposit shall be forfeited. Accordingly, the sum of <b>RM${n.received.toFixed(2)}</b> paid by you is forfeited and will not be refunded.</p>
     <p>The contract is now closed and no further payment is required from you${bills ? `; the ${bills} unpaid bill${bills === 1 ? "" : "s"} under this contract ${bills === 1 ? "has" : "have"} been cancelled` : ""}.</p>
     <p>Should you have any enquiries regarding this notice, please contact us at ${COMPANY.TEL} or ${COMPANY.EMAIL}.</p>
     ${LETTER_SIGN_OFF}`
    ),
  };
}

/** …and to the contract's Agent: the booking is cancelled, and where their commission stands. */
export function bookingForfeitedAgentLetter(
  agent: { name: string },
  n: ForfeitNotice,
  commission: { amount: number; typed: boolean; paid: boolean } | null
) {
  const day = fmtDate(n.cancelledOn);
  const comm = !commission
    ? "There is no agent commission for this contract."
    : commission.paid
      ? `Your commission of <b>RM${commission.amount.toFixed(2)}</b> for this contract has already been paid.`
      : `Your commission for this booking is <b>RM${commission.amount.toFixed(2)}</b>${commission.typed ? "" : " (half a month's rent: room + carpark)"}. It is now ready to be paid out.`;
  return {
    subject: `Bliss Rooms — Booking Cancelled (${n.contractCode})`,
    html: wrap(
      "Booking Cancelled",
      `<p>Date: ${day}</p>
     <p>Dear ${esc(agent.name)},</p>
     <p><b>RE: CANCELLATION OF BOOKING — CONTRACT ${esc(n.contractCode)}, ROOM ${esc(n.roomCode)}</b></p>
     <p>Please be informed that the tenant, ${esc(n.tenantName)}, has cancelled the above booking before moving in. The booking was cancelled on <b>${day}</b>, and the sum of RM${n.received.toFixed(2)} received has been forfeited under the Tenancy Agreement.</p>
     <p>${comm}</p>
     <p>Should you have any enquiries, please contact us at ${COMPANY.TEL} or ${COMPANY.EMAIL}.</p>
     ${LETTER_SIGN_OFF}`
    ),
  };
}

export async function notifyTenantBookingForfeited(tenant: { name: string; email: string }, n: ForfeitNotice, triggeredBy: string) {
  const { subject, html } = bookingForfeitedTenantLetter(tenant, n);
  return send(tenant.email, subject, html, "BookingForfeitedTenant", n.contractCode, triggeredBy);
}

export async function notifyAgentBookingForfeited(
  agent: { name: string; email: string },
  n: ForfeitNotice,
  commission: { amount: number; typed: boolean; paid: boolean } | null,
  triggeredBy: string
) {
  const { subject, html } = bookingForfeitedAgentLetter(agent, n, commission);
  return send(agent.email, subject, html, "BookingForfeitedAgent", n.contractCode, triggeredBy);
}

// --- 合同修改 (docs/RULES.md 第 14 条) ---------------------------------------------------------

export interface AmendmentMailInfo {
  amendmentCode: string;
  contractCode: string;
  roomCode: string;
  tenantName: string;
  title: string;
  details: string;
}
const nl2br = (s: string) => esc(s).replace(/\n/g, "<br>");

/** A new amendment for the tenant to read and sign (or ask about). */
export async function notifyTenantAmendmentSent(tenant: { name: string; email: string }, a: AmendmentMailInfo, lines: string[], triggeredBy: string) {
  const html = wrap(
    "Amendment to Your Tenancy Agreement",
    `<p>Hi ${esc(tenant.name)},</p>
     <p>There is an amendment to your tenancy agreement <b>${esc(a.contractCode)}</b> (${esc(await roomRefLabel(a.roomCode))}) for you to review and sign:</p>
     <p style="border-left:3px solid #0b5394;padding:6px 12px;background:#f2f6fb;"><b>${esc(a.title)}</b><br>${nl2br(a.details)}</p>
     ${lines.length ? `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
     <p>Nothing changes until you sign. If anything is unclear, tap <b>I have a question</b> on the same page and we'll get back to you.</p>
     <p><a href="${APP_URL}/my-tenancy" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Review &amp; Sign</a></p>`
  );
  return send(tenant.email, `Bliss Rooms — Amendment to Your Tenancy Agreement (${a.contractCode})`, html, "AmendmentSent", a.amendmentCode, triggeredBy);
}

/** Admin withdrew an amendment the tenant hadn't signed. */
export async function notifyTenantAmendmentCancelled(tenant: { name: string; email: string }, a: AmendmentMailInfo, triggeredBy: string) {
  const html = wrap(
    "Amendment Withdrawn",
    `<p>Hi ${esc(tenant.name)},</p>
     <p>The amendment <b>${esc(a.title)}</b> to your tenancy agreement ${esc(a.contractCode)} has been withdrawn — nothing changes and there is nothing for you to sign.</p>`
  );
  return send(tenant.email, `Bliss Rooms — Amendment Withdrawn (${a.contractCode})`, html, "AmendmentCancelled", a.amendmentCode, triggeredBy);
}

async function activeAdmins() {
  return prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
}

/** The tenant signed: what the system changed, and anything Admin still has to sort out. Staff email, in Chinese. */
export async function notifyAdminsAmendmentSigned(a: AmendmentMailInfo, signedAt: Date, done: string[], check: string[], triggeredBy: string) {
  const html = wrap(
    "租客已签合同修改",
    `<p>${esc(a.tenantName)}（${esc(a.contractCode)}，${esc(await roomRefLabel(a.roomCode))}）在 ${fmtDateTimeMY(signedAt)} 签了合同修改 <b>${esc(a.amendmentCode)}</b>：</p>
     <p style="border-left:3px solid #0f766e;padding:6px 12px;background:#f0fdfa;"><b>${esc(a.title)}</b></p>
     ${done.length ? `<p>系统已经做了：</p><ul>${done.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
     ${check.length ? `<p style="color:#c0392b;"><b>请自己处理：</b></p><ul>${check.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
     <p><a href="${APP_URL}/contracts/${encodeURIComponent(a.contractCode)}" style="background:#0f766e;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">打开合同</a></p>`,
    "#0f766e"
  );
  const admins = await activeAdmins();
  return Promise.all(admins.map((x) => send(x.email, `Bliss Rooms — ${a.contractCode} 租客已签合同修改 ${a.amendmentCode}`, html, "AmendmentSigned", a.amendmentCode, triggeredBy)));
}

/** The tenant asked about an amendment instead of signing. Staff email, in Chinese. */
export async function notifyAdminsAmendmentQuestion(a: AmendmentMailInfo, question: string, triggeredBy: string) {
  const html = wrap(
    "租客对合同修改有问题",
    `<p>${esc(a.tenantName)}（${esc(a.contractCode)}，${esc(await roomRefLabel(a.roomCode))}）对合同修改 <b>${esc(a.amendmentCode)}「${esc(a.title)}」</b>有问题：</p>
     <p style="border-left:3px solid #d97706;padding:6px 12px;background:#fffbeb;">${nl2br(question)}</p>
     <p>请联络租客回答。回答了，租客还是可以在系统里签；要改内容的话，先取消这份，再开一份新的。</p>
     <p><a href="${APP_URL}/contracts/${encodeURIComponent(a.contractCode)}" style="background:#d97706;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">打开合同</a></p>`,
    "#d97706"
  );
  const admins = await activeAdmins();
  return Promise.all(admins.map((x) => send(x.email, `Bliss Rooms — ${a.contractCode} 租客对合同修改有问题`, html, "AmendmentQuestion", a.amendmentCode, triggeredBy)));
}

/** An Agent self-registers — every ACTIVE Admin gets pinged to review and approve the account
 * before it can log in. */
export async function notifyAdminsAgentSignup(agent: { userCode: string; name: string; email: string }, triggeredBy: string) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, status: "ACTIVE" }, select: { name: true, email: true } });
  const link = `${APP_URL}/users`;
  const html = wrap(
    "New Agent Signup Pending Approval",
    `<p>${agent.name} (${agent.email}) just signed up as an Agent and is waiting for approval before they can log in.</p>
     <p><a href="${link}" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Review & Approve</a></p>`
  );
  return Promise.all(
    admins.map((a) => send(a.email, `Bliss Rooms — New Agent Signup: ${agent.name}`, html, "AgentSignup", agent.userCode, triggeredBy))
  );
}

/** Admin approves a pending Agent signup — the Agent gets told they can now log in. */
export async function notifyAgentApproved(agent: { userCode: string; name: string; email: string }, triggeredBy: string) {
  const html = wrap(
    "Account Approved",
    `<p>Hi ${agent.name},</p>
     <p>Your Agent account has been approved — you can now log in to Bliss Rooms.</p>
     <p><a href="${APP_URL}/login" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Log In</a></p>`
  );
  return send(agent.email, "Bliss Rooms — Your Agent Account Has Been Approved", html, "AgentApproved", agent.userCode, triggeredBy);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 会议记录: someone was given an issue to handle (谁处理) or to follow up (谁跟进). Staff email, in Chinese. */
export async function notifyMeetingIssue(
  person: { name: string; email: string },
  issue: { issueCode: string; title: string; detail: string | null; dueDate: string | null; owner: string | null; followUp: string | null },
  meeting: { meetingCode: string; title: string },
  as: "OWNER" | "FOLLOW_UP",
  triggeredBy: string
) {
  const role = as === "OWNER" ? "处理" : "跟进";
  const html = wrap(
    "会议事项",
    `<p>${esc(person.name)} 你好，</p>
     <p>在会议「${esc(meeting.title)}」里，你被安排<b>${role}</b>这件事：</p>
     <p style="border-left:3px solid #7c3aed;padding:6px 12px;background:#f6f3ff;"><b>${esc(issue.title)}</b>${issue.detail ? `<br><span style="color:#555;">${esc(issue.detail)}</span>` : ""}</p>
     <p>处理：${esc(issue.owner ?? "—")}　跟进：${esc(issue.followUp ?? "—")}${issue.dueDate ? `　期限：${fmtDate(issue.dueDate)}` : ""}</p>
     <p>做好之后，请在系统里把它标记为「已完成」。</p>
     <p><a href="${APP_URL}/meetings?tab=mine" style="background:#7c3aed;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">查看我的事项</a></p>`,
    "#7c3aed"
  );
  return send(person.email, `Bliss Rooms — 会议事项（${role}）：${issue.title}`, html, "MeetingIssue", issue.issueCode, triggeredBy);
}

// --- 待办 -----------------------------------------------------------------------------------------

const TODO_BTN = (href: string, label: string) =>
  `<p><a href="${APP_URL}${href}" style="background:#7c3aed;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">${label}</a></p>`;

/** Boss / Admin gave someone a to-do. Staff email, in Chinese. */
export async function notifyTodoAssigned(
  person: { name: string; email: string },
  todo: { todoCode: string; title: string; note: string | null; dueDate: string | null },
  givenBy: string
) {
  const html = wrap(
    "新待办",
    `<p>${esc(person.name)} 你好，</p>
     <p>${esc(givenBy)} 给你一项待办：</p>
     <p style="border-left:3px solid #7c3aed;padding:6px 12px;background:#f6f3ff;"><b>${esc(todo.title)}</b>${todo.note ? `<br><span style="color:#555;">${esc(todo.note)}</span>` : ""}</p>
     <p>${todo.dueDate ? `期限：<b>${longDateZh(todo.dueDate)}</b>` : "没有期限"}</p>
     <p>请先在系统里按「<b>受理</b>」，让 ${esc(givenBy)} 知道你收到了；做好之后再打勾。${todo.dueDate ? "到期那天早上还没打勾的话，系统会再寄 email 提醒你。" : ""}</p>
     ${TODO_BTN("/todos", "打开我的待办")}`,
    "#7c3aed"
  );
  return send(person.email, `Bliss Rooms — 新待办：${todo.title}`, html, "TodoAssigned", todo.todoCode, givenBy);
}

/** Several to-dos given to one person at a meeting (会议议程 → 派待办) — one email for all of them. */
export async function notifyMeetingTodos(
  person: { name: string; email: string },
  todos: { todoCode: string; title: string; dueDate: string | null }[],
  meeting: { meetingCode: string; title: string },
  givenBy: string
) {
  const items = todos
    .map((t) => `<li style="margin:4px 0;"><b>${esc(t.title)}</b> <span style="color:#555;">${t.dueDate ? `期限 ${longDateZh(t.dueDate)}` : "没有期限"}</span></li>`)
    .join("");
  const html = wrap(
    "会议派给你的待办",
    `<p>${esc(person.name)} 你好，</p>
     <p>${esc(givenBy)} 在会议「${esc(meeting.title)}」给你 ${todos.length} 项待办：</p>
     <ul style="margin:0;padding-left:20px;">${items}</ul>
     <p>请先在系统里按「<b>受理</b>」，让 ${esc(givenBy)} 知道你收到了；做好之后再打勾。</p>
     ${TODO_BTN("/todos", "打开我的待办")}`,
    "#7c3aed"
  );
  const subject = todos.length === 1 ? `Bliss Rooms — 新待办：${todos[0].title}` : `Bliss Rooms — 会议派给你 ${todos.length} 项待办`;
  return send(person.email, subject, html, "TodoAssigned", todos[0].todoCode, givenBy);
}

/** This month's 每月重复 to-dos, given out on the 1st (or when the repeat is made) — one email each. */
export async function notifyMonthlyTodos(person: { name: string; email: string }, todos: { todoCode: string; title: string; dueDate: string }[]) {
  const items = todos.map((t) => `<li style="margin:4px 0;"><b>${esc(t.title)}</b> <span style="color:#555;">期限 ${longDateZh(t.dueDate)}</span></li>`).join("");
  const html = wrap(
    "这个月的固定待办",
    `<p>${esc(person.name)} 你好，</p>
     <p>这个月要做的固定事项（每个月都会派）：</p>
     <ul style="margin:0;padding-left:20px;">${items}</ul>
     <p>做好之后请在系统里打勾。到期那天早上还没打勾，系统会再寄 email 提醒你。</p>
     ${TODO_BTN("/todos", "打开我的待办")}`,
    "#7c3aed"
  );
  const subject = todos.length === 1 ? `Bliss Rooms — 这个月的待办：${todos[0].title}` : `Bliss Rooms — 这个月的固定待办 ${todos.length} 项`;
  return send(person.email, subject, html, "TodoMonthly", todos[0].todoCode, "system");
}

/** The 8am email: what's due today or late, for one person. `key` stops a second send that day. */
export async function sendTodoDigest(person: { name: string; email: string }, d: Digest, key: string) {
  const li = (title: string, extra: string, color = "#555") => `<li style="margin:4px 0;"><b>${esc(title)}</b> <span style="color:${color};">${extra}</span></li>`;
  const block = (heading: string, color: string, items: string[]) =>
    items.length ? `<p style="margin:14px 0 4px;color:${color};font-weight:bold;">${heading}</p><ul style="margin:0;padding-left:20px;">${items.join("")}</ul>` : "";
  const late = d.overdue.length + d.issues.filter((i) => i.daysLate > 0).length + d.renewals.filter((r) => r.daysLate > 0).length;
  const html = wrap(
    "今天的待办",
    `<p>${esc(person.name)} 早安，</p>
     <p>这些事情今天到期，或者已经过了期限：</p>
     ${block(
       `已经过期（${d.overdue.length}）`,
       "#e11d48",
       d.overdue.map((t) => li(t.title, `— 迟了 ${t.daysLate} 天（期限 ${fmtDate(t.dueDate)}）${t.givenBy ? ` · ${esc(t.givenBy)} 给的` : ""}`, "#e11d48"))
     )}
     ${block(
       `今天到期（${d.dueToday.length}）`,
       "#b45309",
       d.dueToday.map((t) => li(t.title, t.givenBy ? `— ${esc(t.givenBy)} 给的` : ""))
     )}
     ${block(
       `会议事项（${d.issues.length}）`,
       "#7c3aed",
       d.issues.map((i) =>
         li(
           i.title,
           `— 你${i.as === "OWNER" ? "处理" : "跟进"} · 会议「${esc(i.meetingTitle)}」 · ${i.daysLate > 0 ? `迟了 ${i.daysLate} 天` : "今天到期"}`,
           i.daysLate > 0 ? "#e11d48" : "#555"
         )
       )
     )}
     ${block(
       `续约跟进（${d.renewals.length}）`,
       "#0f766e",
       d.renewals.map((r) =>
         li(`${r.code} · ${r.title}`, `— ${esc(r.statusLabel)} · ${r.daysLate > 0 ? `迟了 ${r.daysLate} 天` : "今天要跟进"}`, r.daysLate > 0 ? "#e11d48" : "#555")
       )
     )}
     <p style="margin-top:16px;">做好了就在系统里打勾，明天就不会再提醒。还没办法做的，可以在系统里改期限。${
       d.renewals.length ? "续约跟进：问了租客之后，在「续约管理」按「跟进」记下答复或下次跟进的日期。" : ""
     }</p>
     ${TODO_BTN("/todos", "打开我的待办")}${d.renewals.length ? ` ${TODO_BTN("/contracts/renewal", "打开续约管理")}` : ""}`,
    "#7c3aed"
  );
  const subject = `Bliss Rooms — 今天的待办：${d.total} 项${late ? `（${late} 项已过期）` : ""}`;
  return send(person.email, subject, html, "TodoDigest", key, "system");
}

/** Monday's email to the Boss: everyone's late to-dos and meeting items, one block per person. */
export async function sendTodoTeamWeekly(
  boss: { name: string; email: string },
  groups: { name: string; role: string; items: { title: string; dueDate: string; daysLate: number; kind: "TODO" | "MEETING" }[] }[],
  key: string
) {
  const ROLE: Record<string, string> = { BOSS: "Boss", ADMIN: "Admin", AGENT: "Agent", WORKER: "师傅" };
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const body = groups
    .map(
      (g) => `<p style="margin:14px 0 4px;font-weight:bold;">${esc(g.name)}（${ROLE[g.role] ?? g.role}）· ${g.items.length} 项</p>
       <ul style="margin:0;padding-left:20px;">${g.items
         .map(
           (i) =>
             `<li style="margin:4px 0;">${esc(i.title)} <span style="color:#e11d48;">— 迟了 ${i.daysLate} 天</span> <span style="color:#888;">（期限 ${fmtDate(i.dueDate)}）</span></li>`
         )
         .join("")}</ul>`
    )
    .join("");
  const html = wrap(
    "团队逾期待办",
    `<p>${esc(boss.name)} 早安，</p>
     <p>到今天为止，团队还有 <b>${total}</b> 项待办过了期限还没完成：</p>
     ${body}
     ${TODO_BTN("/todos?tab=team", "打开团队待办")}`,
    "#7c3aed"
  );
  return send(boss.email, `Bliss Rooms — 团队逾期待办：${total} 项`, html, "TodoTeamWeekly", key, "system");
}


// --- 报销 (docs/RULES.md 第 17 条) — staff emails, in Chinese ----------------------------------

export interface ClaimMailLine {
  claimCode: string;
  amount: number;
  /** What it was for: category · shop · unit. */
  what: string;
}

const claimList = (lines: ClaimMailLine[]) =>
  `<ul>${lines.map((l) => `<li><b>${esc(l.claimCode)}</b> · RM${l.amount.toFixed(2)} · ${esc(l.what)}</li>`).join("")}</ul>` +
  (lines.length > 1 ? `<p>合计 <b>RM${lines.reduce((s, l) => s + l.amount, 0).toFixed(2)}</b>（${lines.length} 笔）</p>` : "");

/** Someone submitted (or re-sent after 退回修改) claims: one email per approver for the whole batch. */
export async function notifyApproversClaimsSubmitted(
  approvers: { name: string; email: string }[],
  submitterName: string,
  lines: ClaimMailLine[],
  resubmitted: boolean,
  triggeredBy: string
) {
  const subject = resubmitted
    ? `Bliss Rooms — ${submitterName} 的报销改过了，要重新审批（${lines.length} 笔）`
    : `Bliss Rooms — ${submitterName} 提交了 ${lines.length} 笔报销，等你审批`;
  const intro = resubmitted ? `${esc(submitterName)} 的报销改过了（退回后改好，或已批准后改了金额），要重新审批：` : `${esc(submitterName)} 提交了报销：`;
  for (const a of approvers) {
    const html = wrap("报销等审批", `<p>${esc(a.name)} 你好，</p><p>${intro}</p>${claimList(lines)}${TODO_BTN("/claims", "去审批")}`, "#7c3aed");
    await send(a.email, subject, html, "ClaimSubmitted", lines[0]?.claimCode ?? "", triggeredBy);
  }
}

export type ClaimOutcome = "approved" | "returned" | "rejected" | "paid";

/** Tell the person the claim is for what happened to it. */
export async function notifyClaimOwner(
  person: { name: string; email: string },
  outcome: ClaimOutcome,
  lines: ClaimMailLine[],
  detail: { reason?: string; paidAt?: string; paidMethod?: string; voucher?: string },
  triggeredBy: string
) {
  const titles: Record<ClaimOutcome, string> = {
    approved: "报销已批准",
    returned: "报销退回修改",
    rejected: "报销被拒绝",
    paid: "报销已付款",
  };
  const body: Record<ClaimOutcome, string> = {
    approved: "下面的报销已经批准，等付款：",
    returned: "下面的报销被退回，请照原因改好后重新提交（编号不变）：",
    rejected: "下面的报销被拒绝：",
    paid: `下面的报销已经付给你${detail.paidAt ? `（${esc(detail.paidAt)}${detail.paidMethod ? `，${esc(detail.paidMethod)}` : ""}${detail.voucher ? `，付款单 ${esc(detail.voucher)}` : ""}）` : ""}：`,
  };
  const html = wrap(
    titles[outcome],
    `<p>${esc(person.name)} 你好，</p><p>${body[outcome]}</p>${claimList(lines)}${
      detail.reason ? `<p style="border-left:3px solid #c0392b;padding:6px 12px;background:#fdf2f2;">原因：${esc(detail.reason)}</p>` : ""
    }${TODO_BTN("/claims", "打开我的报销")}`,
    "#7c3aed"
  );
  return send(person.email, `Bliss Rooms — ${titles[outcome]}（${lines.map((l) => l.claimCode).join("、")}）`, html, `Claim_${outcome}`, lines[0]?.claimCode ?? "", triggeredBy);
}

// ── 采购 (docs/RULES.md 第 24 条) ────────────────────────────────────────────

export interface PurchaseMailInfo {
  purchaseCode: string;
  title: string;
  /** "RM500.00 · PXC-2503 · 家具电器" */
  what: string;
}

const purchaseLine = (p: PurchaseMailInfo) =>
  `<p style="border-left:3px solid #7c3aed;padding:6px 12px;background:#f6f3ff;"><b>${esc(p.purchaseCode)} ${esc(p.title)}</b><br><span style="color:#555;">${esc(p.what)}</span></p>`;

/** A purchase request is waiting for approval (new, or changed after 退回修改): every shareholder. */
export async function notifyApproversPurchaseRequested(
  approvers: { name: string; email: string }[],
  requesterName: string,
  p: PurchaseMailInfo,
  resubmitted: boolean,
  triggeredBy: string
) {
  const subject = `Bliss Rooms — ${requesterName} ${resubmitted ? "改好了采购申请" : "申请采购"}：${p.title}，等你审批`;
  for (const a of approvers) {
    const html = wrap("采购等审批", `<p>${esc(a.name)} 你好，</p><p>${esc(requesterName)} ${resubmitted ? "改好了这个采购申请，要重新审批" : "申请采购"}：</p>${purchaseLine(p)}${TODO_BTN("/purchases", "去审批")}`, "#7c3aed");
    await send(a.email, subject, html, "PurchaseRequested", p.purchaseCode, triggeredBy);
  }
}

export type PurchaseOutcome = "approved" | "returned" | "rejected";

/** Tell the person who asked what happened to their request. */
export async function notifyPurchaseRequester(
  person: { name: string; email: string },
  outcome: PurchaseOutcome,
  p: PurchaseMailInfo,
  reason: string | null,
  triggeredBy: string
) {
  const titles: Record<PurchaseOutcome, string> = { approved: "采购已批准", returned: "采购退回修改", rejected: "采购被拒绝" };
  const body: Record<PurchaseOutcome, string> = {
    approved: "下面的采购已经批准，可以买了。买了之后请在系统按「记录已买」，上传单据：",
    returned: "下面的采购申请被退回，请照原因改好后重新提交（编号不变）：",
    rejected: "下面的采购申请被拒绝：",
  };
  const html = wrap(
    titles[outcome],
    `<p>${esc(person.name)} 你好，</p><p>${body[outcome]}</p>${purchaseLine(p)}${
      reason ? `<p style="border-left:3px solid #c0392b;padding:6px 12px;background:#fdf2f2;">原因：${esc(reason)}</p>` : ""
    }${TODO_BTN("/purchases", "打开采购")}`,
    "#7c3aed"
  );
  return send(person.email, `Bliss Rooms — ${titles[outcome]}：${p.title}（${p.purchaseCode}）`, html, `Purchase_${outcome}`, p.purchaseCode, triggeredBy);
}

/** Bought for more than the approved budget: the shareholders hear about it. */
export async function notifyApproversPurchaseOverBudget(
  approvers: { name: string; email: string }[],
  buyerName: string,
  p: PurchaseMailInfo,
  budget: number,
  paid: number,
  triggeredBy: string
) {
  for (const a of approvers) {
    const html = wrap(
      "采购超出预算",
      `<p>${esc(a.name)} 你好，</p><p>${esc(buyerName)} 记录了已买，但是比批准的预算多：</p>${purchaseLine(p)}<p>预算 RM${budget.toFixed(2)} → 实付 <b style="color:#c0392b;">RM${paid.toFixed(2)}</b>（多 RM${(paid - budget).toFixed(2)}）</p>${TODO_BTN("/purchases", "打开采购")}`,
      "#c0392b"
    );
    await send(a.email, `Bliss Rooms — 采购超出预算：${p.title}（${p.purchaseCode}）`, html, "PurchaseOverBudget", p.purchaseCode, triggeredBy);
  }
}

/** 几个人住 (docs/RULES.md 第 22 条): ask a tenant once to say how many people live in their
 * room(s). relatedId lists the contract codes, so each contract is only ever asked once. */
export async function askTenantOccupants(tenant: { name: string; email: string }, rooms: { contractCode: string; roomRef: string }[], triggeredBy: string) {
  const list = rooms.map((r) => `<li>${r.roomRef}</li>`).join("");
  const html = wrap(
    "How Many People Live in Your Room?",
    `<p>Hi ${tenant.name},</p>
     <p>Please tell us how many people live in your room. The unit's electricity is sometimes shared by the number of people, so we need this to bill everyone fairly.</p>
     <ul>${list}</ul>
     <p>Log in and answer on your home page — it takes a few seconds. You only need to do this once.</p>
     <p><a href="${APP_URL}/my-home" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Answer Now</a></p>
     <p style="color:#555;">请登入系统，在首页填「这间房住几个人」，只需要填一次。</p>`
  );
  return send(tenant.email, "Bliss Rooms — How many people live in your room?", html, OCCUPANTS_ASK_LOG, rooms.map((r) => r.contractCode).join(","), triggeredBy);
}
export const OCCUPANTS_ASK_LOG = "OccupantsAsk";

// --- Agent 佣金 Receipt (docs/RULES.md 第 6 条) ------------------------------------------------

/** Commission paid out: one email per Receipt, with the link to view / print it. */
export async function notifyAgentCommissionPaid(
  agent: { name: string; email: string },
  r: { payoutCode: string; paidAt: string; total: number; count: number },
  triggeredBy: string
) {
  const html = wrap(
    "Commission Paid",
    `<p>Hi ${esc(agent.name)},</p>
     <p>Your commission has been paid: <b>RM${r.total.toFixed(2)}</b> for ${r.count} ${r.count === 1 ? "contract" : "contracts"}, paid on ${fmtDate(r.paidAt)}.</p>
     <p>Receipt <b>${esc(r.payoutCode)}</b> lists each contract. You can view, print or save it as PDF:</p>
     <p><a href="${APP_URL}/commission-receipts/${encodeURIComponent(r.payoutCode)}" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">View Receipt</a></p>`
  );
  return send(agent.email, `Bliss Rooms — Commission paid RM${r.total.toFixed(2)} (${r.payoutCode})`, html, "CommissionPaid", r.payoutCode, triggeredBy);
}

/** 维修工钱 (docs/RULES.md 第 31 条): the receipt came in higher than the quotation. It's still
 * recorded as the receipt says; every shareholder (isBossUser) is told by how much. */
export async function notifyBossesRepairOverQuote(
  r: { requestCode: string; roomCode: string; title: string; worker: string; quoteAmount: number; actualAmount: number },
  triggeredBy: string
) {
  const bosses = await prisma.user.findMany({ where: { ...BOSS_USERS_WHERE, status: "ACTIVE" }, select: { name: true, email: true } });
  const over = Math.round((r.actualAmount - r.quoteAmount) * 100) / 100;
  const html = wrap(
    "Repair Cost Over Quotation",
    `<p>The receipt for repair <b>${esc(r.requestCode)}</b> is <b style="color:#b91c1c;">RM${over.toFixed(2)} more</b> than the quotation.</p>
     <p>Room: <b>${esc(await roomRefLabel(r.roomCode))}</b><br/>Job: <b>${esc(r.title)}</b><br/>By: ${esc(r.worker || "-")}</p>
     <p>Quotation: RM${r.quoteAmount.toFixed(2)}<br/>Receipt (actual): <b>RM${r.actualAmount.toFixed(2)}</b></p>
     <p>The wage is recorded as the receipt says (RM${r.actualAmount.toFixed(2)}).</p>
     <p><a href="${APP_URL}/claims?tab=wages&job=${encodeURIComponent(r.requestCode)}" style="background:#0b5394;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Check it</a></p>`
  );
  return Promise.all(
    bosses.map((b) => send(b.email, `Bliss Rooms — ${r.requestCode} receipt RM${over.toFixed(2)} over quotation`, html, "RepairOverQuote", r.requestCode, triggeredBy))
  );
}
