-- 几个人住: record when / by whom the number of occupants was confirmed (re-runnable).
ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "occupantsConfirmedAt" TIMESTAMP(3);
ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "occupantsConfirmedBy" TEXT;
