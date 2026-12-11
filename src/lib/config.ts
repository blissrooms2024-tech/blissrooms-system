/**
 * Global config constants — ported from the original Apps Script Config.gs.
 * Keep these in sync with prisma/schema.prisma enums where relevant.
 */

export const FEES = {
  LATE_PER_DAY: 30, // 迟交 RM30/天
  RENEWAL: 200, // 续约 RM200
  TRANSFER: 200, // 转房 RM200
  LOST_KEY: 150, // 丢钥匙 RM150
  LOST_ACCESS_CARD: 200, // 丢门卡 RM200
  LOCKOUT_DAY: 80, // 锁门外 日 RM80
  LOCKOUT_NIGHT: 120, // 锁门外 夜 RM120
  CLEANING: 50, // 没清理 RM50
  AC_PER_KWH: 0.75, // 冷气 RM0.75/kWh
  DRYER_PER_KWH: 0.5, // 烘干机 RM0.50/kWh
  ELECTRIC_PER_KWH: 0.5, // 电费 RM0.50/kWh
} as const;

// Rent-arrears escalation policy: days a RENTAL bill has been overdue (past its dueDate)
// before each step fires — see src/app/api/cron/late-fees/route.ts.
export const RENT_ARREARS = {
  WARNING_LETTER_DAYS: 2, // day 7 if due on the 5th: auto warning letter to tenant
  ESCALATION_DAYS: 5, // day 10 if due on the 5th: Admin gets told to consider termination
  FINAL_WARNING_DAYS: 5, // day 10: the termination notice goes out (lib/warningLetters)
  FINAL_DEADLINE_DAYS: 3, // the termination notice's move-out date: 3 days after it is sent (the 13th)
} as const;

export const RULES = {
  RENT_DUE_DAY: 25, // 每月25号前交租
  RENT_GRACE_DAY: 5, // 最迟实际月份5号
  DRAFT_AUTO_DELETE_DAYS: 3, // 草稿3天没搞好自动删
  DEPOSIT_REFUND_DAYS: 30, // 押金30工作天内退
  DEFAULT_COMM_RATE: 0.5, // Agent默认佣金率
  MOVE_OUT_WINDOW_DAYS: 14, // 到期前14天才开放 Move-out
  LEASE_EXPIRY_GRACE_DAYS: 5, // 合同过期后5天宽限期，第6天自动停用租客账号 (除非已续约/还有其他未过期合同)
  RENEWAL_LIST_HIDE_AFTER_DAYS: 10, // 续约管理列表：过期超过10天就不显示了，当作租客已经搬走
  TODO_PEEK: 10, // 首页「今日待办」点开一行，最多先列出几项（其余去那一页看）
  EXPIRING_SOON_DAYS: 60, // 「快到期」= 60 天内到期：首页、合同、续约管理、空房（Agent）、租客页面全部用这个
} as const;

export const COMPANY = {
  NAME: "BLISS ROOMS ENTERPRISE",
  REG_NO: "202403031665 (003573307-U)",
  ADDRESS: "No. 5635, Lahar Tiang, 13200 Kepala Batas, Pulau Pinang",
  TEL: "011-3654 7863 / 012-439 2491",
  EMAIL: "blissrooms2024@gmail.com",
  BANK: "HONG LEONG BANK",
  ACC_NO: "15801018612",
} as const;

/** 联系客服 — shown on every tenant page (floating button) and the login page.
 * Change a number here and it updates everywhere. `wa` is the WhatsApp number in
 * international format without "+" or spaces. */
export const SUPPORT = [
  {
    key: "service",
    label: "入住 / 客服问题",
    labelEn: "Move-in / Customer Service",
    name: "Miss Tan",
    phone: "011-3654 7863",
    tel: "+601136547863",
    wa: "601136547863",
  },
  {
    key: "repair",
    label: "系统技术 / 屋内维修问题",
    labelEn: "System / In-house Repairs",
    name: "Miss Yi Xuan",
    phone: "012-439 2491",
    tel: "+60124392491",
    wa: "60124392491",
  },
] as const;

/** Sentinel stored in Contract.agentSignature for a contract whose "Agent" is the company
 * itself (COMPANY.NAME) rather than a real external agent — Admin opened it directly, with no
 * one entitled to commission, so there's nothing for anyone to actually sign: the approve/renew
 * routes write this in automatically the moment the contract reaches PENDING_SIGN, letting the
 * tenant sign right away instead of the flow sitting stuck waiting on an "Agent signature" that
 * was never going to happen. Never a real upload URL, so any renderer of agentSignature must
 * check for this value before treating it as an image. */
export const COMPANY_AUTO_SIGNATURE = "COMPANY_AUTO_SIGNED";

export const ROLE_LABELS: Record<string, string> = {
  BOSS: "老板 Boss",
  ADMIN: "Admin",
  ACCOUNTANT: "会计 Accountant",
  AGENT: "Agent",
  TENANT: "租客 Tenant",
  WORKER: "维修工人 Worker",
  PURCHASER: "采购员 Purchaser",
  RENOVATION: "装修部 Renovation",
};

export const USER_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "已启用",
  DISABLED: "已停用",
  PENDING: "待审核",
};

export const USER_STATUS_LABELS_EN: Record<string, string> = {
  ACTIVE: "Active",
  DISABLED: "Disabled",
  PENDING: "Pending",
};

export function userStatusLabel(status: string, locale: "zh" | "en"): string {
  return (locale === "en" ? USER_STATUS_LABELS_EN : USER_STATUS_LABELS)[status] ?? status;
}

export const ROOM_STATUS_LABELS: Record<string, string> = {
  VACANT: "空房",
  OCCUPIED: "已出租",
  RESERVED: "已订",
  MAINTENANCE: "维修中",
  STORE: "储藏室",
};

export const ROOM_STATUS_LABELS_EN: Record<string, string> = {
  VACANT: "Vacant",
  OCCUPIED: "Occupied",
  RESERVED: "Reserved",
  MAINTENANCE: "Maintenance",
  STORE: "Storage",
};

export function roomStatusLabel(status: string, locale: "zh" | "en"): string {
  return (locale === "en" ? ROOM_STATUS_LABELS_EN : ROOM_STATUS_LABELS)[status] ?? status;
}

/** Room status badge colors, shared across the rooms list/detail and unit detail pages —
 * 空房 (needs attention, still losing rent) is the one Admin wants to spot first, so it gets
 * red; 已出租 is the normal/settled state, so it gets a calmer cyan. */
export const ROOM_STATUS_BADGE: Record<string, string> = {
  VACANT: "bg-red-50 text-red-700",
  OCCUPIED: "bg-cyan-50 text-cyan-700",
  RESERVED: "bg-yellow-50 text-yellow-800",
  MAINTENANCE: "bg-gray-100 text-gray-600",
  STORE: "bg-indigo-50 text-indigo-700",
};

/**
 * 楼盘页的房间格子 (docs/RULES.md 第 15 条): the same colours as ROOM_STATUS_BADGE, each with a mark
 * of its own so it reads without colour too — 空房 solid red, 已订 dashed, 维修中 striped, 储藏室
 * dotted. 快到期 is a let room (OCCUPIED) with an amber dot in its corner.
 */
export const ROOM_CELL: Record<string, string> = {
  OCCUPIED: "border border-cyan-300 bg-cyan-50 text-cyan-700",
  VACANT: "border border-red-600 bg-red-600 text-white",
  RESERVED: "border-[1.5px] border-dashed border-yellow-700 bg-yellow-50 text-yellow-800",
  MAINTENANCE: "border border-gray-400 bg-[repeating-linear-gradient(135deg,#e5e7eb_0_3px,#f9fafb_3px_6px)] text-gray-700",
  STORE: "border-[1.5px] border-dotted border-indigo-700 bg-indigo-50 text-indigo-700",
};

export const ROOM_TYPE_OPTIONS = [
  "Studio Room",
  "Master Room",
  "Medium Balcony Room",
  "Medium Room",
  "Single Room",
  "Single Room (Partition)",
  "Medium Room (Partition)",
] as const;

export const CONTRACT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "草稿",
  PENDING_APPROVE: "等批",
  PENDING_SIGN: "等签名",
  ACTIVE: "生效中",
  EXPIRING: "快到期",
  EXPIRED: "已到期",
  TERMINATED: "已终止",
  MOVED_OUT: "已搬出",
  RENEWED: "已续约",
};

export const CONTRACT_STATUS_LABELS_EN: Record<string, string> = {
  DRAFT: "Draft",
  PENDING_APPROVE: "Pending Approval",
  PENDING_SIGN: "Pending Signature",
  ACTIVE: "Active",
  EXPIRING: "Expiring Soon",
  EXPIRED: "Expired",
  TERMINATED: "Terminated",
  MOVED_OUT: "Moved Out",
  RENEWED: "Renewed",
};

export function contractStatusLabel(status: string, locale: "zh" | "en"): string {
  return (locale === "en" ? CONTRACT_STATUS_LABELS_EN : CONTRACT_STATUS_LABELS)[status] ?? status;
}

/** One color per contract status (a Pill tone), the same on every page: live = teal, ending
 * soon = amber, waiting on someone (Admin's approval or a signature) or already over = red,
 * finished = gray. */
export const CONTRACT_STATUS_TONE: Record<string, "teal" | "amber" | "rose" | "violet" | "gray"> = {
  ACTIVE: "teal",
  EXPIRING: "amber",
  PENDING_SIGN: "rose",
  PENDING_APPROVE: "rose",
  EXPIRED: "rose",
  TERMINATED: "rose",
  DRAFT: "gray",
  MOVED_OUT: "gray",
  RENEWED: "gray",
};

export const contractStatusTone = (status: string) => CONTRACT_STATUS_TONE[status] ?? "gray";

/** Appendix images (logo + 10 house-rule notice photos), bundled as static assets in
 * public/contract-images/. Override via env if you ever want to swap them out without a redeploy. */
const DEFAULT_NOTICE_URLS = [
  "/contract-images/notice-01-general-house-rules.jpg",
  "/contract-images/notice-02-common-area-cleanliness.jpg",
  "/contract-images/notice-03-entrance-cleanliness.jpg",
  "/contract-images/notice-04-kitchen-area-cleanliness.jpg",
  "/contract-images/notice-05-toilet-rules.jpg",
  "/contract-images/notice-06-laundry-house-rules.jpg",
  "/contract-images/notice-07-router-troubleshooting.jpg",
  "/contract-images/notice-08-electrical-power-trip.jpg",
  "/contract-images/notice-09-appliances-aircond-furniture.jpg",
  "/contract-images/notice-10-lost-key-smart-door.jpg",
];

export const CONTRACT_IMAGES = {
  logo: process.env.NEXT_PUBLIC_CONTRACT_LOGO_URL || "/contract-images/logo.png",
  notices: process.env.NEXT_PUBLIC_CONTRACT_NOTICE_URLS
    ? process.env.NEXT_PUBLIC_CONTRACT_NOTICE_URLS.split(",").map((s) => s.trim())
    : DEFAULT_NOTICE_URLS,
};

export const PAYMENT_TYPE_LABELS: Record<string, string> = {
  DEPOSIT: "押金",
  UTILITIES: "水电押",
  RENTAL: "房租",
  ADMIN_FEE: "Admin Fee",
  RENEWAL_FEE: "续约行政费",
  ACCESS_CARD: "门卡押",
  CARPARK: "车位租金",
  AC: "冷气",
  DRYER: "洗衣烘干",
  ELECTRIC: "电费",
  LATE_FEE: "迟交罚款",
  OTHER: "其他",
  CREDIT: "预收余额",
};

/** Shows Admin's own custom name for a type=OTHER charge (e.g. "清洁费") instead of the
 * generic "其他" label, since those are ad-hoc bill types Admin creates on the fly. */
export function paymentTypeLabel(type: string, customLabel?: string | null): string {
  if (type === "OTHER" && customLabel) return customLabel;
  return PAYMENT_TYPE_LABELS[type] ?? type;
}

/** English equivalents, for the formal Invoice/Receipt documents (English-only, unlike the
 * rest of the app which is Chinese-first). */
export const PAYMENT_TYPE_LABELS_EN: Record<string, string> = {
  DEPOSIT: "Security Deposit",
  UTILITIES: "Utilities Deposit",
  RENTAL: "Room Rental",
  ADMIN_FEE: "Admin Fee",
  RENEWAL_FEE: "Renewal Admin Fee",
  ACCESS_CARD: "Access Card Deposit",
  CARPARK: "Car Park Rental",
  AC: "Air-Conditioner Usage",
  DRYER: "Washer & Dryer Usage",
  ELECTRIC: "Electricity Usage",
  LATE_FEE: "Late Payment Penalty",
  OTHER: "Other",
  CREDIT: "Credit Balance",
};

export function paymentTypeLabelEn(type: string, customLabel?: string | null): string {
  if (type === "OTHER" && customLabel) return customLabel;
  return PAYMENT_TYPE_LABELS_EN[type] ?? type;
}

export function paymentTypeLabelLocale(type: string, customLabel: string | null | undefined, locale: "zh" | "en"): string {
  return locale === "en" ? paymentTypeLabelEn(type, customLabel) : paymentTypeLabel(type, customLabel);
}

/** Refundable deposits (DEPOSIT, UTILITIES, ACCESS_CARD) are money held in trust for the
 * tenant — a Balance Sheet liability, not earned income — while every other payment type is
 * genuine operating revenue for the Income Statement. Used by the Revenue Report to present
 * collections the way a Malaysian-standard set of accounts would: Revenue vs Deposits
 * Payable, rather than lumping everything collected into one "营业额" figure.
 *
 * CREDIT (a tenant's prepaid/advance balance) belongs here too — it's Deferred Revenue, money
 * already received but not yet earned against any specific bill — so a lump-sum overpayment
 * doesn't get counted as revenue the moment it's received, only once it later settles an
 * actual RENTAL/ADMIN_FEE/etc bill (that bill's own Payment row is what counts as revenue at
 * that point; the matching negative CREDIT row that draws down the advance nets back out of
 * this same liability bucket, not out of revenue). */
export const DEPOSIT_LIABILITY_TYPES = ["DEPOSIT", "UTILITIES", "ACCESS_CARD", "CREDIT"] as const;

export function isDepositLiabilityType(type: string): boolean {
  return (DEPOSIT_LIABILITY_TYPES as readonly string[]).includes(type);
}

export const MAINTENANCE_STATUS_LABELS: Record<string, string> = {
  SUBMITTED: "已提交",
  ACKNOWLEDGED: "已受理",
  IN_PROGRESS: "处理中",
  PENDING_REVIEW: "待审核",
  COMPLETED: "已完成",
  CANCELLED: "已取消",
};

export const MAINTENANCE_STATUS_LABELS_EN: Record<string, string> = {
  SUBMITTED: "Submitted",
  ACKNOWLEDGED: "Acknowledged",
  IN_PROGRESS: "In Progress",
  PENDING_REVIEW: "Pending Review",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

export function maintenanceStatusLabel(status: string, locale: "zh" | "en"): string {
  return (locale === "en" ? MAINTENANCE_STATUS_LABELS_EN : MAINTENANCE_STATUS_LABELS)[status] ?? status;
}

export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  WATER: "水费",
  ELECTRIC: "电费",
  WIFI: "Wifi",
  CLEANING: "清洁费",
  MAINTENANCE: "维修",
  SUPPLIES: "日用品/材料",
  FURNITURE: "家具电器",
  TRANSPORT: "交通/油费/停车",
  ADVERTISING: "广告",
  OFFICE: "办公开销",
  ENTERTAINMENT: "招待",
  STAFF_MEAL: "员工餐",
  OTHER: "其他",
  VOUCHER: "代金券",
  COMMISSION: "Agent 佣金",
};

/** Shows Admin's own custom name for a category=OTHER expense (e.g. "灭虫费") instead of the
 * generic "其他" label, same idea as paymentTypeLabel. */
/** Categories staff/Admin can pick by hand (VOUCHER/COMMISSION are system-generated only). */
export const MANUAL_EXPENSE_CATEGORIES = [
  "WATER",
  "ELECTRIC",
  "WIFI",
  "CLEANING",
  "MAINTENANCE",
  "SUPPLIES",
  "FURNITURE",
  "TRANSPORT",
  "ADVERTISING",
  "OFFICE",
  "ENTERTAINMENT",
  "STAFF_MEAL",
  "OTHER",
] as const;
export type ManualExpenseCategory = (typeof MANUAL_EXPENSE_CATEGORIES)[number];

export function expenseCategoryLabel(category: string, customLabel?: string | null): string {
  if ((category === "OTHER" || category === "VOUCHER") && customLabel) return customLabel;
  return EXPENSE_CATEGORY_LABELS[category] ?? category;
}

export const EXPENSE_CATEGORY_LABELS_EN: Record<string, string> = {
  WATER: "Water",
  ELECTRIC: "Electricity",
  WIFI: "Wifi",
  CLEANING: "Cleaning",
  MAINTENANCE: "Maintenance",
  SUPPLIES: "Supplies",
  FURNITURE: "Furniture & Appliances",
  TRANSPORT: "Transport / Petrol / Parking",
  ADVERTISING: "Advertising",
  OFFICE: "Office",
  ENTERTAINMENT: "Entertainment",
  STAFF_MEAL: "Staff meal",
  OTHER: "Other",
  VOUCHER: "Voucher",
  COMMISSION: "Agent Commission",
};

export function expenseCategoryLabelEn(category: string, customLabel?: string | null): string {
  if ((category === "OTHER" || category === "VOUCHER") && customLabel) return customLabel;
  return EXPENSE_CATEGORY_LABELS_EN[category] ?? category;
}

export function expenseCategoryLabelLocale(
  category: string,
  customLabel: string | null | undefined,
  locale: "zh" | "en"
): string {
  return locale === "en" ? expenseCategoryLabelEn(category, customLabel) : expenseCategoryLabel(category, customLabel);
}
