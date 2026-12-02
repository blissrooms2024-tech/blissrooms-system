-- 「也做 Agent」: an Admin who also takes contracts as the Agent (and gets commission).
ALTER TABLE "User" ADD COLUMN "alsoAgent" BOOLEAN NOT NULL DEFAULT false;
