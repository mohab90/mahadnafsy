-- 1 Dec 2026, the owner: a certificate has «مدفوع قبل السيستم» as a course has. Money a client paid for it before their payments were recorded here: it counts in what is paid
-- and what is left, and is no payment, no box and no income. paid_amount stays the whole (this, plus the payments tied to the request); written by lib/certificatePayments.js only.
-- What is already on the requests is moved here by api/tools/certificate-paid-before-the-system.cjs (dry first), not by this file.
--
-- Rollback:
--   ALTER TABLE certificate_requests DROP COLUMN prior_paid;

ALTER TABLE certificate_requests
  ADD COLUMN IF NOT EXISTS prior_paid DECIMAL(12,2) NOT NULL DEFAULT 0;
