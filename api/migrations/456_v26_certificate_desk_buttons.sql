-- 29 Nov 2026, the owner, on the certificates desk: «كل زر ادوس عليه يتحفظ تاريخ التغير ومين نفذه», the status list goes and buttons move a certificate (في الجهة، في المخزن،
-- في الشحن، العميل استلم، مرتجع), each status has its tab, and the certificates of the warehouse sheet («دولي 26»، «محلي 26»; migration 454) move through the same tabs.
--
--   certificate_status_changes  one row per press: which certificate (a request, or a sheet row), from what, to what, who and when. The desk shows the last one on the
--                               row and the whole list on demand. (The audit trail keeps its own copy for requests; this one is for reading.)
--   warehouse_sheet_certificates gets the status a sheet certificate is in (it starts in the warehouse), the shipping details the «في الشحن» dialog takes, the day it
--                               was delivered, and who tied it to a client by hand («ربط بعميل»), so a re-import never undoes that link.
--
-- Rollback:
--   DROP TABLE certificate_status_changes;
--   ALTER TABLE warehouse_sheet_certificates DROP COLUMN status, DROP COLUMN shipping_address, DROP COLUMN shipping_governorate, DROP COLUMN shipped_at,
--     DROP COLUMN delivered_at, DROP COLUMN linked_by, DROP INDEX idx_warehouse_sheet_status;

CREATE TABLE IF NOT EXISTS certificate_status_changes (
  id BIGINT NOT NULL AUTO_INCREMENT,
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  item_kind ENUM('request','sheet') NOT NULL,
  item_id VARCHAR(36) NOT NULL,
  from_status VARCHAR(20) NULL DEFAULT NULL,
  to_status VARCHAR(20) NOT NULL,
  actor_id VARCHAR(64) NULL DEFAULT NULL,
  actor_name VARCHAR(160) NULL DEFAULT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_certificate_status_changes_item (tenant_id, item_kind, item_id, changed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE warehouse_sheet_certificates
  ADD COLUMN IF NOT EXISTS status ENUM('IN_PROGRESS','IN_WAREHOUSE','SHIPPED','DELIVERED','RETURNED') NOT NULL DEFAULT 'IN_WAREHOUSE',
  ADD COLUMN IF NOT EXISTS shipping_address TEXT NULL,
  ADD COLUMN IF NOT EXISTS shipping_governorate VARCHAR(40) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS shipped_at DATE NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS delivered_at DATETIME NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS linked_by VARCHAR(160) NULL DEFAULT NULL,
  ADD KEY IF NOT EXISTS idx_warehouse_sheet_status (tenant_id, status);
