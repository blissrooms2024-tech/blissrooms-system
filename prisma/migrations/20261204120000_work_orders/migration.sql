-- AlterTable
ALTER TABLE "Building" ADD COLUMN     "accessRules" TEXT,
ADD COLUMN     "holidayRegion" TEXT;

-- CreateTable
CREATE TABLE "WorkOrder" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "roomId" TEXT,
    "requestCode" TEXT,
    "source" TEXT NOT NULL,
    "reportedDate" TEXT NOT NULL,
    "problem" TEXT NOT NULL,
    "details" TEXT,
    "urgency" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "assigneeId" TEXT NOT NULL,
    "assigneeName" TEXT NOT NULL,
    "payer" TEXT NOT NULL DEFAULT 'COMPANY',
    "tenantCharge" TEXT,
    "billCode" TEXT,
    "ownerConsentNeeded" BOOLEAN NOT NULL DEFAULT false,
    "ownerConsentAt" TIMESTAMP(3),
    "ownerConsentNote" TEXT,
    "workerType" TEXT NOT NULL DEFAULT 'IN_HOUSE',
    "contractorId" TEXT,
    "quoteAmount" DECIMAL(10,2),
    "quoteFiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "approvals" JSONB NOT NULL DEFAULT '[]',
    "permitStatus" TEXT,
    "startDate" TEXT,
    "startTime" TEXT,
    "estDuration" TEXT,
    "issues" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "method" TEXT,
    "materialsBy" TEXT,
    "parking" TEXT,
    "videosReport" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "videosBefore" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "videosAfter" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "receiptFiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "workStartedAt" TIMESTAMP(3),
    "workEndedAt" TIMESTAMP(3),
    "materialCost" DECIMAL(10,2),
    "actualCost" DECIMAL(10,2),
    "checklist" JSONB NOT NULL DEFAULT '{}',
    "paidAt" TIMESTAMP(3),
    "claimCode" TEXT,
    "closedAt" TIMESTAMP(3),
    "followUpAt" TIMESTAMP(3),
    "followUpNote" TEXT,
    "cancelReason" TEXT,
    "history" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contractor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "idNumber" TEXT,
    "carPlate" TEXT,
    "phone" TEXT,
    "trade" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contractor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicHoliday" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "PublicHoliday_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrder_code_key" ON "WorkOrder"("code");

-- CreateIndex
CREATE INDEX "WorkOrder_status_idx" ON "WorkOrder"("status");

-- CreateIndex
CREATE INDEX "WorkOrder_propertyId_idx" ON "WorkOrder"("propertyId");

-- CreateIndex
CREATE INDEX "WorkOrder_assigneeId_idx" ON "WorkOrder"("assigneeId");

-- CreateIndex
CREATE UNIQUE INDEX "PublicHoliday_date_region_key" ON "PublicHoliday"("date", "region");

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 公共假期 KL / Penang, 12/2026 and 2027 — from the Federal gazette list (JPM, HKA 2027).
-- Cuti ganti (a holiday on a Sunday moves to the next working day) are worked out from that rule:
-- check them against the state's announcement. Admin can add / remove days on 维修工单 → 设定.
INSERT INTO "PublicHoliday" ("id", "date", "region", "name")
SELECT gen_random_uuid()::text, h.date, r.region, h.name
FROM (VALUES
  ('2026-12-25', 'Hari Krismas'),
  ('2027-01-01', 'Tahun Baharu'),
  ('2027-01-22', 'Hari Thaipusam'),
  ('2027-02-06', 'Tahun Baharu Cina'),
  ('2027-02-07', 'Tahun Baharu Cina (Hari Kedua)'),
  ('2027-02-08', 'Tahun Baharu Cina (cuti ganti)'),
  ('2027-02-24', 'Hari Nuzul Al-Quran'),
  ('2027-03-10', 'Hari Raya Puasa'),
  ('2027-03-11', 'Hari Raya Puasa (Hari Kedua)'),
  ('2027-05-01', 'Hari Pekerja'),
  ('2027-05-17', 'Hari Raya Qurban'),
  ('2027-05-20', 'Hari Wesak'),
  ('2027-06-06', 'Awal Muharam'),
  ('2027-06-07', 'Hari Keputeraan Agong'),
  ('2027-06-08', 'Awal Muharam (cuti ganti)'),
  ('2027-08-15', 'Maulidur Rasul'),
  ('2027-08-16', 'Maulidur Rasul (cuti ganti)'),
  ('2027-08-31', 'Hari Kebangsaan'),
  ('2027-09-16', 'Hari Malaysia'),
  ('2027-10-28', 'Hari Deepavali'),
  ('2027-12-25', 'Hari Krismas')
) AS h(date, name)
CROSS JOIN (VALUES ('KL'), ('PENANG')) AS r(region)
ON CONFLICT DO NOTHING;

INSERT INTO "PublicHoliday" ("id", "date", "region", "name") VALUES
  (gen_random_uuid()::text, '2027-02-01', 'KL', 'Hari Wilayah Persekutuan'),
  (gen_random_uuid()::text, '2027-07-07', 'PENANG', 'Hari Tapak Warisan Dunia George Town'),
  (gen_random_uuid()::text, '2027-07-10', 'PENANG', 'Hari Jadi Yang di-Pertua Negeri Pulau Pinang')
ON CONFLICT DO NOTHING;

