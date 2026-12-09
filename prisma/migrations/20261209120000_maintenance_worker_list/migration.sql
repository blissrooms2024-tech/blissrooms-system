-- 维修工名单 (docs/RULES.md 第 25 条): 外包 Contractor → 分包商 / 工人, and what in-house 维修工 handle.
CREATE TYPE "ContractorMemberKind" AS ENUM ('SUBCONTRACTOR', 'WORKER');

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "repairScope" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "Contractor" (
    "id" TEXT NOT NULL,
    "contractorCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "phone" TEXT,
    "icOrPassport" TEXT,
    "bankName" TEXT,
    "bankAccountName" TEXT,
    "bankAccountNumber" TEXT,
    "scope" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Contractor_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Contractor_contractorCode_key" ON "Contractor"("contractorCode");

CREATE TABLE "ContractorMember" (
    "id" TEXT NOT NULL,
    "memberCode" TEXT NOT NULL,
    "contractorId" TEXT NOT NULL,
    "kind" "ContractorMemberKind" NOT NULL DEFAULT 'WORKER',
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "icOrPassport" TEXT,
    "bankName" TEXT,
    "bankAccountName" TEXT,
    "bankAccountNumber" TEXT,
    "scope" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ContractorMember_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContractorMember_memberCode_key" ON "ContractorMember"("memberCode");
CREATE INDEX "ContractorMember_contractorId_idx" ON "ContractorMember"("contractorId");
ALTER TABLE "ContractorMember" ADD CONSTRAINT "ContractorMember_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "contractorId" TEXT;
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "contractorMemberId" TEXT;
CREATE INDEX "MaintenanceRequest_contractorId_idx" ON "MaintenanceRequest"("contractorId");
ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_contractorMemberId_fkey" FOREIGN KEY ("contractorMemberId") REFERENCES "ContractorMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;
