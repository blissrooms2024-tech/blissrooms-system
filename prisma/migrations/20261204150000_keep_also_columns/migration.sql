-- Put 「也是 Boss」/「也做 Agent」 back: the version before 多重身份 (still live while this branch is
-- only a Preview — and Preview builds migrate the same database) reads them. Filled from roles so
-- nothing changes for it. The new code never reads or writes them; drop them once it's live.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "alsoBoss" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "alsoAgent" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" SET "alsoBoss" = true WHERE "role" = 'ADMIN' AND 'BOSS'::"Role" = ANY("roles");
UPDATE "User" SET "alsoAgent" = true WHERE "role" = 'ADMIN' AND 'AGENT'::"Role" = ANY("roles");
