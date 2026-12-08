-- 8 Dec 2026, the owner: «هل ممكن نقسم السلفة على كذا شهر ويظهر قسط كل شهر والباقي كام». An advance carries the number of months it is split over; from its
-- deduction month the payroll run takes one instalment a month (amount / installments, the last one takes the cents left), plus any instalment an earlier month
-- could not carry. 1 = the whole advance in its deduction month, as before (every existing advance).
--
-- Rollback: ALTER TABLE salary_advances DROP COLUMN installments;

ALTER TABLE salary_advances ADD COLUMN IF NOT EXISTS installments TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER recovered_amount;
