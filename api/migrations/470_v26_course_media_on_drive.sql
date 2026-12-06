-- 6 Dec 2026, the owner: «في تفاصيل كل كورس اقدر ارفع صورة للكورس ... لازم تضغط جدا جدا ... واقدر كمان ارفع نسخه pdf للمحتوي ,,, بس الpdf والصور تروح للسيرفر الخارجي
-- اللي هو جوجل درايف». A course's picture is squeezed and kept on Google Drive (lib/courseMediaDrive.js); drive_media says which Drive file stands behind each picture
-- address /api/media/<tenant>/<name>.webp, so only those files are ever read back for the site. A course's PDF is squeezed and kept on Drive too: drive_file_id.
--
-- Rollback (the Drive files stay where they are):
--   DROP TABLE drive_media; ALTER TABLE course_documents DROP COLUMN drive_file_id, DROP COLUMN original_bytes;

CREATE TABLE IF NOT EXISTS drive_media (
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  name VARCHAR(40) NOT NULL,
  file_id VARCHAR(128) NOT NULL,
  mime VARCHAR(60) NOT NULL DEFAULT 'image/webp',
  size_bytes INT NOT NULL DEFAULT 0,
  original_bytes INT NULL DEFAULT NULL,
  created_by VARCHAR(160) NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE course_documents
  ADD COLUMN IF NOT EXISTS drive_file_id VARCHAR(128) NULL DEFAULT NULL AFTER stored_name,
  ADD COLUMN IF NOT EXISTS original_bytes BIGINT NULL DEFAULT NULL AFTER size_bytes;
