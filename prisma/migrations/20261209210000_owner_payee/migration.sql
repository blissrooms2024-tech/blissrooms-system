-- 单位资料：收租人名字、电话 (docs/RULES.md 第 13 条). Every step can run twice (改数据库 第 7 条).
ALTER TABLE "PropertyInfo" ADD COLUMN IF NOT EXISTS "ownerPayeeName" TEXT;
ALTER TABLE "PropertyInfo" ADD COLUMN IF NOT EXISTS "ownerPayeePhone" TEXT;
