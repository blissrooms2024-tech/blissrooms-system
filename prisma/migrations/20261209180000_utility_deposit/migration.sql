-- 水电网户口的押金（公司付出去的押金，RULES 第 26 条）. Safe to re-run.
ALTER TABLE "UtilityAccount" ADD COLUMN IF NOT EXISTS "deposit" DECIMAL(10,2);
