-- 取消 + 没收 Booking: when the tenant cancelled and the booking was kept.
ALTER TABLE "Contract" ADD COLUMN "bookingForfeitedAt" TIMESTAMP(3);
