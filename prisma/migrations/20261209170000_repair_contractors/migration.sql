-- 维修工名单 (docs/RULES.md 第 25 条): 外包 Contractor → 分包商 / 工人, and what in-house 维修工 handle.
-- Replaces 20261209120000_maintenance_worker_list, which failed on the preview database (it made a
-- "Contractor" table, and preview already had one from PR #57 维修工单) and was marked rolled back.
-- Tables are "RepairContractor…" so they can't clash with #57. Every step can run twice
-- (docs/RULES.md 改数据库 第 7 条).
DO $$ BEGIN
  CREATE TYPE "ContractorMemberKind" AS ENUM ('SUBCONTRACTOR', 'WORKER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "repairScope" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE IF NOT EXISTS "RepairContractor" (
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
    CONSTRAINT "RepairContractor_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RepairContractor_contractorCode_key" ON "RepairContractor"("contractorCode");

CREATE TABLE IF NOT EXISTS "RepairContractorMember" (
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
    CONSTRAINT "RepairContractorMember_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RepairContractorMember_memberCode_key" ON "RepairContractorMember"("memberCode");
CREATE INDEX IF NOT EXISTS "RepairContractorMember_contractorId_idx" ON "RepairContractorMember"("contractorId");

ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "contractorId" TEXT;
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "contractorMemberId" TEXT;
CREATE INDEX IF NOT EXISTS "MaintenanceRequest_contractorId_idx" ON "MaintenanceRequest"("contractorId");

DO $$ BEGIN
  ALTER TABLE "RepairContractorMember" ADD CONSTRAINT "RepairContractorMember_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "RepairContractor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "RepairContractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_contractorMemberId_fkey" FOREIGN KEY ("contractorMemberId") REFERENCES "RepairContractorMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
