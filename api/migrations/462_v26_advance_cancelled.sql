-- 2 Dec 2026 live test: an approved advance that was not paid out could never be called off. CANCELLED is that state (api/routes/hr/records.js).
--
-- Rollback:
--   UPDATE salary_advances SET status='REJECTED' WHERE status='CANCELLED';
--   ALTER TABLE salary_advances MODIFY COLUMN status ENUM('PENDING','APPROVED','DISBURSED','DEDUCTED','REJECTED') NOT NULL DEFAULT 'PENDING';

ALTER TABLE salary_advances
  MODIFY COLUMN status ENUM('PENDING','APPROVED','DISBURSED','DEDUCTED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING';
