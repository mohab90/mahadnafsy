-- 7 Dec 2026, code review (P5): a refund row was tied to the payment it gave back only by the words of its note («استرداد من دفعة <id>»), searched with
-- LIKE '%…%' over every payment of the client inside a locked transaction; a note edited by hand lost the link. The row now names its payment.
--
-- Rollback: ALTER TABLE payments DROP INDEX idx_payments_refund_of, DROP COLUMN refund_of_payment_id;

ALTER TABLE payments ADD COLUMN IF NOT EXISTS refund_of_payment_id VARCHAR(100) NULL DEFAULT NULL;
ALTER TABLE payments ADD INDEX IF NOT EXISTS idx_payments_refund_of (tenant_id, refund_of_payment_id);

-- The refunds already written: the id after «من دفعة » up to the next space (an id holds none). Only where that payment exists, so a garbled note links nothing.
UPDATE payments r
  JOIN payments p ON p.tenant_id = r.tenant_id
                 AND p.id = SUBSTRING_INDEX(SUBSTRING_INDEX(r.note, 'من دفعة ', -1), ' ', 1)
   SET r.refund_of_payment_id = p.id
 WHERE r.source = 'refund' AND r.amount < 0 AND r.refund_of_payment_id IS NULL AND r.note LIKE '%من دفعة %';
