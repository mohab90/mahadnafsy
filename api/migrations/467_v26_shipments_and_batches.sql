-- 3 Dec 2026, the owner: «في صفحه الشهادات اعملي تاب … اسمها الشحن تجمع فيها كل شغل الشحن … وكل مرة نعمل شحن بتكون دفعه محددة بتاريخ ومحددين مين شركة الشحن».
-- A shipping run (a batch): the day it went and the company that carried it. Each shipped thing is in one batch at most — an additional certificate (request), an
-- institute certificate, a carnet/book/extra (extra) or a row brought from the old shipping sheet (imported) — and stays on its own desk's table, so a change
-- there shows on «الشحن» and the other way round (the one sheet is routes/certificates.js SHIPPING_SHEET_SQL).
-- imported_shipments: the old Google shipping sheet's rows («شحن من خدمة العملاء» and «شحن دولي»), each tied to the client it is when one is found.
--
-- Rollback:
--   DROP TABLE shipment_batch_items; DROP TABLE shipment_batches; DROP TABLE imported_shipments;

CREATE TABLE IF NOT EXISTS shipment_batches (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  shipped_on DATE NOT NULL,
  company VARCHAR(120) NULL DEFAULT NULL,
  note VARCHAR(255) NULL DEFAULT NULL,
  created_by VARCHAR(160) NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_shipment_batches_day (tenant_id, shipped_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS shipment_batch_items (
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  kind VARCHAR(16) NOT NULL,
  item_id VARCHAR(100) NOT NULL,
  batch_id VARCHAR(36) NOT NULL,
  PRIMARY KEY (tenant_id, kind, item_id),
  KEY idx_shipment_batch_items_batch (tenant_id, batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS imported_shipments (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  source VARCHAR(24) NOT NULL,
  source_row INT NOT NULL,
  subscriber_id VARCHAR(36) NULL DEFAULT NULL,
  client_name VARCHAR(190) NULL DEFAULT NULL,
  phone VARCHAR(64) NULL DEFAULT NULL,
  item VARCHAR(255) NULL DEFAULT NULL,
  address TEXT NULL,
  governorate VARCHAR(40) NULL DEFAULT NULL,
  country VARCHAR(40) NULL DEFAULT NULL,
  status ENUM('SHIPPED','DELIVERED','RETURNED') NOT NULL DEFAULT 'SHIPPED',
  shipped_at DATE NULL DEFAULT NULL,
  delivered_at DATETIME NULL DEFAULT NULL,
  note VARCHAR(255) NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_imported_shipments_row (tenant_id, source, source_row),
  KEY idx_imported_shipments_client (tenant_id, subscriber_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
