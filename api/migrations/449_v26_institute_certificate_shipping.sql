-- 25 Nov 2026, the owner: «نضيف زر في الشحن جمب كل شهاده معهد اونلاين». An institute certificate (course_completions) sent to the shipping company carries what an
-- additional certificate carries since 439: the client's detailed address, the governorate (one of Egypt's 27), the day it was sent, and the moment it was delivered.
-- The stage itself stays delivery_status ('SHIPPED' / 'DELIVERED'); these columns say it went through the shipping company, so it is on «شركة الشحن»'s sheet.
-- A certificate the Dokki request moved to SHIPPED (sent to the branch) has no governorate and is not on that sheet.
--
-- Rollback:
--   ALTER TABLE course_completions DROP INDEX idx_completion_shipping, DROP COLUMN shipping_address, DROP COLUMN shipping_governorate, DROP COLUMN shipped_at, DROP COLUMN delivered_at;

ALTER TABLE course_completions
  ADD COLUMN IF NOT EXISTS shipping_address TEXT NULL,
  ADD COLUMN IF NOT EXISTS shipping_governorate VARCHAR(40) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS shipped_at DATE NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS delivered_at DATETIME NULL DEFAULT NULL,
  ADD KEY IF NOT EXISTS idx_completion_shipping (tenant_id, shipping_governorate, shipped_at);
