-- Chloe asked (30 Nov 2026) to hide the "Testing01" building from Agents: mark every unit in it
-- as a test unit (status 'Testing'), the same as ticking 测试单位 on the unit. Boss / Admin still
-- see it; Agents no longer see its units or rooms anywhere.
UPDATE "Property" SET "status" = 'Testing'
WHERE "buildingId" IN (SELECT "id" FROM "Building" WHERE lower(trim("name")) = 'testing01');
