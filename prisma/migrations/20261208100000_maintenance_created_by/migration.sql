-- Who opened each 报修 (account + role used).
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "createdByName" TEXT;
ALTER TABLE "MaintenanceRequest" ADD COLUMN IF NOT EXISTS "createdByRole" TEXT;

-- Older requests opened on the 报修 page: the 活动记录 line 「报修已开：MR-xxxx」 names who did it.
UPDATE "MaintenanceRequest" m
SET "createdById" = a."userId", "createdByName" = a."userName", "createdByRole" = a."role"
FROM "ActivityLog" a
WHERE m."createdByName" IS NULL
  AND a."method" = 'POST'
  AND a."path" = '/api/maintenance'
  AND a."summary" = '报修已开：' || m."requestCode";

-- Older requests opened from a contract: the 活动记录 POST to that contract's 报修 within a minute of it.
UPDATE "MaintenanceRequest" m
SET "createdById" = a."userId", "createdByName" = a."userName", "createdByRole" = a."role"
FROM "Contract" c, "ActivityLog" a
WHERE m."createdByName" IS NULL
  AND c."id" = m."contractId"
  AND a."method" = 'POST'
  AND a."path" = '/api/contracts/' || c."contractCode" || '/maintenance'
  AND a."createdAt" BETWEEN m."createdAt" - interval '5 seconds' AND m."createdAt" + interval '60 seconds';
