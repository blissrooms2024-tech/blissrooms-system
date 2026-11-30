-- Building codes Chloe gave (30 Nov 2026) for Room codes. Only fills a building that has no code
-- yet, when exactly one building matches the name and the code isn't used — so this can never
-- clash with codes set by hand, and a name that matches nothing simply stays blank.

UPDATE "Building" SET "code" = 'PXC'
WHERE "code" IS NULL AND "name" ~* 'pixel|piksel'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'pixel|piksel') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'PXC');

UPDATE "Building" SET "code" = 'GT1'
WHERE "code" IS NULL AND "name" ~* 'golden\s*triangle\s*(1|one)?\s*$'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'golden\s*triangle\s*(1|one)?\s*$') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'GT1');

UPDATE "Building" SET "code" = '1W'
WHERE "code" IS NULL AND "name" ~* '^\s*(1|one)\s*world'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* '^\s*(1|one)\s*world') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = '1W');

UPDATE "Building" SET "code" = 'TLA'
WHERE "code" IS NULL AND "name" ~* 'lumayan'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'lumayan') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'TLA');

UPDATE "Building" SET "code" = 'PL'
WHERE "code" IS NULL AND "name" ~* 'lestari'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'lestari') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'PL');

UPDATE "Building" SET "code" = 'MR'
WHERE "code" IS NULL AND "name" ~* 'midah'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'midah') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'MR');

UPDATE "Building" SET "code" = 'PC'
WHERE "code" IS NULL AND "name" ~* 'cemara'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'cemara') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'PC');

UPDATE "Building" SET "code" = 'PS'
WHERE "code" IS NULL AND "name" ~* 'platinum\s*splendo'
  AND (SELECT count(*) FROM "Building" WHERE "name" ~* 'platinum\s*splendo') = 1
  AND NOT EXISTS (SELECT 1 FROM "Building" WHERE "code" = 'PS');
