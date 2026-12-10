-- Agent 佣金 按人发放 + Receipt (docs/RULES.md 第 6 条). Every step can run twice (改数据库 第 7 条).
CREATE TABLE IF NOT EXISTS "CommissionPayout" (
    "id" TEXT NOT NULL,
    "payoutCode" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "agentName" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "method" TEXT,
    "paidFrom" TEXT,
    "slip" TEXT,
    "bankName" TEXT,
    "accountLast4" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommissionPayout_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CommissionPayout_payoutCode_key" ON "CommissionPayout"("payoutCode");
CREATE INDEX IF NOT EXISTS "CommissionPayout_agentId_idx" ON "CommissionPayout"("agentId");
CREATE INDEX IF NOT EXISTS "CommissionPayout_paidAt_idx" ON "CommissionPayout"("paidAt");

ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "commPayoutCode" TEXT;
CREATE INDEX IF NOT EXISTS "Contract_commPayoutCode_idx" ON "Contract"("commPayoutCode");
