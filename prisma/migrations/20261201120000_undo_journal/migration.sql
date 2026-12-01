-- 活动记录「恢复」and the 10-second「撤回」after a delete: what each change did, so it can be put back.
CREATE TABLE "UndoJournal" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "undoneAt" TIMESTAMP(3),
    "undoneBy" TEXT,

    CONSTRAINT "UndoJournal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "UndoJournal_createdAt_idx" ON "UndoJournal"("createdAt");

ALTER TABLE "ActivityLog" ADD COLUMN "undoId" TEXT;
