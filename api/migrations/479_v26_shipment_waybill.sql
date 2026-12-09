-- 9 Dec 2026, the plan the owner approved (7 Dec report, certificates and shipping): «رقم البوليصة على كل شحنة، ورسالة للعميل لما شحنته تخرج». A thing that went in
-- a shipping run carries the shipping company's waybill number; the whole parcel (the client's things in the run) gets the same one.
--
-- Rollback: ALTER TABLE shipment_batch_items DROP COLUMN waybill;

ALTER TABLE shipment_batch_items ADD COLUMN IF NOT EXISTS waybill VARCHAR(60) NULL DEFAULT NULL AFTER batch_id;
