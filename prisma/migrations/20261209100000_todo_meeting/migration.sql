-- 会议议程 → 派待办: which meeting a to-do was given out at.
ALTER TABLE "Todo" ADD COLUMN IF NOT EXISTS "meetingCode" TEXT;
CREATE INDEX IF NOT EXISTS "Todo_meetingCode_idx" ON "Todo"("meetingCode");

-- 待确认: a to-do can be written down before it's decided who does it.
ALTER TABLE "Todo" ALTER COLUMN "ownerId" DROP NOT NULL;

-- 每月重复的待办.
ALTER TABLE "Todo" ADD COLUMN IF NOT EXISTS "repeatCode" TEXT;
CREATE INDEX IF NOT EXISTS "Todo_repeatCode_idx" ON "Todo"("repeatCode");

CREATE TABLE "TodoRepeat" (
    "id" TEXT NOT NULL,
    "repeatCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "ownerId" TEXT,
    "dayOfMonth" INTEGER NOT NULL,
    "startMonth" TEXT NOT NULL,
    "lastMonth" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "meetingCode" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TodoRepeat_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TodoRepeat_repeatCode_key" ON "TodoRepeat"("repeatCode");
CREATE INDEX "TodoRepeat_active_idx" ON "TodoRepeat"("active");
ALTER TABLE "TodoRepeat" ADD CONSTRAINT "TodoRepeat_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TodoRepeat" ADD CONSTRAINT "TodoRepeat_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
