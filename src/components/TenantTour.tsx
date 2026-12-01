"use client";

import AgentTour, { type TourGuides, type TourStep } from "./AgentTour";

/**
 * Tenant tour — same engine and look as the Agent's (spotlight + cards, "?" button on every
 * page, replay from the menu's 📖 新手导览). Starts only after 入住手续 is finished.
 */

const WELCOME: TourStep[] = [
  {
    zh: ["入住手续完成了 🎉", "接下来花 1 分钟，带你看系统可以帮你做什么：付房租、报修、看租约，还有其他生活服务。"],
    en: ["Paperwork done 🎉", "Here's a 1-minute look at what the app does for you: pay rent, report repairs, check your tenancy and more."],
  },
  {
    targets: ["nav-/my-home"],
    zh: ["首页", "还欠多少钱、要你处理的事（待办）、Wi-Fi 资料和快捷功能都在这里。快捷功能可以按「自定义」换成你常用的。"],
    en: ["Home", "What you owe, your to-dos, Wi-Fi details and shortcuts. Tap \"Customise\" to pick the shortcuts you use most."],
  },
  {
    targets: ["nav-/my-bills"],
    zh: ["账单 · 付款", "每个月的房租和水电单都在这里。转账后上传收据，我们确认了就会出电子收据。红色数字 = 还没付的账单。"],
    en: ["Bills · Pay", "Monthly rent and utility bills. Pay by transfer, upload the receipt, and you'll get an e-receipt once we confirm it. Red number = unpaid bills."],
  },
  {
    targets: ["nav-/my-maintenance"],
    zh: ["报修", "房间有东西坏了，拍照报修。每一步进度（安排师傅、日期、完成）都会 email 通知你。"],
    en: ["Repairs", "Something broken? Report it with a photo. You'll get an email at every step — technician, date, done."],
  },
  {
    targets: ["nav-/my-tenancy"],
    zh: ["租约", "合同、IC、个人资料、续约或搬出都在这里。租约快到期时，这里会请你选续约还是搬出。"],
    en: ["Tenancy", "Your agreement, IC, personal info, renewal or moving out. When your lease is ending, you'll choose to renew or move out here."],
  },
  {
    targets: ["nav-more", "nav-/my-guide"],
    zh: ["更多", "冷气、代金券、Move-in / Move-out、警告信、📘 入住指南（厨房、洗衣、Wi-Fi、跳电…）和 🎧 联系客服。"],
    en: ["More", "Air-cond, vouchers, move-in / move-out, warning letters, 📘 Move-in Guide (kitchen, laundry, Wi-Fi, power trips…) and 🎧 Support."],
  },
  {
    targets: ["tour-help"],
    zh: ["不懂就按 ?", "每一页右下角的 ? 会介绍这一页怎么用。想再看一次这个导览，在菜单按「📖 新手导览」。"],
    en: ["Stuck? Tap ?", "The ? at the bottom right of every page explains that page. To replay this tour, tap \"📖 Tour\" in the menu."],
  },
];

const GUIDES: TourGuides = [
  {
    key: "my-home",
    match: (p) => p === "/my-home",
    steps: [
      {
        zh: ["首页", "上面是还欠总额和你的房间；下面是待办（要你处理的事）、快捷功能、Wi-Fi 和联系客服。"],
        en: ["Home", "At the top: what you owe and your room. Below: to-dos, shortcuts, Wi-Fi and support contacts."],
      },
    ],
  },
  {
    key: "my-bills",
    match: (p) => p === "/my-bills",
    steps: [
      {
        zh: ["我的账单", "「费用明细」是每一项还欠多少；按「付款」可以一次付清，或在每张账单上传转账收据。付过的都在下面的付款记录，可以看收据。"],
        en: ["My Bills", "\"Fee Breakdown\" shows what's owed per item; tap Pay to settle it all, or upload a transfer receipt per bill. Paid items are listed below with receipts."],
      },
    ],
  },
  {
    key: "my-maintenance",
    match: (p) => p === "/my-maintenance",
    steps: [
      {
        zh: ["报修", "写清楚哪里坏、拍照（最多几张），按提交。处理进度会显示在下面，也会 email 给你。紧急情况请直接 WhatsApp 联系客服。"],
        en: ["Repairs", "Describe what's broken, add photos and submit. Progress shows below and is emailed to you. For emergencies, WhatsApp support directly."],
      },
    ],
  },
  {
    key: "my-tenancy",
    match: (p) => p === "/my-tenancy",
    steps: [
      {
        zh: ["我的租约", "每张合同的步骤：签名、IC、个人资料、Move-in。最上面的「入住手续」会告诉你下一步做什么。"],
        en: ["My Tenancy", "Each contract's steps: signature, IC, personal info, move-in. The \"Move-in paperwork\" card at the top tells you what's next."],
      },
    ],
  },
  {
    key: "agreement-sign",
    match: (p) => p.startsWith("/agreement/"),
    steps: [
      {
        zh: ["阅读并签名", "从头读到尾。每个「✍️ 点击签名」都要自己点：第一次画签名，之后点一下就签上。最下面勾选同意再提交。"],
        en: ["Read & sign", "Read it through. Tap every \"✍️ Tap to sign\" yourself: draw once, then each tap places it. Tick the declaration at the bottom and submit."],
      },
    ],
  },
  {
    key: "my-guide",
    match: (p) => p === "/my-guide",
    steps: [
      {
        zh: ["入住指南", "住在这里的须知：公共区域、厨房、厕所、洗衣、Wi-Fi、跳电、钥匙门锁。点每一项打开看，图片可以放大。"],
        en: ["Move-in Guide", "House know-how: common areas, kitchen, toilet, laundry, Wi-Fi, power trips, keys. Tap each item; images zoom."],
      },
    ],
  },
];

export default function TenantTour({ userCode, autoStart }: { userCode: string; autoStart: boolean }) {
  return <AgentTour userCode={userCode} autoStart={autoStart} welcome={WELCOME} guides={GUIDES} prefix="tenant_" />;
}
