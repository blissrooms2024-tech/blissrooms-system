/**
 * 续约跟进 (docs/RULES.md 第 18 条): what the team hears back when they ask a tenant whether they
 * will renew, where each contract stands, and when someone has to follow up again.
 *
 * Pure functions only — the 续约管理 page, the contract page, the home page's 今日待办, the
 * morning email and the Agents' 空房 list all read from here, so they always agree.
 */
import { RULES } from "./config";
import { addDays, daysBetween } from "./todoText";

/** The answers a follow-up can record (Chloe 2/12/2026). */
export const FOLLOW_UP_STATUSES = ["WAITING", "CONSIDERING", "RENEWING", "NOT_RENEWING", "COMPANY_NOT_RENEWING", "UNREACHABLE"] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

/** Still waiting on the tenant: these need a next follow-up day, and remind the 负责人 on it. */
export const OPEN_STATUSES: readonly FollowUpStatus[] = ["WAITING", "CONSIDERING", "UNREACHABLE"];
export const isFollowUpStatus = (s: string): s is FollowUpStatus => (FOLLOW_UP_STATUSES as readonly string[]).includes(s);
export const isOpenStatus = (s: string) => (OPEN_STATUSES as readonly string[]).includes(s);

/** How the tenant was reached. SYSTEM = the tenant answered in the system themself (「我要续约」 or
 * the move-out notice), recorded automatically. */
export const FOLLOW_UP_METHODS = ["WHATSAPP", "CALL", "MEET", "OTHER", "SYSTEM"] as const;
export type FollowUpMethod = (typeof FOLLOW_UP_METHODS)[number];
export const isFollowUpMethod = (s: string): s is FollowUpMethod => (FOLLOW_UP_METHODS as readonly string[]).includes(s);

/** After a WhatsApp nobody has answered yet, ask again this many days later (the form's default). */
export const NEXT_FOLLOW_UP_DAYS = 3;
export const defaultNextOn = (today: string) => addDays(today, NEXT_FOLLOW_UP_DAYS);

type Tone = "amber" | "blue" | "teal" | "gray" | "rose";
export const FOLLOW_UP_LABEL: Record<FollowUpStatus, { zh: string; en: string; tone: Tone }> = {
  WAITING: { zh: "等回复", en: "Waiting for reply", tone: "amber" },
  CONSIDERING: { zh: "考虑中", en: "Considering", tone: "blue" },
  RENEWING: { zh: "要续约", en: "Renewing", tone: "teal" },
  NOT_RENEWING: { zh: "不续约", en: "Not renewing", tone: "gray" },
  COMPANY_NOT_RENEWING: { zh: "公司不续", en: "We won't renew", tone: "gray" },
  UNREACHABLE: { zh: "联系不到", en: "Can't reach", tone: "rose" },
};
export const METHOD_LABEL: Record<FollowUpMethod, { zh: string; en: string }> = {
  WHATSAPP: { zh: "WhatsApp", en: "WhatsApp" },
  CALL: { zh: "电话", en: "Call" },
  MEET: { zh: "见面", en: "In person" },
  OTHER: { zh: "其他", en: "Other" },
  SYSTEM: { zh: "租客在系统登记", en: "Tenant, in the system" },
};

/**
 * Where a renewal stands:
 * - RENEW_REQUESTED 要续约 — the tenant will renew (or a renewal contract is already open)
 * - MOVING_OUT 不续约 / 公司不续 / 要搬走 — the room will free up
 * - FOLLOWING_UP 跟进中 — asked, still waiting for an answer
 * - UNDECIDED 未联系 — nothing recorded yet
 */
export type RenewalState = "RENEW_REQUESTED" | "MOVING_OUT" | "FOLLOWING_UP" | "UNDECIDED";

export const stateOfStatus = (s: string): RenewalState =>
  s === "RENEWING" ? "RENEW_REQUESTED" : s === "NOT_RENEWING" || s === "COMPANY_NOT_RENEWING" ? "MOVING_OUT" : "FOLLOWING_UP";

/**
 * The newest follow-up decides (the tenant's own 「我要续约」 / move-out notice are recorded as
 * follow-ups too, so the newest word always wins). With none recorded yet — e.g. a tenant who
 * answered in the system before follow-ups existed — the contract's own fields decide.
 */
export function renewalState(
  c: { renewalRequestedAt?: string | Date | null; moveOutNoticeDate?: string | Date | null; renewalOpened?: boolean },
  latest: { status: string } | null
): RenewalState {
  if (c.renewalOpened) return "RENEW_REQUESTED";
  if (latest) return stateOfStatus(latest.status);
  return c.renewalRequestedAt ? "RENEW_REQUESTED" : c.moveOutNoticeDate ? "MOVING_OUT" : "UNDECIDED";
}

/** Due today or late: the 负责人 gets it in 今日待办 and in the morning email. Only the newest
 * follow-up counts, and only while it is still waiting on the tenant. */
export function followUpDue(latest: { status: string; nextOn: string | null } | null, today: string): { daysLate: number } | null {
  if (!latest || !isOpenStatus(latest.status) || !latest.nextOn) return null;
  const late = daysBetween(latest.nextOn, today);
  return late >= 0 ? { daysLate: late } : null;
}

/**
 * On the 续约管理 list: 60 days before expiry up to 10 days after (第 7、12 条), plus any contract
 * someone has already followed up on. Past those 10 days it stays only while still waiting for the
 * tenant's answer, or while they want to renew and the new contract isn't open yet — it leaves the
 * list once there is a result (Chloe 2/12/2026).
 */
export function showOnRenewalList(c: { expiredDate: string | null }, state: RenewalState, hasFollowUp: boolean, today: string): boolean {
  if (!c.expiredDate) return state !== "UNDECIDED";
  const left = daysBetween(today, c.expiredDate);
  if (left < -RULES.RENEWAL_LIST_HIDE_AFTER_DAYS) return state === "FOLLOWING_UP" || state === "RENEW_REQUESTED";
  return left <= RULES.EXPIRING_SOON_DAYS || hasFollowUp || state === "RENEW_REQUESTED";
}

/**
 * The Agents' 空房 list shows a let room as 快到期 when it may free up: inside the 60 days unless
 * the tenant is renewing, and earlier than that once the tenant (or the company) has said they
 * won't renew. Past expiry the daily job has already put the room back as vacant.
 */
export function agentSeesExpiring(expiredDate: string, state: RenewalState, today: string): boolean {
  const left = daysBetween(today, expiredDate);
  if (left < 0 || state === "RENEW_REQUESTED") return false;
  return state === "MOVING_OUT" || left <= RULES.EXPIRING_SOON_DAYS;
}

/**
 * The 楼盘 page's 快到期 mark for Boss / Admin (docs/RULES.md 第 7 条): the contract ends within
 * RULES.EXPIRING_SOON_DAYS (today is day 0) and its renewal contract isn't open yet — the same
 * contracts the dashboard lists as 60 天内到期.
 */
export function staffSeesExpiring(expiredDate: string, renewalOpened: boolean, today: string): boolean {
  const left = daysBetween(today, expiredDate);
  return !renewalOpened && left >= 0 && left <= RULES.EXPIRING_SOON_DAYS;
}

export interface FollowUpInput {
  status: string;
  method?: string | null;
  /** YYYY-MM-DD, Malaysian day. */
  contactedOn?: string | null;
  nextOn?: string | null;
  months?: number | null;
  note?: string | null;
}

type Msg = { zh: string; en: string };

/** What's wrong with a follow-up before it is saved (null = fine). Days are Malaysian days. */
export function followUpError(d: FollowUpInput, today: string): Msg | null {
  if (!isFollowUpStatus(d.status)) return { zh: "请选结果", en: "Pick what the tenant said" };
  if (d.method && !isFollowUpMethod(d.method)) return { zh: "联系方式不对", en: "Unknown contact method" };
  if (d.contactedOn && d.contactedOn > today) return { zh: "联系日期不能是还没到的日子", en: "The contact date can't be in the future" };
  if (isOpenStatus(d.status)) {
    if (!d.nextOn) {
      return d.status === "CONSIDERING"
        ? { zh: "请填租客说几号回复", en: "Fill in when the tenant said they'd reply" }
        : { zh: "请填下次跟进的日期", en: "Fill in when to follow up next" };
    }
    if (d.nextOn < today) return { zh: "下次跟进的日期不能是过去的日子", en: "The next follow-up can't be in the past" };
  }
  if (d.months != null && (!Number.isInteger(d.months) || d.months < 1 || d.months > 60)) {
    return { zh: "续约月数要 1 到 60", en: "Renewal months must be 1 to 60" };
  }
  return null;
}

/** Saved anyway, but worth a second look: the next follow-up lands after the lease has ended. */
export function followUpWarning(d: Pick<FollowUpInput, "status" | "nextOn">, expiredDate: string | null): Msg | null {
  if (!isOpenStatus(d.status) || !d.nextOn || !expiredDate || d.nextOn <= expiredDate) return null;
  return {
    zh: "下次跟进的日期在合约到期之后，到期了还没答复，房间会不会空着？",
    en: "The next follow-up is after the lease ends — will the room sit empty if there's no answer by then?",
  };
}
