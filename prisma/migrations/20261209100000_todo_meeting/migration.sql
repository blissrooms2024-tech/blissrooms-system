-- 会议议程 → 派待办: which meeting a to-do was given out at.
ALTER TABLE "Todo" ADD COLUMN IF NOT EXISTS "meetingCode" TEXT;
CREATE INDEX IF NOT EXISTS "Todo_meetingCode_idx" ON "Todo"("meetingCode");
