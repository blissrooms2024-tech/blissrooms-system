"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useLanguage } from "./LanguageProvider";

/**
 * Tour guide for Agents.
 *  - 新手导览 (welcome tour): the first time an Agent logs in, a short walk through the menu —
 *    where each thing is and what it's for. Can be replayed any time from the menu.
 *  - 页面介绍 (page guide): the first time an Agent opens a page that has one, a few cards
 *    explaining what that page does. The round "?" button replays the current page's guide.
 *
 * A step can point at an element marked with data-tour="…" — it's spotlighted and the card sits
 * next to it. If none of the step's targets is visible (e.g. a sidebar link on a phone), the card
 * just shows in the middle of the screen.
 */

export interface TourStep {
  /** data-tour values to spotlight, first visible one wins. */
  targets?: string[];
  zh: [string, string];
  en: [string, string];
}

const WELCOME: TourStep[] = [
  {
    zh: ["欢迎加入 Bliss Rooms 👋", "这个系统帮你：找空房、开合同、跟进租客、看佣金。花 1 分钟，带你走一圈。"],
    en: ["Welcome to Bliss Rooms 👋", "This system helps you find vacant rooms, open contracts, follow up tenants and track your commission. Here's a 1-minute tour."],
  },
  {
    targets: ["nav-/agent-dashboard"],
    zh: ["首页 · 我的总览", "你的成交合同、本月新增、佣金已发/待发，还有 Top Sales 排行榜。点数字可以看详细报告。"],
    en: ["Home · My Overview", "Your deals, this month's new contracts, commission paid/pending and the Top Sales leaderboard. Tap a number for the full report."],
  },
  {
    targets: ["nav-/rooms"],
    zh: ["空房", "全部可以出租的房间 + 快到期的房间。客户问房，就来这里找房间、看照片和租金。"],
    en: ["Vacant Rooms", "Every room you can rent out, plus rooms ending soon. When a client asks, find the room, photos and rent here."],
  },
  {
    targets: ["nav-/contracts"],
    zh: [
      "合同",
      "开新合同和跟进合同进度。开合同步骤：选房间 → 选租客 → 填入住日 → 押金系统自动计算 → 上传 Booking 收据 → 建立。",
    ],
    en: [
      "Contracts",
      "Open new contracts and follow their progress. Steps: pick room → pick tenant → move-in date → deposits worked out for you → upload booking receipt → create.",
    ],
  },
  {
    targets: ["nav-/agent-tenants", "nav-more"],
    zh: ["Tenant 进度", "还没完成的租客：签名、IC、Move-in、押金有没有收齐。每天看一下，提醒租客完成。（手机在「更多」里面）"],
    en: ["Tenant Progress", "Tenants who haven't finished: signature, IC, move-in, deposit. Check it daily and remind them. (On phone it's under \"More\".)"],
  },
  {
    targets: ["nav-/agent-commission"],
    zh: ["佣金 & Payslip", "租客入住 + 押金收齐后，佣金就会变成「待发」。发了之后可以在这里看和打印 Payslip。"],
    en: ["Commission & Payslip", "Once the tenant has moved in and the deposit is fully paid, commission turns \"Pending\". After it's paid you can view and print the payslip here."],
  },
  {
    targets: ["nav-/todos", "nav-more"],
    zh: ["待办 & 会议记录", "公司分配给你的工作，和每次会议的记录，都在这里。"],
    en: ["To-dos & Meetings", "Work assigned to you and the notes from each meeting."],
  },
  {
    targets: ["tour-help"],
    zh: ["不懂就按 ?", "每一页右下角的 ? 按钮，会介绍这一页可以做什么。想再看一次这个导览，在菜单按「📖 新手导览」。"],
    en: ["Stuck? Tap ?", "The ? button at the bottom right of every page explains what that page does. To replay this tour, tap \"📖 Tour\" in the menu."],
  },
];

const PAGE_GUIDES: TourGuides = [
  {
    key: "contracts-new",
    match: (p) => p === "/contracts/new",
    steps: [
      {
        targets: ["contract-room"],
        zh: ["① 选房间和租客", "先选楼盘 → 单位 → 空房。再搜租客 (IC / 姓名 / Email)；找不到就按「创建新租客资料」。"],
        en: ["① Room & tenant", "Pick condo → unit → vacant room. Then search the tenant (IC / name / email); if not found, tap \"create a new tenant profile\"."],
      },
      {
        targets: ["contract-dates"],
        zh: ["② 填入住日和租约开始日", "租约开始日请自己选（不会跟入住日自动变）；租期 12 个月；到期日自动计算，一定到月尾。"],
        en: ["② Move-in & tenancy start", "Pick the tenancy start yourself (it doesn't follow move-in); the 12-month tenure and expiry (always a month end) are filled in for you."],
      },
      {
        targets: ["contract-money"],
        zh: [
          "③ 租金 & 押金",
          "房租从房间资料带出来；押金、水电押、门卡、Admin Fee 按楼盘的押金规则自动计算（车位不算）。要算 Pro-rata 就打勾，系统从入住日算到那个月尾，金额自动计算。标「✓ 自动计算」的不用动；金额不对就直接改，按「↺ 恢复自动计算」可以变回来。",
        ],
        en: [
          "③ Rent & deposits",
          "Rent comes from the room listing; deposits, access card and admin fee are calculated by the building's deposit rules (carpark excluded); for pro-rata just tick it — counted from the move-in day to the month end. Leave \"✓ Auto-calculated\" fields alone; if an amount is wrong just type over it, tap \"↺ back to auto-calculated\" to undo.",
        ],
      },
      {
        targets: ["contract-receipt"],
        zh: ["④ 上传 Booking 收据", "一定要上传租客付 Booking 的收据或转账截图，再填收据金额，不然不能建立合同。这笔钱会直接记成已收，还欠金额自动减少。"],
        en: ["④ Booking receipt", "Upload the tenant's booking receipt and enter its amount — required. It's recorded as paid and the balance goes down."],
      },
      {
        zh: ["⑤ 建立之后", "合同会变成草稿，等 Admin 审核，然后你和租客签名。去「合同」或「Tenant 进度」跟进。"],
        en: ["⑤ After creating", "The contract starts as a draft for Admin to approve, then you and the tenant sign. Follow up under Contracts or Tenant Progress."],
      },
    ],
  },
  {
    key: "contracts",
    match: (p) => p === "/contracts",
    steps: [
      {
        zh: ["我的合同", "你开过的所有合同：还欠多少、到期日、状态。点合同号看详细和下一个步骤。"],
        en: ["My Contracts", "Every contract you've opened: amount owing, expiry and status. Tap a contract number for details and the next step."],
      },
      {
        targets: ["contracts-new"],
        zh: ["开新合同", "租客决定租了，就按这里开合同。"],
        en: ["New contract", "Once a tenant decides to rent, tap here to open the contract."],
      },
    ],
  },
  {
    key: "rooms",
    match: (p) => p === "/rooms",
    steps: [
      {
        zh: ["空房", "这里列出可以出租的房间和快到期的房间。用搜索和筛选找房，点房间看照片、租金和资料。"],
        en: ["Vacant Rooms", "Rooms you can rent out and rooms ending soon. Search and filter, tap a room for photos, rent and details."],
      },
    ],
  },
  {
    key: "agent-dashboard",
    match: (p) => p === "/agent-dashboard",
    steps: [
      {
        zh: ["我的总览", "上面是你的成绩：总成交、本月新增、出租中房间、佣金。点任何一个数字可以看详细报告和打印。下面是 Top Sales 排行榜。"],
        en: ["My Overview", "Your numbers at the top: total deals, this month, occupied rooms, commission. Tap any number for the detailed report. Below is the Top Sales leaderboard."],
      },
    ],
  },
  {
    key: "agent-tenants",
    match: (p) => p === "/agent-tenants",
    steps: [
      {
        zh: ["Tenant 进度", "只显示还没完成的合同。✗ 红色 = 还没做 (签名 / IC / Move-in / 押金)。点合同号进去看下一步，提醒租客完成。"],
        en: ["Tenant Progress", "Only contracts not yet completed. Red ✗ = not done yet (signature / IC / move-in / deposit). Tap the contract to see the next step and remind the tenant."],
      },
    ],
  },
  {
    key: "agent-commission",
    match: (p) => p === "/agent-commission",
    steps: [
      {
        zh: ["我的佣金", "已发 = 已经付给你；待发 = 可以发了，等公司付款；等入住/押金 = 租客还没入住或押金还没收齐。"],
        en: ["My Commission", "Paid = paid to you; Pending = ready, waiting for the company to pay; Waiting = tenant hasn't moved in or deposit not fully paid yet."],
      },
    ],
  },
  {
    key: "agent-payslip",
    match: (p) => p === "/agent-payslip",
    steps: [
      {
        zh: ["我的 Payslip", "选月份看那个月发的佣金 Payslip，可以打印或存 PDF。"],
        en: ["My Payslip", "Pick a month to see that month's commission payslip — print or save as PDF."],
      },
    ],
  },
];

const storeKey = (user: string, key: string) => `tour_done_${key}_${user}`;
function seen(user: string, key: string) {
  try {
    return localStorage.getItem(storeKey(user, key)) === "1";
  } catch {
    return true; // no storage → don't nag every page load
  }
}
function markSeen(user: string, key: string) {
  try {
    localStorage.setItem(storeKey(user, key), "1");
  } catch {
    /* ignore */
  }
}

/** Opens the welcome tour from anywhere (e.g. the menu's 📖 新手导览 link). */
export function startWelcomeTour() {
  window.dispatchEvent(new Event("agent-tour:welcome"));
}

function visibleTarget(targets?: string[]): HTMLElement | null {
  if (!targets) return null;
  for (const t of targets) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(t)}"]`))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
    }
  }
  return null;
}

export type TourGuides = { match: (p: string) => boolean; key: string; steps: TourStep[] }[];

/**
 * The tour engine. Agents use it with the steps above; tenants pass their own (TenantTour).
 * `prefix` keeps each role's "seen" flags apart.
 */
export default function AgentTour({
  userCode,
  autoStart = true,
  welcome = WELCOME,
  guides = PAGE_GUIDES,
  prefix = "",
}: {
  userCode: string;
  autoStart?: boolean;
  welcome?: TourStep[];
  guides?: TourGuides;
  prefix?: string;
}) {
  const pathname = usePathname();
  const { locale, t } = useLanguage();
  const WELCOME_STEPS = welcome;
  const seenKey = useCallback((k: string) => prefix + k, [prefix]);
  const [run, setRun] = useState<{ key: string; steps: TourStep[] } | null>(null);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);

  const guide = guides.find((g) => g.match(pathname));

  const start = useCallback((key: string, steps: TourStep[]) => {
    setI(0);
    setRun({ key, steps });
  }, []);

  // First login → welcome tour; otherwise first visit to a page → its guide. Not while Boss /
  // Admin is viewing as this Agent (切换视角): it's their first visit, not the Agent's — the
  // tour can still be run from the menu.
  useEffect(() => {
    if (!autoStart) return;
    const id = setTimeout(() => {
      if (!seen(userCode, seenKey("welcome"))) start("welcome", WELCOME_STEPS);
      else if (guide && !seen(userCode, seenKey(guide.key))) start(guide.key, guide.steps);
    }, 700); // let the page render so targets exist
    return () => clearTimeout(id);
  }, [pathname, userCode, guide, start, autoStart, WELCOME_STEPS, seenKey]);

  useEffect(() => {
    const onWelcome = () => start("welcome", WELCOME_STEPS);
    window.addEventListener("agent-tour:welcome", onWelcome);
    return () => window.removeEventListener("agent-tour:welcome", onWelcome);
  }, [start, WELCOME_STEPS]);

  const step = run?.steps[i];

  // Spotlight the step's target and keep it in place on scroll / resize.
  useEffect(() => {
    if (!step) return;
    const el = visibleTarget(step.targets);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    const update = () => setRect(el ? el.getBoundingClientRect() : null);
    const raf = requestAnimationFrame(update);
    const id = setTimeout(update, 400); // after the smooth scroll settles
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(id);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [step]);

  function close() {
    if (run) markSeen(userCode, seenKey(run.key));
    // Finishing the welcome tour shouldn't immediately pop the page guide on the same screen.
    if (run?.key === "welcome" && guide) markSeen(userCode, seenKey(guide.key));
    setRun(null);
    setRect(null);
  }

  const [title, body] = step ? (locale === "en" ? step.en : step.zh) : ["", ""];
  const last = run ? i === run.steps.length - 1 : false;

  // Card placement: under the target if there's room, else above; centred when no target.
  const PAD = 6;
  let cardStyle: React.CSSProperties = { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  if (rect && typeof window !== "undefined") {
    const vh = window.innerHeight;
    const below = rect.bottom + PAD + 12;
    const roomBelow = vh - below;
    cardStyle =
      roomBelow > 210
        ? { left: "50%", top: below, transform: "translateX(-50%)" }
        : { left: "50%", bottom: vh - rect.top + PAD + 12, transform: "translateX(-50%)" };
  }

  return (
    <>
      {/* Replays this page's guide (or the welcome tour on pages without one). */}
      <button
        type="button"
        data-tour="tour-help"
        onClick={() => (guide ? start(guide.key, guide.steps) : start("welcome", WELCOME_STEPS))}
        aria-label={t("这一页怎么用", "How to use this page")}
        className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-3 z-30 grid h-10 w-10 place-items-center rounded-full bg-brand text-lg font-bold text-white shadow-lg ring-2 ring-white hover:bg-brand-dark md:bottom-5 md:right-5"
      >
        ?
      </button>

      {run && step && (
        <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={title}>
          {rect ? (
            <div
              className="pointer-events-none absolute rounded-xl ring-2 ring-white transition-all duration-200"
              style={{
                left: rect.left - PAD,
                top: rect.top - PAD,
                width: rect.width + PAD * 2,
                height: rect.height + PAD * 2,
                boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.6)",
              }}
            />
          ) : (
            <div className="absolute inset-0 bg-slate-900/60" />
          )}
          {/* Clicks outside the card don't fall through to the page underneath. */}
          <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />

          <div className="absolute w-[min(92vw,360px)] rounded-2xl bg-white p-4 shadow-2xl" style={cardStyle}>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-gray-400">
                {run.key === "welcome" ? t("新手导览", "Tour") : t("页面介绍", "Page guide")} · {i + 1}/{run.steps.length}
              </span>
              <button type="button" onClick={close} className="text-xs font-semibold text-gray-400 hover:text-gray-600">
                {t("跳过", "Skip")}
              </button>
            </div>
            <h4 className="text-base font-semibold text-brand">{title}</h4>
            <p className="mt-1 text-sm leading-relaxed text-gray-700">{body}</p>
            <div className="mt-3 flex items-center justify-between gap-2">
              <div className="flex gap-1">
                {run.steps.map((_, k) => (
                  <span key={k} className={`h-1.5 rounded-full transition-all ${k === i ? "w-4 bg-brand" : "w-1.5 bg-gray-200"}`} />
                ))}
              </div>
              <div className="flex gap-2">
                {i > 0 && (
                  <button type="button" onClick={() => setI(i - 1)} className="btn-soft px-3 py-1.5">
                    {t("上一步", "Back")}
                  </button>
                )}
                <button type="button" onClick={() => (last ? close() : setI(i + 1))} className="btn-primary px-4 py-1.5">
                  {last ? t("明白了", "Got it") : t("下一步", "Next")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
