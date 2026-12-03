-- 报销 (docs/RULES.md 第 17 条): 退回修改 status, 招待 / 员工餐 categories, 代报, one-tap-only
-- submits, change history and pay-back details. Only additions: nothing existing changes.
ALTER TYPE "ClaimStatus" ADD VALUE 'RETURNED';
ALTER TYPE "ExpenseCategory" ADD VALUE 'ENTERTAINMENT';
ALTER TYPE "ExpenseCategory" ADD VALUE 'STAFF_MEAL';

ALTER TABLE "ExpenseClaim" ADD COLUMN "createdById" TEXT;
ALTER TABLE "ExpenseClaim" ADD COLUMN "createdByName" TEXT;
ALTER TABLE "ExpenseClaim" ADD COLUMN "clientKey" TEXT;
ALTER TABLE "ExpenseClaim" ADD COLUMN "history" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "ExpenseClaim" ADD COLUMN "paidMethod" TEXT;
ALTER TABLE "ExpenseClaim" ADD COLUMN "paidFrom" TEXT;
ALTER TABLE "ExpenseClaim" ADD COLUMN "payBatch" TEXT;

CREATE UNIQUE INDEX "ExpenseClaim_clientKey_key" ON "ExpenseClaim"("clientKey");
CREATE INDEX "ExpenseClaim_payBatch_idx" ON "ExpenseClaim"("payBatch");
