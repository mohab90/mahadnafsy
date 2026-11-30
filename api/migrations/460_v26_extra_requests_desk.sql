-- 30 Nov 2026, the owner, «طلبات إضافية» (carnets, books and extra attestations): they are payments, and nothing said where each one is. One row per payment once it moves:
-- a carnet goes in the press / the office / shipped / at Dokki / received / returned, an online book is shipped / received / returned, a Dokki book is at the branch
-- and received. And the stock of each book at the Dokki branch: what was counted and when; what is left is that less the copies handed over since (worked out, not stored).
--
-- Rollback:
--   DROP TABLE extra_request_tracking; DROP TABLE dokki_book_stock;
--   ALTER TABLE certificate_status_changes MODIFY item_kind ENUM('request','sheet') NOT NULL;  -- after DELETE … WHERE item_kind='extra'

CREATE TABLE IF NOT EXISTS extra_request_tracking (
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  payment_id VARCHAR(100) NOT NULL,
  stage ENUM('PRINTING','OFFICE','AT_BRANCH','SHIPPED','DELIVERED','RETURNED') NOT NULL,
  item_label VARCHAR(255) NULL DEFAULT NULL,
  shipping_address TEXT NULL,
  shipping_governorate VARCHAR(40) NULL DEFAULT NULL,
  shipped_at DATE NULL DEFAULT NULL,
  delivered_at DATETIME NULL DEFAULT NULL,
  updated_by VARCHAR(160) NULL DEFAULT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, payment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dokki_book_stock (
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  item_id VARCHAR(80) NOT NULL,
  counted INT NOT NULL,
  counted_at DATETIME NOT NULL,
  counted_by VARCHAR(160) NULL DEFAULT NULL,
  PRIMARY KEY (tenant_id, item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE certificate_status_changes MODIFY item_kind ENUM('request','sheet','extra') NOT NULL, MODIFY item_id VARCHAR(100) NOT NULL;
