import { AIRCON_MONTHLY_BILLING } from "@/lib/features";
export interface MenuItem {
  href: string;
  label: string;
  labelEn: string;
}

export const MENUS: Record<string, MenuItem[]> = {
  BOSS: [
    { href: "/dashboard", label: "📊 总览", labelEn: "📊 Overview" },
    { href: "/units", label: "🏢 楼盘", labelEn: "🏢 Properties" },
    { href: "/rooms", label: "🏠 全部房间", labelEn: "🏠 All rooms" },
    { href: "/vacancy-update", label: "📣 空房 Update", labelEn: "📣 Vacancy Update" },
    { href: "/contracts", label: "📄 合同", labelEn: "📄 Contracts" },
    { href: "/maintenance", label: "🔧 报修", labelEn: "🔧 Maintenance" },
    { href: "/setups", label: "🏗️ 新单位进度", labelEn: "🏗️ New Unit Setup" },
    { href: "/purchases", label: "🛒 采购", labelEn: "🛒 Purchasing" },
    { href: "/warning-letters", label: "⚠️ 警告信记录", labelEn: "⚠️ Warning Letters" },
    { href: "/vouchers", label: "🎟️ 代金券", labelEn: "🎟️ Vouchers" },
    { href: "/payments/review", label: "🧾 交易单审核", labelEn: "🧾 Payment Review" },
    { href: "/payments/outstanding", label: "📋 未清账单", labelEn: "📋 Outstanding Bills" },
    { href: "/payments/bulk", label: "📢 批量开账单", labelEn: "📢 Bulk Billing" },
    { href: "/utilities", label: "⚡ 抄表开单", labelEn: "⚡ Meter Billing" },
    { href: "/payments/utility-report", label: "❄️ 水电报表", labelEn: "❄️ Utility Report" },
    { href: "/finance", label: "💰 财务总览", labelEn: "💰 Finance Overview" },
    { href: "/pnl", label: "📈 损益表 P&L", labelEn: "📈 Profit & Loss" },
    { href: "/accounting", label: "📒 会计导出", labelEn: "📒 Accounting Export" },
    { href: "/agent-commissions", label: "💰 Agent 佣金", labelEn: "💰 Agent Commissions" },
    { href: "/claims", label: "💸 报销", labelEn: "💸 Expense Claims" },
    { href: "/todos", label: "✅ 待办", labelEn: "✅ To-dos" },
    { href: "/meetings", label: "📝 会议记录", labelEn: "📝 Meetings" },
    { href: "/users", label: "👥 用户", labelEn: "👥 Users" },
    { href: "/activity", label: "🕘 活动记录", labelEn: "🕘 Activity Log" },
  ],
  ADMIN: [
    { href: "/dashboard", label: "📊 总览", labelEn: "📊 Overview" },
    { href: "/units", label: "🏢 楼盘", labelEn: "🏢 Properties" },
    { href: "/rooms", label: "🏠 全部房间", labelEn: "🏠 All rooms" },
    { href: "/vacancy-update", label: "📣 空房 Update", labelEn: "📣 Vacancy Update" },
    { href: "/contracts", label: "📄 合同", labelEn: "📄 Contracts" },
    { href: "/maintenance", label: "🔧 报修", labelEn: "🔧 Maintenance" },
    { href: "/setups", label: "🏗️ 新单位进度", labelEn: "🏗️ New Unit Setup" },
    { href: "/purchases", label: "🛒 采购", labelEn: "🛒 Purchasing" },
    { href: "/warning-letters", label: "⚠️ 警告信记录", labelEn: "⚠️ Warning Letters" },
    { href: "/vouchers", label: "🎟️ 代金券", labelEn: "🎟️ Vouchers" },
    { href: "/payments/review", label: "🧾 交易单审核", labelEn: "🧾 Payment Review" },
    { href: "/payments/outstanding", label: "📋 未清账单", labelEn: "📋 Outstanding Bills" },
    { href: "/payments/bulk", label: "📢 批量开账单", labelEn: "📢 Bulk Billing" },
    { href: "/utilities", label: "⚡ 抄表开单", labelEn: "⚡ Meter Billing" },
    { href: "/payments/utility-report", label: "❄️ 水电报表", labelEn: "❄️ Utility Report" },
    { href: "/finance", label: "💰 财务总览", labelEn: "💰 Finance Overview" },
    { href: "/pnl", label: "📈 损益表 P&L", labelEn: "📈 Profit & Loss" },
    { href: "/accounting", label: "📒 会计导出", labelEn: "📒 Accounting Export" },
    { href: "/agent-commissions", label: "💰 Agent 佣金", labelEn: "💰 Agent Commissions" },
    { href: "/claims", label: "💸 报销", labelEn: "💸 Expense Claims" },
    { href: "/todos", label: "✅ 待办", labelEn: "✅ To-dos" },
    { href: "/meetings", label: "📝 会议记录", labelEn: "📝 Meetings" },
    { href: "/users", label: "👥 用户", labelEn: "👥 Users" },
    { href: "/activity", label: "🕘 活动记录", labelEn: "🕘 Activity Log" },
  ],
  // 会计: 做账、报账 — look at the money and export it; changes nothing but their own 报销
  // (docs/RULES.md 第 20 条).
  ACCOUNTANT: [
    { href: "/finance", label: "💰 财务总览", labelEn: "💰 Finance Overview" },
    { href: "/accounting", label: "📒 会计导出", labelEn: "📒 Accounting Export" },
    { href: "/pnl", label: "📈 损益表 P&L", labelEn: "📈 Profit & Loss" },
    { href: "/revenue-report", label: "📊 收入报表", labelEn: "📊 Revenue Report" },
    { href: "/payments/outstanding", label: "📋 未清账单", labelEn: "📋 Outstanding Bills" },
    { href: "/payments/utility-report", label: "❄️ 水电报表", labelEn: "❄️ Utility Report" },
    { href: "/agent-commissions", label: "💰 Agent 佣金", labelEn: "💰 Agent Commissions" },
    { href: "/claims", label: "💸 报销", labelEn: "💸 Expense Claims" },
  ],
  AGENT: [
    { href: "/agent-dashboard", label: "📊 我的总览", labelEn: "📊 My Overview" },
    { href: "/agent-tenants", label: "📋 Tenant 进度", labelEn: "📋 Tenant Progress" },
    { href: "/agent-commission", label: "💰 我的佣金", labelEn: "💰 My Commission" },
    { href: "/agent-payslip", label: "📑 我的 Payslip", labelEn: "📑 My Payslip" },
    { href: "/claims", label: "💸 报销", labelEn: "💸 Expense Claims" },
    { href: "/rooms", label: "🏠 空房", labelEn: "🏠 Vacant Rooms" },
    { href: "/contracts", label: "📄 我的合同", labelEn: "📄 My Contracts" },
    { href: "/todos", label: "✅ 待办", labelEn: "✅ To-dos" },
    { href: "/meetings", label: "📝 会议记录", labelEn: "📝 Meetings" },
  ],
  TENANT: [
    { href: "/my-home", label: "🏠 首页", labelEn: "🏠 Home" },
    { href: "/my-tenancy", label: "📄 我的租约", labelEn: "📄 My Tenancy" },
    { href: "/my-warnings", label: "⚠️ 警告信", labelEn: "⚠️ Warning Letters" },
    { href: "/my-bills", label: "💳 我的账单", labelEn: "💳 My Bills" },
    { href: "/my-vouchers", label: "🎟️ 我的代金券", labelEn: "🎟️ My Vouchers" },
    AIRCON_MONTHLY_BILLING
      ? { href: "/my-aircon", label: "❄️ 冷气", labelEn: "❄️ Air-Cond" }
      : { href: "/my-aircon", label: "❄️ 冷气充值", labelEn: "❄️ Air-Cond Top-Up" },
    { href: "/my-guide", label: "📘 入住指南", labelEn: "📘 Move-in Guide" },
    { href: "/my-movein", label: "📋 Move-in", labelEn: "📋 Move-in" },
    { href: "/my-moveout", label: "📦 Move-out", labelEn: "📦 Move-out" },
    { href: "/my-maintenance", label: "🔧 报修", labelEn: "🔧 Maintenance" },
  ],
  // 采购员 (docs/RULES.md 第 24 条): 采购, 新单位进度 (look), 报修 (look), 报销.
  PURCHASER: [
    { href: "/purchases", label: "🛒 采购", labelEn: "🛒 Purchasing" },
    { href: "/setups", label: "🏗️ 新单位进度", labelEn: "🏗️ New Unit Setup" },
    { href: "/maintenance", label: "🔧 报修", labelEn: "🔧 Maintenance" },
    { href: "/claims", label: "💸 报销", labelEn: "💸 Expense Claims" },
  ],
  // 装修部 (docs/RULES.md 第 23 条): 新单位进度, 采购, 报修 (look), 报销.
  RENOVATION: [
    { href: "/setups", label: "🏗️ 新单位进度", labelEn: "🏗️ New Unit Setup" },
    { href: "/purchases", label: "🛒 采购", labelEn: "🛒 Purchasing" },
    { href: "/maintenance", label: "🔧 报修", labelEn: "🔧 Maintenance" },
    { href: "/claims", label: "💸 报销", labelEn: "💸 Expense Claims" },
  ],
  WORKER: [
    { href: "/worker", label: "🔧 我的报修任务", labelEn: "🔧 My Maintenance Jobs" },
    { href: "/worker/payslip", label: "💰 我的薪水单", labelEn: "💰 My Payslip" },
    { href: "/claims", label: "💸 报销", labelEn: "💸 Expense Claims" },
    { href: "/todos", label: "✅ 待办", labelEn: "✅ To-dos" },
    { href: "/meetings", label: "📝 会议记录", labelEn: "📝 Meetings" },
  ],
};
