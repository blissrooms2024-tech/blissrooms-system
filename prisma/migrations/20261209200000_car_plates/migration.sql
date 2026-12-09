-- 维修工名单：车牌 (docs/RULES.md 第 25 条). Every step can run twice (改数据库 第 7 条).
ALTER TABLE "RepairContractor" ADD COLUMN IF NOT EXISTS "carPlates" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "RepairContractorMember" ADD COLUMN IF NOT EXISTS "carPlates" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "carPlates" TEXT[] DEFAULT ARRAY[]::TEXT[];
