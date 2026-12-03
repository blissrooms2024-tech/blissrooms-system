"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/LanguageProvider";
import { IconCheck, IconChevronRight } from "@/components/icons";
import { fmtDate, fmtMoney } from "@/lib/format";
import {
  COMPANY,
  RULES,
  ROLE_LABELS,
  contractStatusLabel,
  contractStatusTone,
  expenseCategoryLabelLocale,
  maintenanceStatusLabel,
  paymentTypeLabelLocale,
} from "@/lib/config";
import type { DashboardData } from "@/lib/dashboard";
import { dayGap, myClock, Pill } from "./ui";
import RoomRef, { UnitRef, useCodeText } from "@/components/RoomRef";
import { FOLLOW_UP_LABEL, type FollowUpStatus } from "@/lib/renewalFollowUp";

/**
 * 今日待办 — everything waiting on Boss / Admin, at the top of the home page.
 *
 * Each row says how many. Tapping a row opens its items right there; tapping it again closes it.
 * Every item links to where it gets handled, and the open row ends with a link to the page that
 * lists all of them. Rows with nothing in them are left out.
 */

type Bill = DashboardData["todo"]["bills"][number];

/** The rows, in the order they're shown. */
const KEYS = [
  "review",
  "approve",
  "overdue",
  "moveIns",
  "followUps",
  "expiring",
  "maintenance",
  "workOrders",
  "bills",
  "meters",
  "claimsReview",
  "claimsPay",
  "users",
  "meetings",
  "mine",
  "team",
] as const;
export type TodoKey = (typeof KEYS)[number];

/** How many there are of each. The bell at the top shows the total. */
export function todoCountsOf(data: DashboardData, isAdmin: boolean): Record<TodoKey, number> {
  const { todo, claims, rooms } = data;
  return {
    review: todo.pendingReview,
    approve: todo.pendingApprove,
    overdue: todo.overdueBills.count,
    moveIns: todo.moveIns.length,
    followUps: todo.renewalFollowUps.length,
    expiring: rooms.expiring.length,
    maintenance: todo.maintenanceCount,
    workOrders: todo.workOrders.length,
    bills: todo.bills.length,
    meters: todo.meterBilling.units.length,
    claimsReview: claims.pending.count,
    claimsPay: claims.toPay.count,
    users: isAdmin ? todo.pendingUsers : 0,
    meetings: todo.meetingIssues.count,
    mine: todo.todos.count,
    team: todo.todos.teamOverdue,
  };
}

/** Lets another part of the page (the 30 天内入住 tile) open a row. */
export const OPEN_TODO_EVENT = "open-today-todo";
/** Rows stay open when coming back to the page in the same tab, e.g. after approving a slip. */
const STORE = "today-todo-open";
const PEEK = RULES.TODO_PEEK;

interface Row {
  key: TodoKey;
  count: number;
  label: string;
  sub?: ReactNode;
  /** Red when something is waiting on us or already late; amber for what's coming up. */
  urgent: boolean;
  items: ReactNode[];
  more?: { href: string; label: string };
}

function Item({ href, main, sub, right }: { href: string; main: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <li>
      <Link href={href} className="-mx-1.5 flex items-center justify-between gap-3 rounded-xl px-1.5 py-2.5 text-sm hover:bg-white">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-gray-900">{main}</span>
          {sub && <span className="block truncate text-xs text-gray-500">{sub}</span>}
        </span>
        {right !== undefined && <span className="shrink-0 text-right text-xs">{right}</span>}
      </Link>
    </li>
  );
}

export default function TodayTodo({
  data,
  isAdmin,
  billLabel,
  onPay,
}: {
  data: DashboardData;
  isAdmin: boolean;
  billLabel: (b: Bill) => string;
  onPay: (b: Bill) => void;
}) {
  const { t, locale } = useLanguage();
  const [open, setOpen] = useState<TodoKey[]>([]);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(STORE) ?? "[]");
      const keys = Array.isArray(saved) ? saved.filter((k): k is TodoKey => (KEYS as readonly string[]).includes(k)) : [];
      // Storage can only be read after hydration, so this has to run as an effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (keys.length) setOpen(keys);
    } catch {
      // Blocked storage: every row just starts closed.
    }
    const onOpen = (e: Event) => {
      const key = (e as CustomEvent<TodoKey>).detail;
      setOpen((cur) => (cur.includes(key) ? cur : [...cur, key]));
    };
    window.addEventListener(OPEN_TODO_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_TODO_EVENT, onOpen);
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORE, JSON.stringify(open));
    } catch {
      // Fine — rows just won't stay open after leaving the page.
    }
  }, [open]);

  const toggle = (key: TodoKey) => setOpen((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));

  const { todo, claims, rooms, signing, today } = data;
  const counts = todoCountsOf(data, isAdmin);
  const total = KEYS.reduce((s, k) => s + counts[k], 0);

  const en = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const month = (p: string | null) => (p ? t(`${Number(p.slice(5, 7))}月`, p) : null);
  const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
  const relDay = (days: number) =>
    days === 0 ? t("今天", "today") : days === 1 ? t("明天", "tomorrow") : days > 0 ? t(`${days} 天后`, `in ${days} days`) : t(`已过 ${-days} 天`, `${-days} days ago`);
  const uploaded = (iso: string | null) => {
    if (!iso) return null;
    const { day, hm } = myClock(iso);
    const d = dayGap(day, today);
    return d <= 0 ? t(`今天 ${hm} 上传`, `uploaded ${hm} today`) : d === 1 ? t(`昨天 ${hm} 上传`, `uploaded yesterday`) : t(`${d} 天前上传`, `uploaded ${d} days ago`);
  };
  /** A to-do's date: red once it's late. */
  const due = (day: string | null) => {
    if (!day) return <span className="text-gray-400">{t("没有期限", "no date")}</span>;
    const d = dayGap(today, day);
    return d < 0 ? (
      <span className="font-medium text-rose-600">{t(`过期 ${-d} 天`, `${-d} days late`)}</span>
    ) : (
      <span className={d === 0 ? "font-medium text-amber-700" : "text-gray-500"}>{relDay(d)}</span>
    );
  };
  const money = (v: number) => <span className="font-semibold tabular-nums text-gray-900">{fmtMoney(v)}</span>;
  const who = (bold: string, name: string | null) => (
    <>
      <b className="font-semibold">{bold}</b> <span className="text-gray-600">{name}</span>
    </>
  );
  /** A room, with its Room code (PXC250305) when it has one. */
  const room = (roomCode: string, name: string | null) => (
    <>
      <b className="font-semibold">{roomCode}</b> <RoomRef roomCode={roomCode} /> <span className="text-gray-600">{name}</span>
    </>
  );
  const codeText = useCodeText();
  const late = (text: string) => <span className="text-rose-600">{text}</span>;

  // ---- Data for the rows ----
  const slipWait = todo.reviewSlips[0]?.uploadedAt ? dayGap(myClock(todo.reviewSlips[0].uploadedAt).day, today) : 0;
  const approving = signing.filter((c) => c.step === "APPROVE");
  const approveWait = Math.max(0, ...approving.map((c) => c.daysWaiting));
  const movedInUnchecked = todo.moveIns.filter((m) => m.daysUntil < 0).length;
  const renewing = rooms.expiring.filter((c) => c.state === "RENEW_REQUESTED").length;
  const followingUp = rooms.expiring.filter((c) => c.state === "FOLLOWING_UP").length;
  const undecided = rooms.expiring.filter((c) => c.state === "UNDECIDED").length;
  const followUps = todo.renewalFollowUps;
  const followUpsLate = followUps.filter((f) => f.daysLate > 0).length;
  const fuLabel = (s: string | null) => (s && s in FOLLOW_UP_LABEL ? FOLLOW_UP_LABEL[s as FollowUpStatus] : null);
  const repairs = todo.maintenance.flatMap((u) => u.items).sort((a, b) => b.daysOpen - a.daysOpen);
  const billsLate = todo.bills.filter((b) => b.overdue).length;
  const meterPeriod = todo.meterBilling.period;
  const meetings = todo.meetingIssues;
  const mine = todo.todos;

  const all: Row[] = [
    {
      key: "review",
      count: counts.review,
      label: t("张交易单等审核", en(counts.review, "payment slip to review", "payment slips to review")),
      sub: slipWait >= 1 ? t(`最久等了 ${slipWait} 天`, `oldest waiting ${slipWait} days`) : undefined,
      urgent: true,
      items: todo.reviewSlips.map((p) => (
        <Item
          key={p.code}
          href="/payments/review"
          main={room(p.roomCode, p.tenantName)}
          sub={join(paymentTypeLabelLocale(p.type, p.customLabel, locale), month(p.periodMonth))}
          right={
            <>
              <span className="block">{money(p.amount)}</span>
              <span className="block text-[11px] text-gray-400">{uploaded(p.uploadedAt)}</span>
            </>
          }
        />
      )),
      more: { href: "/payments/review", label: t("去审核", "Go to review") },
    },
    {
      key: "approve",
      count: counts.approve,
      label: t("份合同等批准", en(counts.approve, "contract to approve", "contracts to approve")),
      sub: approveWait >= 1 ? t(`最久等了 ${approveWait} 天`, `oldest waiting ${approveWait} days`) : undefined,
      urgent: true,
      items: approving.slice(0, PEEK).map((c) => (
        <Item
          key={c.contractCode}
          href={`/contracts/${c.contractCode}`}
          main={room(c.roomCode, c.tenantName)}
          sub={join(c.contractCode, c.agentName === COMPANY.NAME ? t("公司续约", "Company renewal") : c.agentName)}
          right={
            <span className={c.daysWaiting > 3 ? "font-medium text-rose-600" : "text-gray-400"}>
              {c.daysWaiting === 0 ? t("今天", "today") : t(`等了 ${c.daysWaiting} 天`, `${c.daysWaiting} days`)}
            </span>
          }
        />
      )),
      more: { href: "/contracts", label: t("去合同页", "Go to contracts") },
    },
    {
      key: "overdue",
      count: counts.overdue,
      label: t("笔租客账单已逾期", en(counts.overdue, "overdue tenant bill", "overdue tenant bills")),
      sub: t(`共 ${fmtMoney(todo.overdueBills.amount)}`, `${fmtMoney(todo.overdueBills.amount)} in all`),
      urgent: true,
      items: todo.overdueList.map((p) => (
        <Item
          key={p.code}
          href={`/contracts/${p.contractCode}`}
          main={room(p.roomCode, p.tenantName)}
          sub={join(paymentTypeLabelLocale(p.type, p.customLabel, locale), month(p.periodMonth), p.rejected && t("单据被拒", "slip rejected"))}
          right={
            <>
              <span className="block">{money(p.amount)}</span>
              <span className="block text-[11px] font-medium text-rose-600">{t(`逾期 ${p.daysLate} 天`, `${p.daysLate} days late`)}</span>
            </>
          }
        />
      )),
      more: { href: "/payments/outstanding?show=overdue", label: t("去未清账单", "Go to unpaid bills") },
    },
    {
      key: "moveIns",
      count: counts.moveIns,
      label: t("位租客 30 天内入住", en(counts.moveIns, "tenant moving in within 30 days", "tenants moving in within 30 days")),
      sub: movedInUnchecked
        ? late(t(`${movedInUnchecked} 位已经入住，还没做入住检查`, `${movedInUnchecked} moved in without a move-in check`))
        : t("还没做入住检查", "Move-in check not done yet"),
      urgent: movedInUnchecked > 0,
      items: todo.moveIns.slice(0, PEEK).map((m) => (
        <Item
          key={m.contractCode}
          href={`/contracts/${m.contractCode}`}
          main={room(m.roomCode, m.tenantName)}
          sub={
            <>
              {fmtDate(m.date)} · <span className={m.daysUntil < 0 ? "font-medium text-rose-600" : ""}>{relDay(m.daysUntil)}</span>
              {m.contactNumber ? ` · ${m.contactNumber}` : ""}
            </>
          }
          right={<Pill tone={contractStatusTone(m.status)}>{contractStatusLabel(m.status, locale)}</Pill>}
        />
      )),
      more: counts.moveIns > PEEK ? { href: "/contracts", label: t("去合同页", "Go to contracts") } : undefined,
    },
    {
      // 续约跟进 (docs/RULES.md 第 18 条): the day someone said they'd follow up has come.
      key: "followUps",
      count: counts.followUps,
      label: t("位租客今天要跟进续约", en(counts.followUps, "renewal follow-up due", "renewal follow-ups due")),
      sub: followUpsLate ? late(t(`${followUpsLate} 位已经过了日期`, `${followUpsLate} past the date`)) : undefined,
      urgent: followUpsLate > 0,
      items: followUps.slice(0, PEEK).map((f) => {
        const l = fuLabel(f.followUp.status);
        return (
          <Item
            key={f.contractCode}
            href={`/contracts/${f.contractCode}`}
            main={room(f.roomCode, f.tenantName)}
            sub={
              <>
                {f.followUp.status === "CONSIDERING"
                  ? t(`租客说 ${fmtDate(f.followUp.nextOn)} 回复`, `Replies by ${fmtDate(f.followUp.nextOn)}`)
                  : t(`跟进日 ${fmtDate(f.followUp.nextOn)}`, `Follow up on ${fmtDate(f.followUp.nextOn)}`)}
                {f.daysLate > 0 ? <> · {late(t(`迟了 ${f.daysLate} 天`, `${f.daysLate} days late`))}</> : ` · ${t("今天", "today")}`}
                {f.followUp.ownerName ? ` · ${t("负责人", "owner")} ${f.followUp.ownerName}` : ""}
              </>
            }
            right={l ? <Pill tone={l.tone}>{locale === "en" ? l.en : l.zh}</Pill> : undefined}
          />
        );
      }),
      more: isAdmin ? { href: "/contracts/renewal", label: t("去续约管理", "Go to renewals") } : undefined,
    },
    {
      key: "expiring",
      count: counts.expiring,
      label: t(
        `份合同 ${RULES.EXPIRING_SOON_DAYS} 天内到期`,
        en(counts.expiring, `contract ending within ${RULES.EXPIRING_SOON_DAYS} days`, `contracts ending within ${RULES.EXPIRING_SOON_DAYS} days`)
      ),
      sub: t(`${renewing} 要续约 · ${followingUp} 跟进中 · ${undecided} 未联系`, `${renewing} renewing · ${followingUp} following up · ${undecided} not contacted`),
      urgent: false,
      items: rooms.expiring.slice(0, PEEK).map((c) => (
        <Item
          key={c.contractCode}
          href={`/contracts/${c.contractCode}`}
          main={room(c.roomCode, c.tenantName)}
          sub={`${fmtDate(c.expiredDate)} · ${relDay(c.daysLeft)}`}
          right={(() => {
            // The newest follow-up's own words (等回复, 公司不续 …); otherwise where it stands.
            const l = fuLabel(c.followUpStatus);
            if (l) return <Pill tone={l.tone}>{locale === "en" ? l.en : l.zh}</Pill>;
            return (
              <Pill tone={c.state === "RENEW_REQUESTED" ? "teal" : c.state === "MOVING_OUT" ? "gray" : "amber"}>
                {c.state === "RENEW_REQUESTED" ? t("要续约", "Renewing") : c.state === "MOVING_OUT" ? t("要搬走", "Moving out") : t("未联系", "Not contacted")}
              </Pill>
            );
          })()}
        />
      )),
      more: isAdmin ? { href: "/contracts/renewal", label: t("去续约管理", "Go to renewals") } : { href: "/contracts", label: t("去合同页", "Go to contracts") },
    },
    {
      key: "maintenance",
      count: counts.maintenance,
      label: t("单报修未完成", en(counts.maintenance, "repair not finished", "repairs not finished")),
      sub: repairs[0]?.daysOpen ? t(`最久的开了 ${repairs[0].daysOpen} 天`, `oldest open ${repairs[0].daysOpen} days`) : undefined,
      urgent: false,
      items: repairs.slice(0, PEEK).map((m) => (
        <Item
          key={m.requestCode}
          href="/maintenance"
          main={
            <>
              <b className="font-semibold">{m.roomCode}</b> <RoomRef roomCode={m.roomCode} /> {m.title}
            </>
          }
          sub={join(m.requestCode, m.assignedTo ?? t("还没指派", "unassigned"))}
          right={
            <>
              <Pill tone={m.status === "PENDING_REVIEW" ? "blue" : m.status === "SUBMITTED" ? "amber" : "gray"}>{maintenanceStatusLabel(m.status, locale)}</Pill>
              <span className={`mt-0.5 block text-[11px] ${m.daysOpen > 7 ? "font-medium text-rose-600" : "text-gray-400"}`}>
                {t(`开了 ${m.daysOpen} 天`, `${m.daysOpen} days open`)}
              </span>
            </>
          }
        />
      )),
      more: { href: "/maintenance", label: t("去报修页", "Go to repairs") },
    },
    {
      // 维修工单 reminders (docs/RULES.md 第 20 条): past the urgency time limit, or 7 days after closing.
      key: "workOrders",
      count: counts.workOrders,
      label: t("张维修工单要跟进", en(counts.workOrders, "work order to chase", "work orders to chase")),
      sub: t("超过时限还没派工，或结案满 7 天要问 tenant", "Past the time limit, or 7 days after closing"),
      urgent: todo.workOrders.some((w) => w.overdue),
      items: todo.workOrders.slice(0, PEEK).map((w) => (
        <Item
          key={w.code}
          href={`/work-orders/${w.code}`}
          main={
            <>
              <b className="font-semibold">{w.roomRef}</b> {w.problem}
            </>
          }
          sub={join(w.code, w.assigneeName)}
          right={<Pill tone={w.overdue ? "rose" : "amber"}>{w.overdue ? t("逾期", "Overdue") : t("7 天跟进", "Follow up")}</Pill>}
        />
      )),
      more: { href: "/work-orders", label: t("去维修工单", "Go to work orders") },
    },
    {
      key: "bills",
      count: counts.bills,
      label: t("张账单 7 天内要付", en(counts.bills, "bill to pay within 7 days", "bills to pay within 7 days")),
      sub: billsLate ? late(t(`${billsLate} 张已经过了期限`, `${billsLate} past due`)) : t("水电费、屋主租金", "Utilities and owner rent"),
      urgent: billsLate > 0,
      items: todo.bills.map((b) => (
        <li key={`${b.kind}-${b.id}-${b.period}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <Link href={`/units/${b.propertyCode}`} className="min-w-0">
            <b className="font-semibold">{b.propertyCode}</b> <UnitRef propertyCode={b.propertyCode} /> {billLabel(b)}
            <span className="block truncate text-xs text-gray-500">{join(b.provider, b.accountNo, b.amount !== null ? fmtMoney(b.amount) : null)}</span>
            <span className={`block text-xs ${b.overdue ? "font-medium text-rose-600" : "text-amber-700"}`}>
              {fmtDate(b.dueDate)} {b.overdue ? t(`逾期 ${-b.daysLeft} 天`, `${-b.daysLeft} days overdue`) : `· ${relDay(b.daysLeft)}`}
            </span>
          </Link>
          <button
            type="button"
            onClick={() => onPay(b)}
            className="flex shrink-0 items-center gap-1 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-brand shadow-sm hover:bg-brand-light"
          >
            <IconCheck size={15} />
            {t("已付", "Paid")}
          </button>
        </li>
      )),
    },
    {
      key: "meters",
      count: counts.meters,
      label: t(`个单位 ${Number(meterPeriod.slice(5))}月还没抄表开单`, en(counts.meters, `unit's meters not billed for ${meterPeriod}`, `units' meters not billed for ${meterPeriod}`)),
      sub: todo.meterBilling.units.map((u) => codeText.unit(u.propertyCode) || u.propertyCode).join(locale === "en" ? ", " : "、"),
      urgent: false,
      items: todo.meterBilling.units.slice(0, PEEK).map((u) => (
        <Item
          key={u.propertyCode}
          href={`/utilities/${u.propertyCode}?period=${meterPeriod}`}
          main={
            <>
              <b className="font-semibold">{u.propertyCode}</b> <UnitRef propertyCode={u.propertyCode} /> <span className="text-gray-600">{u.name}</span>
            </>
          }
          right={<span className="font-medium text-brand">{t("去开单", "Bill it")}</span>}
        />
      )),
      more: counts.meters > PEEK ? { href: `/utilities?period=${meterPeriod}`, label: t("去抄表开单", "Go to meter billing") } : undefined,
    },
    {
      key: "claimsReview",
      count: counts.claimsReview,
      label: t("张报销等审批", en(counts.claimsReview, "expense claim to review", "expense claims to review")),
      sub: t(`共 ${fmtMoney(claims.pending.amount)}`, `${fmtMoney(claims.pending.amount)} in all`),
      urgent: false,
      items: claims.pendingList.map((c) => (
        <Item
          key={c.code}
          href="/claims"
          main={who(c.by, expenseCategoryLabelLocale(c.category, c.customLabel, locale))}
          sub={join(c.merchant, fmtDate(c.expenseDate))}
          right={money(c.amount)}
        />
      )),
      more: { href: "/claims", label: t("去报销页", "Go to claims") },
    },
    {
      key: "claimsPay",
      count: counts.claimsPay,
      label: t("张报销批准了，等付款", en(counts.claimsPay, "approved claim to pay out", "approved claims to pay out")),
      sub: t(`共 ${fmtMoney(claims.toPay.amount)}`, `${fmtMoney(claims.toPay.amount)} in all`),
      urgent: false,
      items: claims.toPayList.map((c) => (
        <Item
          key={c.code}
          href="/claims"
          main={who(c.by, expenseCategoryLabelLocale(c.category, c.customLabel, locale))}
          sub={join(c.merchant, fmtDate(c.expenseDate))}
          right={money(c.amount)}
        />
      )),
      more: { href: "/claims", label: t("去报销页", "Go to claims") },
    },
    {
      key: "users",
      count: counts.users,
      label: t("个新用户等激活", en(counts.users, "new user to activate", "new users to activate")),
      urgent: false,
      items: todo.pendingUserList.map((u) => (
        <Item
          key={u.userCode}
          href={`/users/${u.userCode}`}
          main={who(u.name, ROLE_LABELS[u.role] ?? u.role)}
          sub={join(u.phone, t(`${fmtDate(u.createdAt)} 注册`, `signed up ${fmtDate(u.createdAt)}`))}
        />
      )),
      more: { href: "/users", label: t("去用户页", "Go to users") },
    },
    {
      key: "meetings",
      count: counts.meetings,
      label: t("项会议事项要跟进", en(counts.meetings, "meeting item to follow up", "meeting items to follow up")),
      sub: meetings.overdue ? late(t(`${meetings.overdue} 项逾期`, `${meetings.overdue} overdue`)) : undefined,
      urgent: meetings.overdue > 0,
      items: meetings.items.map((i) => (
        <Item
          key={i.code}
          href={`/meetings/${i.meetingCode}`}
          main={i.title}
          sub={join(i.mine ? t("我负责", "I handle it") : t("我跟进", "I follow up"), i.meetingTitle)}
          right={due(i.dueDate)}
        />
      )),
      more: { href: "/meetings?tab=mine", label: t("去会议记录", "Go to meetings") },
    },
    {
      key: "mine",
      count: counts.mine,
      label: t("项我的待办", en(counts.mine, "to-do on my list", "to-dos on my list")),
      sub: mine.overdue ? late(t(`${mine.overdue} 项过期`, `${mine.overdue} late`)) : undefined,
      urgent: mine.overdue > 0,
      items: mine.mine.map((x) => (
        <Item key={x.code} href="/todos" main={x.title} sub={x.givenBy ? t(`${x.givenBy} 交代的`, `from ${x.givenBy}`) : undefined} right={due(x.dueDate)} />
      )),
      more: { href: "/todos", label: t("去待办页", "Go to to-dos") },
    },
    {
      key: "team",
      count: counts.team,
      label: t("项同事的待办过了期限", en(counts.team, "team to-do past its date", "team to-dos past their date")),
      urgent: true,
      items: mine.teamLate.map((x) => <Item key={x.code} href="/todos?tab=team" main={x.title} sub={x.owner} right={due(x.dueDate)} />),
      more: { href: "/todos?tab=team", label: t("去同事的待办", "Go to team to-dos") },
    },
  ];
  const rows = all.filter((r) => r.count > 0);

  return (
    <section
      id="todo"
      aria-labelledby="todo-title"
      className="scroll-mt-20 rounded-[20px] bg-white p-4 shadow-[0_1px_2px_rgba(30,27,46,0.04),0_12px_28px_-18px_rgba(76,29,149,0.22)] sm:p-5"
    >
      <div className="mb-3 flex min-h-6 items-center justify-between gap-2">
        <h2 id="todo-title" className="text-[15px] font-semibold text-gray-900">
          {t("今日待办", "Today's to-do")}
          {total > 0 && <span className="text-gray-500"> · {total}</span>}
        </h2>
        {open.some((k) => counts[k] > 0) && (
          <button type="button" onClick={() => setOpen([])} className="shrink-0 rounded-lg px-1.5 py-1 text-xs font-medium text-brand hover:bg-brand-light">
            {t("全部收起", "Close all")}
          </button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="flex items-center justify-center gap-2 rounded-2xl bg-gray-50 py-5 text-sm text-gray-500">
          <IconCheck size={18} className="text-teal-600" />
          {t("全部处理完了，今天没有待办", "All done — nothing waiting today")}
        </p>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2 md:items-start">
          {rows.map((r) => {
            const isOpen = open.includes(r.key);
            const left = r.count - r.items.length;
            return (
              <li
                key={r.key}
                id={`todo-${r.key}`}
                className={`scroll-mt-24 rounded-2xl border-l-4 bg-gray-50 ${r.urgent ? "border-rose-500" : "border-amber-400"}`}
              >
                <button
                  type="button"
                  onClick={() => toggle(r.key)}
                  aria-expanded={isOpen}
                  aria-controls={`todo-${r.key}-items`}
                  className="flex min-h-[52px] w-full items-center gap-3 rounded-r-2xl px-3 py-2 text-left hover:bg-gray-100"
                >
                  <span className={`min-w-[2ch] text-center text-[22px] font-bold leading-none tabular-nums ${r.urgent ? "text-rose-600" : "text-amber-600"}`}>
                    {r.count}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-gray-800">{r.label}</span>
                    {r.sub && <span className="block truncate text-xs text-gray-500">{r.sub}</span>}
                  </span>
                  <IconChevronRight
                    size={18}
                    className={`shrink-0 text-gray-400 transition-transform duration-200 motion-reduce:transition-none ${isOpen ? "-rotate-90" : "rotate-90"}`}
                  />
                </button>
                {isOpen && (
                  <div id={`todo-${r.key}-items`} className="border-t border-gray-200/70 px-3 pb-1">
                    <ul className="divide-y divide-gray-200/70">{r.items}</ul>
                    {r.more && (
                      <Link
                        href={r.more.href}
                        className="-mx-1.5 mb-1 flex items-center justify-center gap-0.5 rounded-xl py-2.5 text-xs font-medium text-brand hover:bg-white"
                      >
                        {r.more.label}
                        {left > 0 && t(`（还有 ${left} 项）`, ` (${left} more)`)}
                        <IconChevronRight size={14} />
                      </Link>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
