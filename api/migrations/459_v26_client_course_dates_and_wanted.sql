-- 30 Nov 2026, the owner: «مصدر المعلومه مش واحد … تاريخ بداية الكورس والنهايه». A course's dates were typed on the certificate request, on the enrolment, or on both, and
-- the certificates desk read only the request's. One row per client and item now (lib/certificateData.js): the item is the track, else the course, else — a request with
-- neither — the request itself. Filled from what was typed: the request's first (the certificate's own), then the enrolment's.
--
-- «ايقونه لما يضغط عليها الموظف تتلون بلون احمر انها مطلوبه للشحن»: a certificate in the warehouse marked as wanted, on a request and on a sheet certificate.
--
-- Rollback:
--   DROP TABLE client_course_dates;
--   ALTER TABLE certificate_requests DROP COLUMN wanted_at, DROP COLUMN wanted_by;
--   ALTER TABLE warehouse_sheet_certificates DROP COLUMN wanted_at, DROP COLUMN wanted_by;

CREATE TABLE IF NOT EXISTS client_course_dates (
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  subscriber_id VARCHAR(36) NOT NULL DEFAULT '',
  item_id VARCHAR(80) NOT NULL,
  start_date DATE NULL DEFAULT NULL,
  end_date DATE NULL DEFAULT NULL,
  updated_by VARCHAR(160) NULL DEFAULT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, subscriber_id, item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date, updated_by)
SELECT cr.tenant_id, COALESCE(cr.subscriber_id, ''), COALESCE(cr.bundle_id, cr.course_id, cr.id), MAX(cr.course_start_date), MAX(cr.course_end_date), 'migration 459'
  FROM certificate_requests cr
 WHERE cr.course_start_date IS NOT NULL OR cr.course_end_date IS NOT NULL
 GROUP BY cr.tenant_id, COALESCE(cr.subscriber_id, ''), COALESCE(cr.bundle_id, cr.course_id, cr.id)
ON DUPLICATE KEY UPDATE start_date = COALESCE(client_course_dates.start_date, VALUES(start_date)), end_date = COALESCE(client_course_dates.end_date, VALUES(end_date));

INSERT INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date, updated_by)
SELECT e.tenant_id, e.subscriber_id, e.course_id, MAX(e.course_start_date), MAX(e.course_end_date), 'migration 459'
  FROM enrollments e
 WHERE e.course_id IS NOT NULL AND e.subscriber_id IS NOT NULL AND (e.course_start_date IS NOT NULL OR e.course_end_date IS NOT NULL)
 GROUP BY e.tenant_id, e.subscriber_id, e.course_id
ON DUPLICATE KEY UPDATE start_date = COALESCE(client_course_dates.start_date, VALUES(start_date)), end_date = COALESCE(client_course_dates.end_date, VALUES(end_date));

ALTER TABLE certificate_requests
  ADD COLUMN IF NOT EXISTS wanted_at DATETIME NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS wanted_by VARCHAR(160) NULL DEFAULT NULL;

ALTER TABLE warehouse_sheet_certificates
  ADD COLUMN IF NOT EXISTS wanted_at DATETIME NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS wanted_by VARCHAR(160) NULL DEFAULT NULL;
