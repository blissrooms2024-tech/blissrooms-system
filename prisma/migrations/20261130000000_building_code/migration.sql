-- Short building code (PXC, GT1, 1W…) used to build Room codes like PXC250305. Add-only.
ALTER TABLE "Building" ADD COLUMN "code" TEXT;
CREATE UNIQUE INDEX "Building_code_key" ON "Building"("code");
