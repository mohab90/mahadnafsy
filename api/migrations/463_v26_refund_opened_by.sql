-- 2 Dec 2026 live test: one person opened a refund request and approved it. Payments already refuse that (PAYMENT_SELF_APPROVAL); a refund now knows who opened
-- it (api/routes/admin-utils.js createRefundByAdmin) and its approval is refused to them (api/routes/finance/refunds.js). Old rows have none and are not held.
--
-- Rollback:
--   ALTER TABLE refund_requests DROP COLUMN created_by;

ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS created_by VARCHAR(100) NULL DEFAULT NULL;
