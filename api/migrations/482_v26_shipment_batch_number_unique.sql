-- 10 Dec 2026: a shipping run's number (migration 481) is one per institute. It was the largest number plus one, read before the insert, so two
-- runs made in the same moment could both be «5». The key refuses the second; the route then takes the next number.
-- Migration 481 numbered the runs that existed one by one, so no two share a number when this runs.
--
-- Rollback: ALTER TABLE shipment_batches DROP INDEX uq_shipment_batches_no;

ALTER TABLE shipment_batches ADD UNIQUE KEY IF NOT EXISTS uq_shipment_batches_no (tenant_id, batch_no);
