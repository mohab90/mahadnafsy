-- 23 Nov 2026, the owner: the additional (external) certificates get «في المخزن» and «في الشحن». A certificate that is in the warehouse has its own state; one sent to the shipping
-- company carries the client's detailed address, the governorate (one of Egypt's 27) and the day it was sent, and appears on the shipping company's sheet until it is marked delivered.
-- «في الشحن» is the existing SHIPPED state (the order is paid → in progress → issued → in the warehouse → at the branch → shipped → delivered; RETURNED stays apart); the warehouse is the
-- one new state, added at the end of the enum so nothing is rewritten.
--
-- Rollback:
--   ALTER TABLE certificate_requests DROP COLUMN warehouse_at, DROP COLUMN shipping_address, DROP COLUMN shipping_governorate, DROP COLUMN shipped_at, DROP COLUMN delivered_at, DROP INDEX idx_certificate_shipping;
--   (and set the status back to the ten earlier values once no request is IN_WAREHOUSE)

ALTER TABLE certificate_requests
  MODIFY COLUMN status ENUM('PENDING','PRICED','PAID','IN_PROGRESS','NOT_SENT','ISSUED','SHIPPED','AT_BRANCH','DELIVERED','RETURNED','IN_WAREHOUSE') NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS warehouse_at DATETIME NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS shipping_address TEXT NULL,
  ADD COLUMN IF NOT EXISTS shipping_governorate VARCHAR(40) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS shipped_at DATE NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS delivered_at DATETIME NULL DEFAULT NULL,
  ADD KEY IF NOT EXISTS idx_certificate_shipping (tenant_id, status, shipping_governorate, shipped_at);
