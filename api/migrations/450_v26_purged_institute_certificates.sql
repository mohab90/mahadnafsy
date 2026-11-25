-- 25 Nov 2026, the owner: «امسح كل الشهادات اللى قبل سنه 26 … سيب بس من يوم 1-1-2026 … امسحهم تماما كشهادات انما كعملاء لاء».
-- tools/delete-institute-certificates-before-2026.cjs deletes those institute certificates (course_completions) outright. The hourly sweep
-- (lib/instituteCertificates.js) issues a certificate to every client who paid 90% of a course and holds none — it would issue each deleted one
-- again, dated today. A deleted certificate leaves its (client, course) here, and the sweep skips it; the desk can still issue one by hand.
--
-- Rollback: DROP TABLE purged_institute_certificates;   (the sweep then issues the deleted certificates again on its next run)

CREATE TABLE IF NOT EXISTS purged_institute_certificates (
  tenant_id VARCHAR(64) NOT NULL,
  subscriber_id VARCHAR(36) NOT NULL,
  course_id VARCHAR(36) NOT NULL,
  certificate_code VARCHAR(50) NULL DEFAULT NULL,
  completed_at DATETIME NULL DEFAULT NULL,
  purged_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  purged_by VARCHAR(120) NULL DEFAULT NULL,
  PRIMARY KEY (tenant_id, subscriber_id, course_id),
  KEY idx_purged_institute_code (certificate_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
