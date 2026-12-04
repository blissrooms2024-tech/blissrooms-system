-- 报修可以开在空房、整个单位、公共区域 (docs/RULES.md 第 21 条): a request no longer needs a
-- contract. Additive and backward compatible: old rows keep their contract and get their unit /
-- room filled in from it.
ALTER TABLE "MaintenanceRequest" ALTER COLUMN "contractId" DROP NOT NULL;
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "propertyId" TEXT;
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "roomId" TEXT;
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "area" TEXT;

UPDATE "MaintenanceRequest" m
SET "roomId" = r."id", "propertyId" = r."propertyId"
FROM "Contract" c JOIN "Room" r ON r."id" = c."roomId"
WHERE m."contractId" = c."id" AND m."roomId" IS NULL;

CREATE INDEX IF NOT EXISTS "MaintenanceRequest_propertyId_idx" ON "MaintenanceRequest"("propertyId");

ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;
