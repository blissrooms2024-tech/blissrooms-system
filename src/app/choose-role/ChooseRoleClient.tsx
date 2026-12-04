"use client";

import { useLanguage } from "@/components/LanguageProvider";
import LanguageToggle from "@/components/LanguageToggle";
import RoleSwitchList from "@/components/RoleSwitch";
import { IconHome, IconLogout } from "@/components/icons";

export default function ChooseRoleClient({ name, roles, current }: { name: string; roles: string[]; current: string | null }) {
  const { t } = useLanguage();

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    window.location.assign("/login");
  }

  return (
    <div className="app-type relative flex min-h-dvh flex-col items-center bg-white px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] md:justify-center md:bg-violet-50">
      <LanguageToggle className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] !bg-gray-100 !text-gray-600 hover:!bg-gray-200" />
      <main className="w-full max-w-[420px] md:rounded-[28px] md:bg-white md:p-8 md:shadow-2xl md:ring-1 md:ring-black/5">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-brand text-white">
            <IconHome size={24} />
          </span>
          <span className="text-2xl font-semibold tracking-tight text-gray-900">Bliss Rooms</span>
        </div>
        <h1 className="text-xl font-semibold text-gray-900">{t(`${name}，你要用哪个身份？`, `${name}, which role are you working as?`)}</h1>
        <p className="mt-1 text-sm text-gray-500">
          {t("选了就只看到那个身份的页面和功能。之后可以在顶部（电脑）或「更多」（手机）随时切换。", "You'll only see that role's pages. Switch any time from the top bar (computer) or 更多 / More (phone).")}
        </p>
        <div className="mt-5">
          <RoleSwitchList roles={roles} current={current} />
        </div>
        <button type="button" onClick={logout} className="mt-6 flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700">
          <IconLogout size={16} /> {t("登出", "Log out")}
        </button>
      </main>
    </div>
  );
}
