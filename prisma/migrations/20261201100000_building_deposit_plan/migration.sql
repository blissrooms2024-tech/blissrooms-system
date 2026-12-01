-- 押金规则 per building (Chloe, 1 Dec 2026). Add-only: a new nullable column, nothing removed.
-- null = STANDARD: 押金 1 个月 · 水电押金半个月 · Admin Fee RM200 (every other building, and any
-- new one). Boss / Admin can change a building's plan on 楼盘 → 押金规则.
ALTER TABLE "Building" ADD COLUMN "depositPlan" TEXT;

-- Pixel City、Nikka City: 押金 2 个月 · 水电押金半个月 · Admin Fee RM250
UPDATE "Building" SET "depositPlan" = 'TWO_MONTHS'
WHERE "code" IN ('PXC', 'NCS') OR "name" ~* 'pixel|piksel' OR "name" ~* 'nikka\s*city';

-- Midah Ria、1 World: 押金 2 个月 · 不收水电押金 · Admin Fee RM200
UPDATE "Building" SET "depositPlan" = 'TWO_MONTHS_NO_UTILITIES'
WHERE "code" IN ('MR', '1W') OR "name" ~* 'midah' OR "name" ~* '^\s*(1|one)\s*world';
