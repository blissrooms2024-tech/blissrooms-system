-- 未清账单的内部备注 (docs/RULES.md 第 8 条): Admin writes a follow-up note on a bill (e.g. 租客说 7 号才付).
-- Additive, nullable — old rows simply have no remark.
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "adminRemark" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "adminRemarkBy" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "adminRemarkAt" TIMESTAMP(3);
