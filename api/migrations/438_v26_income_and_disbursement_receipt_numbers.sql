-- 23 Nov 2026, the owner: every payment receipt has a gap-free numeric sequence, separately for INCOME receipts (إيراد: the money a client paid in) and DISBURSEMENT receipts
-- (صرف: an expense, a salary payout, an advance paid to an employee, a refund paid out). Both run 1, 2, 3 … for the whole institute, taken from a counter row of receipt_counters
-- (keys __INCOME__ and __DISBURSE__) inside the transaction that records the money (lib/receiptNumbers.js), so a record that rolls back gives its number back and two desks at the
-- same instant take one each, in turn. They are separate from the Dokki / Tagamoa desk numbers (receipt_no, expense_no, migrations 280/282), which stay as they are.
--
-- Existing rows are numbered in the order they were recorded (the oldest is 1), as migration 280 did for the branch receipts: income numbers go to the payments that brought money in,
-- disbursement numbers to expenses, salary payouts, advances that were disbursed, and the negative payment rows that are refunds, in one run by date. Deleted and voided rows keep
-- their numbers (they are shown as cancelled, not skipped), so the sequence has no hole. The counters then continue from the largest.
--
-- Rollback:
--   ALTER TABLE payments DROP KEY uq_payments_income_no, DROP KEY uq_payments_disbursement_no, DROP COLUMN income_no, DROP COLUMN disbursement_no;
--   ALTER TABLE expenses DROP KEY uq_expenses_disbursement_no, DROP COLUMN disbursement_no;
--   ALTER TABLE salary_payouts DROP KEY uq_salary_payouts_disbursement_no, DROP COLUMN disbursement_no;
--   ALTER TABLE salary_advances DROP KEY uq_salary_advances_disbursement_no, DROP COLUMN disbursement_no;
--   DELETE FROM receipt_counters WHERE branch IN ('__INCOME__', '__DISBURSE__');

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS income_no INT NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS disbursement_no INT NULL DEFAULT NULL,
  ADD UNIQUE KEY IF NOT EXISTS uq_payments_income_no (tenant_id, income_no),
  ADD UNIQUE KEY IF NOT EXISTS uq_payments_disbursement_no (tenant_id, disbursement_no);

ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS disbursement_no INT NULL DEFAULT NULL,
  ADD UNIQUE KEY IF NOT EXISTS uq_expenses_disbursement_no (tenant_id, disbursement_no);

ALTER TABLE salary_payouts
  ADD COLUMN IF NOT EXISTS disbursement_no INT NULL DEFAULT NULL,
  ADD UNIQUE KEY IF NOT EXISTS uq_salary_payouts_disbursement_no (tenant_id, disbursement_no);

ALTER TABLE salary_advances
  ADD COLUMN IF NOT EXISTS disbursement_no INT NULL DEFAULT NULL,
  ADD UNIQUE KEY IF NOT EXISTS uq_salary_advances_disbursement_no (tenant_id, disbursement_no);

UPDATE payments p
  JOIN (SELECT id, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY created_at, `date`, id) AS rn FROM payments WHERE amount >= 0) ordered ON ordered.id = p.id
   SET p.income_no = ordered.rn
 WHERE p.income_no IS NULL AND p.amount >= 0;

-- one run by date across the four sources of money paid out
UPDATE payments p
  JOIN (
    SELECT src_id, src, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY at_time, src, src_id) AS rn FROM (
      SELECT tenant_id, id AS src_id, 'a' AS src, created_at AS at_time FROM payments WHERE amount < 0
      UNION ALL SELECT tenant_id, id, 'b', created_at FROM expenses
      UNION ALL SELECT tenant_id, id, 'c', paid_at FROM salary_payouts
      UNION ALL SELECT tenant_id, id, 'd', COALESCE(disbursed_at, created_at) FROM salary_advances WHERE status IN ('DISBURSED', 'DEDUCTED')
    ) every
  ) ordered ON ordered.src_id = p.id AND ordered.src = 'a'
   SET p.disbursement_no = ordered.rn
 WHERE p.amount < 0 AND p.disbursement_no IS NULL;

UPDATE expenses x
  JOIN (
    SELECT src_id, src, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY at_time, src, src_id) AS rn FROM (
      SELECT tenant_id, id AS src_id, 'a' AS src, created_at AS at_time FROM payments WHERE amount < 0
      UNION ALL SELECT tenant_id, id, 'b', created_at FROM expenses
      UNION ALL SELECT tenant_id, id, 'c', paid_at FROM salary_payouts
      UNION ALL SELECT tenant_id, id, 'd', COALESCE(disbursed_at, created_at) FROM salary_advances WHERE status IN ('DISBURSED', 'DEDUCTED')
    ) every
  ) ordered ON ordered.src_id = x.id AND ordered.src = 'b'
   SET x.disbursement_no = ordered.rn
 WHERE x.disbursement_no IS NULL;

UPDATE salary_payouts s
  JOIN (
    SELECT src_id, src, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY at_time, src, src_id) AS rn FROM (
      SELECT tenant_id, id AS src_id, 'a' AS src, created_at AS at_time FROM payments WHERE amount < 0
      UNION ALL SELECT tenant_id, id, 'b', created_at FROM expenses
      UNION ALL SELECT tenant_id, id, 'c', paid_at FROM salary_payouts
      UNION ALL SELECT tenant_id, id, 'd', COALESCE(disbursed_at, created_at) FROM salary_advances WHERE status IN ('DISBURSED', 'DEDUCTED')
    ) every
  ) ordered ON ordered.src_id = s.id AND ordered.src = 'c'
   SET s.disbursement_no = ordered.rn
 WHERE s.disbursement_no IS NULL;

UPDATE salary_advances a
  JOIN (
    SELECT src_id, src, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY at_time, src, src_id) AS rn FROM (
      SELECT tenant_id, id AS src_id, 'a' AS src, created_at AS at_time FROM payments WHERE amount < 0
      UNION ALL SELECT tenant_id, id, 'b', created_at FROM expenses
      UNION ALL SELECT tenant_id, id, 'c', paid_at FROM salary_payouts
      UNION ALL SELECT tenant_id, id, 'd', COALESCE(disbursed_at, created_at) FROM salary_advances WHERE status IN ('DISBURSED', 'DEDUCTED')
    ) every
  ) ordered ON ordered.src_id = a.id AND ordered.src = 'd'
   SET a.disbursement_no = ordered.rn
 WHERE a.disbursement_no IS NULL AND a.status IN ('DISBURSED', 'DEDUCTED');

INSERT INTO receipt_counters (tenant_id, branch, last_no)
  SELECT tenant_id, '__INCOME__', MAX(income_no) FROM payments WHERE income_no IS NOT NULL GROUP BY tenant_id
  ON DUPLICATE KEY UPDATE last_no = GREATEST(last_no, VALUES(last_no));

INSERT INTO receipt_counters (tenant_id, branch, last_no)
  SELECT tenant_id, '__DISBURSE__', MAX(no) FROM (
    SELECT tenant_id, disbursement_no AS no FROM payments WHERE disbursement_no IS NOT NULL
    UNION ALL SELECT tenant_id, disbursement_no FROM expenses WHERE disbursement_no IS NOT NULL
    UNION ALL SELECT tenant_id, disbursement_no FROM salary_payouts WHERE disbursement_no IS NOT NULL
    UNION ALL SELECT tenant_id, disbursement_no FROM salary_advances WHERE disbursement_no IS NOT NULL
  ) every GROUP BY tenant_id
  ON DUPLICATE KEY UPDATE last_no = GREATEST(last_no, VALUES(last_no));
