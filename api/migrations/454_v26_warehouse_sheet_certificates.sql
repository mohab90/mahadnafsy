-- 28 Nov 2026, the owner: «تاب جديد اسمها شهادات المخزن ... داخل قسم الشهادات ... دولي 26 و محلي 26 ... زر اظهر دولي فقط او محلي فقط او الاتنين ... لازم تربط عندك كل شهاده بعميل
-- حقيقي علي السيستم هتعرفه من اسمه او من رقمه». The certificates the warehouse sheet holds (its two tabs «دولي 26» and «محلي 26»), one row per sheet line, each tied to the client record
-- (subscribers) it belongs to — by the number first, then by the name — or flagged: AMBIGUOUS when more than one client fits, LEAD_ONLY when only a lead has that number, UNMATCHED
-- when nobody does. Filled by tools/import-warehouse-certificates.cjs, which replaces a sheet's rows as a whole, so the sheet stays the source and an import can be run again.
-- This is the warehouse's own sheet, apart from certificate_requests (whose IN_WAREHOUSE state, migration 439, is the desk's flow for a request); nothing there is changed.
--
-- Rollback: DROP TABLE warehouse_sheet_certificates;

CREATE TABLE IF NOT EXISTS warehouse_sheet_certificates (
  id VARCHAR(36) NOT NULL DEFAULT (uuid()),
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  sheet ENUM('INTERNATIONAL','LOCAL') NOT NULL,
  sheet_row INT NOT NULL COMMENT 'the line in the sheet, the header being line 1',
  entry_date DATE NULL DEFAULT NULL,
  client_name VARCHAR(255) NOT NULL,
  course VARCHAR(500) NULL DEFAULT NULL,
  certificate_type VARCHAR(255) NULL DEFAULT NULL,
  phone VARCHAR(64) NULL DEFAULT NULL,
  address TEXT NULL,
  notes TEXT NULL,
  match_status ENUM('MATCHED','AMBIGUOUS','LEAD_ONLY','UNMATCHED') NOT NULL DEFAULT 'UNMATCHED',
  match_by ENUM('PHONE','NAME','PHONE_AND_NAME') NULL DEFAULT NULL,
  subscriber_id VARCHAR(36) NULL DEFAULT NULL,
  lead_id VARCHAR(100) NULL DEFAULT NULL,
  candidate_ids TEXT NULL COMMENT 'JSON: the client ids that fit an AMBIGUOUS row',
  imported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_warehouse_sheet_row (tenant_id, sheet, sheet_row),
  KEY idx_warehouse_sheet_match (tenant_id, sheet, match_status),
  KEY idx_warehouse_sheet_subscriber (subscriber_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
