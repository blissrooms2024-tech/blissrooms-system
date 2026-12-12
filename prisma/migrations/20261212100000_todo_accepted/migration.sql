-- 待办「受理」(docs/RULES.md 第 27 条, Chloe 12/12/2026): a to-do someone else gave you shows
-- 「待受理」 until you press 受理. Safe to run again.
ALTER TABLE "Todo" ADD COLUMN IF NOT EXISTS "acceptedAt" TIMESTAMP(3);

-- To-dos made before this count as accepted (only the ones still empty).
UPDATE "Todo" SET "acceptedAt" = "createdAt" WHERE "acceptedAt" IS NULL;
