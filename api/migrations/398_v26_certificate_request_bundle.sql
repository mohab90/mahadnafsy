-- 17 Nov 2026, the owner: «اسم الكورس مش ظاهر في الشهادات الإضافية». A certificate paid on a TRACK (مسار) was recorded with course_id = NULL: the column is a foreign key to
-- courses, so a track's id cannot go in it — and the request then had no course to show or to measure the 90% on. A track gets its own column.
ALTER TABLE certificate_requests
  ADD COLUMN IF NOT EXISTS bundle_id VARCHAR(36) NULL DEFAULT NULL COMMENT 'the track (bundle) the certificate is for, when it was paid on one; course_id is then empty' AFTER course_id;
