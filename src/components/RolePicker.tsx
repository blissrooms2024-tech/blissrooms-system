"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { ROLE_META } from "@/components/RoleSwitch";

const ORDER = ["BOSS", "ADMIN", "ACCOUNTANT", "AGENT", "TENANT", "WORKER", "PURCHASER", "RENOVATION"];

/** 身份 — tick every identity the account has (docs/RULES.md 第 16 条). More than one: after
 * signing in they pick which one to work as, and can switch at any time. */
export default function RolePicker({ value, onChange }: { value: string[]; onChange: (roles: string[]) => void }) {
  const { t } = useLanguage();
  const toggle = (r: string) => onChange(value.includes(r) ? value.filter((x) => x !== r) : ORDER.filter((x) => x === r || value.includes(x)));
  return (
    <div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {ORDER.map((r) => {
          const m = ROLE_META[r];
          const on = value.includes(r);
          return (
            <label
              key={r}
              className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-sm ${on ? "border-brand bg-brand/5" : "border-gray-200 bg-white"}`}
            >
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={on} onChange={() => toggle(r)} />
              <span>
                <span className="font-medium text-gray-800">{t(m.zh, m.en)}</span>
                <span className="block text-xs text-gray-500">{t(m.zhDesc, m.enDesc)}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="mt-1.5 text-xs text-gray-500">
        {value.length === 0
          ? t("最少要选一个身份。", "Pick at least one role.")
          : value.length > 1
            ? t("选了几个：登入后先选要用哪个身份，之后可以随时切换。每次只看到那个身份的功能。", "Several: after signing in they pick one, and can switch any time. They only see that role's pages at a time.")
            : t("只有一个身份：登入后直接进那个身份的首页。", "One role: straight to its home page after signing in.")}
      </p>
    </div>
  );
}
