-- 6 Dec 2026, code review: a recurring expense (rent, internet ...) was posted every month with no disbursement number and from no box, so the P&L said it was paid
-- while every box still held the money. A recurring expense now names the box it is paid from; the monthly run (lib/recurringExpenseRun.js) numbers it like a
-- hand-entered expense and takes it from that box. One with no box, or whose box is short, is not posted: the administration is told instead.
--
-- Rollback: ALTER TABLE recurring_expenses DROP COLUMN box_method;

ALTER TABLE recurring_expenses ADD COLUMN IF NOT EXISTS box_method VARCHAR(100) NULL DEFAULT NULL AFTER branch_id;
