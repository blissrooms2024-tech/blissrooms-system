"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { IconBank, IconCopy } from "@/components/icons";
import { COMPANY } from "@/lib/config";

/** 公司户口 — where tenants transfer their payment. Shown on the tenant's bills page and the
 * payment forms, so a tenant never has to hunt for who to pay before uploading a slip. */
export default function CompanyBankCard({ compact = false }: { compact?: boolean }) {
  const { t } = useLanguage();
  const toast = useToast();

  async function copyAccNo() {
    try {
      await navigator.clipboard.writeText(COMPANY.ACC_NO);
      toast.success(t("户口号码已复制", "Account number copied"));
    } catch {
      toast.warning(t("复制失败，请手动复制", "Couldn't copy — please copy it manually"));
    }
  }

  return (
    <div className={`rounded-lg border border-brand/20 bg-brand-light/40 ${compact ? "p-3" : "p-3.5"} text-sm`}>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-brand">
          <IconBank size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-gray-500">{t("请转账到公司户口", "Please transfer to our company account")}</div>
          <div className="mt-0.5 font-semibold text-gray-900">{COMPANY.NAME}</div>
          <div className="text-gray-700">{COMPANY.BANK}</div>
          <div className="font-display text-base font-semibold tracking-wide text-gray-900">{COMPANY.ACC_NO}</div>
        </div>
        <button
          type="button"
          onClick={copyAccNo}
          className="flex shrink-0 items-center gap-1 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-brand"
        >
          <IconCopy size={15} />
          {t("复制", "Copy")}
        </button>
      </div>
      {!compact && (
        <p className="mt-2 text-xs text-gray-500">
          {t(
            "转账后，在下面的账单上传收据（交易单），Admin 确认了就有电子收据。",
            "After transferring, upload the receipt (slip) on the bill below — you'll get an e-receipt once Admin confirms it."
          )}
        </p>
      )}
    </div>
  );
}
