-- 续约跟进 (docs/RULES.md 第 18 条): a new table only, nothing existing changes.
CREATE TABLE "RenewalFollowUp" (
    "id" TEXT NOT NULL,
    "followUpCode" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "method" TEXT,
    "contactedOn" TIMESTAMP(3),
    "nextOn" TIMESTAMP(3),
    "months" INTEGER,
    "note" TEXT,
    "ownerId" TEXT,
    "ownerName" TEXT,
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RenewalFollowUp_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RenewalFollowUp_followUpCode_key" ON "RenewalFollowUp"("followUpCode");
CREATE INDEX "RenewalFollowUp_contractId_createdAt_idx" ON "RenewalFollowUp"("contractId", "createdAt");
CREATE INDEX "RenewalFollowUp_nextOn_idx" ON "RenewalFollowUp"("nextOn");

ALTER TABLE "RenewalFollowUp" ADD CONSTRAINT "RenewalFollowUp_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
