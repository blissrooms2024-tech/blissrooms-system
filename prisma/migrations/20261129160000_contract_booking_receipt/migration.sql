-- Proof of the booking payment the Agent uploads when opening a new contract (required for
-- new contracts from now on; older contracts simply have none). Add-only.
ALTER TABLE "Contract" ADD COLUMN "bookingReceiptLink" TEXT;
