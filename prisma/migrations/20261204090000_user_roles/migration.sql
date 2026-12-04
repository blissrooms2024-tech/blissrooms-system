-- 多重身份 (docs/RULES.md 第 16 条): one account can hold several identities and picks one after
-- signing in. Replaces 「也是 Boss」/「也做 Agent」 on Admin accounts.
ALTER TABLE "User" ADD COLUMN "roles" "Role"[] NOT NULL DEFAULT ARRAY[]::"Role"[];

-- Everyone keeps the identity they have now…
UPDATE "User" SET "roles" = ARRAY["role"];
-- …an Admin ticked 也是 Boss / 也做 Agent gets those as identities of their own…
UPDATE "User" SET "roles" = array_append("roles", 'BOSS'::"Role") WHERE "alsoBoss" AND NOT ('BOSS'::"Role" = ANY("roles"));
UPDATE "User" SET "roles" = array_append("roles", 'AGENT'::"Role") WHERE "alsoAgent" AND NOT ('AGENT'::"Role" = ANY("roles"));
-- …and anyone who is the tenant on a contract that hasn't ended (an Agent renting a room
-- themselves) gets the 租客 identity, so their tenant pages stay reachable.
UPDATE "User" u SET "roles" = array_append(u."roles", 'TENANT'::"Role")
WHERE NOT ('TENANT'::"Role" = ANY(u."roles"))
  AND EXISTS (
    SELECT 1 FROM "Contract" c
    WHERE c."tenantId" = u."id" AND c."status" IN ('DRAFT', 'PENDING_APPROVE', 'PENDING_SIGN', 'ACTIVE', 'EXPIRING')
  );

ALTER TABLE "User" DROP COLUMN "alsoBoss";
ALTER TABLE "User" DROP COLUMN "alsoAgent";
