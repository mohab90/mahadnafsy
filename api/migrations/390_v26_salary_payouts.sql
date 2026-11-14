-- 14 Nov 2026, the owner: «زر صرف جنب اسم الموظف ويتحدد صرف من أي خزنة» and «في الحسابات لما نيجي نصرف مرتب لازم يسأل هو موظف ولا محاضر». A salary is paid out of a cash box through the
-- box withdrawal that already exists, and this table says whom it was for and which month, so the same month cannot be paid twice and the screens can show what was already paid:
--   payee_type 'employee'  one payroll slip (payroll_item_id); parts may be paid, never more than the slip;
--   payee_type 'lecturer'  the month's approved instructor fees, paid whole (instructor_fees.payout_id points here, their status becomes 'paid').
-- A repeated request (a double click) carries the same idempotency key and is answered with the first payout. A voided payout keeps its row (voided_at) and counts for nothing.
CREATE TABLE IF NOT EXISTS salary_payouts (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  payee_type ENUM('employee','lecturer') NOT NULL,
  staff_id VARCHAR(36) NOT NULL,
  payroll_run_id VARCHAR(36) NULL DEFAULT NULL,
  payroll_item_id VARCHAR(36) NULL DEFAULT NULL,
  period_month TINYINT UNSIGNED NOT NULL,
  period_year SMALLINT UNSIGNED NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'EGP',
  box_method VARCHAR(191) NOT NULL,
  withdrawal_id VARCHAR(36) NULL DEFAULT NULL,
  journal_entry_id VARCHAR(36) NULL DEFAULT NULL,
  idempotency_key VARCHAR(64) NULL DEFAULT NULL,
  note VARCHAR(500) NULL DEFAULT NULL,
  paid_by VARCHAR(255) NULL DEFAULT NULL,
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  voided_at DATETIME NULL DEFAULT NULL,
  voided_by VARCHAR(255) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_salary_payouts_idempotency (tenant_id, idempotency_key),
  KEY idx_salary_payouts_person (tenant_id, staff_id, period_year, period_month),
  KEY idx_salary_payouts_item (tenant_id, payroll_item_id),
  KEY idx_salary_payouts_run (tenant_id, payroll_run_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE instructor_fees
  ADD COLUMN IF NOT EXISTS payout_id VARCHAR(36) NULL DEFAULT NULL,
  ADD INDEX IF NOT EXISTS idx_instructor_fees_payout (tenant_id, payout_id);
