-- 合同修改 (docs/RULES.md 第 14 条): a new table only, nothing existing changes.
CREATE TABLE "ContractAmendment" (
    "id" TEXT NOT NULL,
    "amendmentCode" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "changes" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tenantSignature" TEXT,
    "signedAt" TIMESTAMP(3),
    "signedIp" TEXT,
    "signedUserAgent" TEXT,
    "question" TEXT,
    "questionAt" TIMESTAMP(3),
    "appliedNote" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledByName" TEXT,

    CONSTRAINT "ContractAmendment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContractAmendment_amendmentCode_key" ON "ContractAmendment"("amendmentCode");
CREATE INDEX "ContractAmendment_contractId_idx" ON "ContractAmendment"("contractId");
CREATE INDEX "ContractAmendment_status_idx" ON "ContractAmendment"("status");

ALTER TABLE "ContractAmendment" ADD CONSTRAINT "ContractAmendment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
