-- 维修工钱 (docs/RULES.md 第 31 条). Written so it can run again safely (第 7 条).
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "quoteUrls" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "receiptUrls" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "quoteAmount" DECIMAL(10,2);
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "actualAmount" DECIMAL(10,2);
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "uploadToken" TEXT;
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "wagePayoutCode" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "MaintenanceRequest_uploadToken_key" ON "MaintenanceRequest"("uploadToken");
CREATE INDEX IF NOT EXISTS "MaintenanceRequest_wagePayoutCode_idx" ON "MaintenanceRequest"("wagePayoutCode");

CREATE TABLE IF NOT EXISTS "RepairPayout" (
    "id" TEXT NOT NULL,
    "payoutCode" TEXT NOT NULL,
    "payeeKind" TEXT NOT NULL,
    "payeeId" TEXT NOT NULL,
    "payeeName" TEXT NOT NULL,
    "payeeCode" TEXT,
    "contractorName" TEXT,
    "phone" TEXT,
    "icOrPassport" TEXT,
    "bankName" TEXT,
    "bankAccountName" TEXT,
    "bankAccountNumber" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "method" TEXT,
    "paidFrom" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RepairPayout_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RepairPayout_payoutCode_key" ON "RepairPayout"("payoutCode");
CREATE INDEX IF NOT EXISTS "RepairPayout_payeeId_idx" ON "RepairPayout"("payeeId");
CREATE INDEX IF NOT EXISTS "RepairPayout_paidAt_idx" ON "RepairPayout"("paidAt");
