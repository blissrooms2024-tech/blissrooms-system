-- 预付租金抵扣 rows (method 'Booking Fee 抵扣') are markers for the first full month: the money is
-- the booking already recorded, and the contract's monthly amount already counts as the advance.
-- They used to carry the month's rent as both amountDue and amountPaid, so 总款 / 已收 and income
-- counted that month twice (or showed an unpaid advance as paid). Make them RM0 (docs/RULES.md 第 8 条).
UPDATE "Payment"
SET "amountDue" = 0, "amountPaid" = 0
WHERE "method" = 'Booking Fee 抵扣' AND "type" IN ('RENTAL', 'CARPARK');
