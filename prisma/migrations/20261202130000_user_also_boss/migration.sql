-- 「也是 Boss」(docs/RULES.md 第 16 条): one new column, nothing existing changes.
ALTER TABLE "User" ADD COLUMN "alsoBoss" BOOLEAN NOT NULL DEFAULT false;
