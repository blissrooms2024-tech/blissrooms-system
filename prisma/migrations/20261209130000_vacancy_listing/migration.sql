-- 空房 Update (docs/RULES.md 第 25 条): name + Google Maps link per 楼盘 key, so it also works for
-- units not yet put in a 楼盘. Replaces the two Building columns added a moment ago (preview only).
ALTER TABLE "Building" DROP COLUMN IF EXISTS "listingName";
ALTER TABLE "Building" DROP COLUMN IF EXISTS "mapsLink";

CREATE TABLE IF NOT EXISTS "VacancyListing" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "listingName" TEXT,
    "mapsLink" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "VacancyListing_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "VacancyListing_key_key" ON "VacancyListing"("key");
