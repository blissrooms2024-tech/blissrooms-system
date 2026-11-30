-- More building codes Chloe gave (30 Nov 2026): Nikka City Sentral = NCS, Majestic Maxim = MM.
-- Same rule as before: only a building with no code, only when one building matches, code unused.

UPDATE "Building" SET "code" = 'NCS'
WHERE "code" IS NULL AND "name" ~* 'nikka'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'nikka') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'NCS');

UPDATE "Building" SET "code" = 'MM'
WHERE "code" IS NULL AND "name" ~* 'majestic|maxim'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'majestic|maxim') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'MM');
