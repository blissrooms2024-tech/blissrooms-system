-- 会计 Accountant identity (docs/RULES.md 第 20 条). Additive only.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'ACCOUNTANT';
