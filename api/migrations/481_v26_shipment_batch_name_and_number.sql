-- 9 Dec 2026, the owner: «الدفعة تاخد اسم أو رقم أو تاريخ». A shipping run (shipment_batches) has its day and its company; it now also has a number (1, 2, 3… per institute, given when it is made)
-- and an optional name the staff type («شحنة أول الشهر»).
--
-- Rollback: ALTER TABLE shipment_batches DROP COLUMN batch_no, DROP COLUMN name;

ALTER TABLE shipment_batches ADD COLUMN IF NOT EXISTS name VARCHAR(120) NULL DEFAULT NULL AFTER company;
ALTER TABLE shipment_batches ADD COLUMN IF NOT EXISTS batch_no INT NULL DEFAULT NULL AFTER name;

-- The runs that exist are numbered in the order they were made.
UPDATE shipment_batches sb
  JOIN (SELECT id, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY created_at, id) AS n FROM shipment_batches) x ON x.id = sb.id
   SET sb.batch_no = x.n
 WHERE sb.batch_no IS NULL;
