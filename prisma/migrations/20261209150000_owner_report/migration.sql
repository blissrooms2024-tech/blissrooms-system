-- 屋主报表 Owner Payout Report (docs/RULES.md 第 25 条). Safe to re-run.
CREATE TABLE IF NOT EXISTS "OwnerReport" (
    "id" TEXT NOT NULL,
    "reportCode" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "ownerName" TEXT NOT NULL,
    "ownerPhone" TEXT,
    "ownerBank" TEXT,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "data" JSONB NOT NULL,
    "payout" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "sentAt" TIMESTAMP(3),
    "sentBy" TEXT,
    "transferDate" TIMESTAMP(3),
    "transferRef" TEXT,
    CONSTRAINT "OwnerReport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OwnerReport_reportCode_key" ON "OwnerReport"("reportCode");
CREATE UNIQUE INDEX IF NOT EXISTS "OwnerReport_ownerKey_month_key" ON "OwnerReport"("ownerKey", "month");
CREATE INDEX IF NOT EXISTS "OwnerReport_month_idx" ON "OwnerReport"("month");
