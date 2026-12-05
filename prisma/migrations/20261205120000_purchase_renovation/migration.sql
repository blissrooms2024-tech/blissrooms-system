-- 采购员 PURCHASER、装修部 RENOVATION 身份；新单位进度 UnitSetup、采购 PurchaseRequest
-- (docs/RULES.md 第 23、24 条). Additive only — the version before keeps working.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'PURCHASER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'RENOVATION';

-- CreateTable
CREATE TABLE "UnitSetup" (
    "id" TEXT NOT NULL,
    "setupCode" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "targetDate" TIMESTAMP(3),
    "ownerId" TEXT,
    "ownerName" TEXT,
    "notes" TEXT,
    "steps" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "UnitSetup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseRequest" (
    "id" TEXT NOT NULL,
    "purchaseCode" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "requestedByName" TEXT NOT NULL,
    "propertyId" TEXT,
    "setupId" TEXT,
    "title" TEXT NOT NULL,
    "details" TEXT,
    "category" "ExpenseCategory" NOT NULL DEFAULT 'FURNITURE',
    "estAmount" DECIMAL(10,2) NOT NULL,
    "neededBy" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedByName" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "amount" DECIMAL(10,2),
    "merchant" TEXT,
    "receiptNo" TEXT,
    "purchaseDate" TIMESTAMP(3),
    "receipts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "paidFrom" TEXT,
    "boughtById" TEXT,
    "boughtByName" TEXT,
    "expenseId" TEXT,
    "history" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UnitSetup_setupCode_key" ON "UnitSetup"("setupCode");

-- CreateIndex
CREATE INDEX "UnitSetup_status_idx" ON "UnitSetup"("status");

-- CreateIndex
CREATE INDEX "UnitSetup_propertyId_idx" ON "UnitSetup"("propertyId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseRequest_purchaseCode_key" ON "PurchaseRequest"("purchaseCode");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseRequest_expenseId_key" ON "PurchaseRequest"("expenseId");

-- CreateIndex
CREATE INDEX "PurchaseRequest_status_idx" ON "PurchaseRequest"("status");

-- CreateIndex
CREATE INDEX "PurchaseRequest_propertyId_idx" ON "PurchaseRequest"("propertyId");

-- CreateIndex
CREATE INDEX "PurchaseRequest_setupId_idx" ON "PurchaseRequest"("setupId");

-- AddForeignKey
ALTER TABLE "UnitSetup" ADD CONSTRAINT "UnitSetup_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseRequest" ADD CONSTRAINT "PurchaseRequest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseRequest" ADD CONSTRAINT "PurchaseRequest_setupId_fkey" FOREIGN KEY ("setupId") REFERENCES "UnitSetup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseRequest" ADD CONSTRAINT "PurchaseRequest_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE SET NULL ON UPDATE CASCADE;

