-- 25 Nov 2026, the owner chose «مراجعة قبل النشر» for the AI autopilot (F6 of the comparison report): what it writes for the site waits for an admin's approval.
-- Community posts already wait as status='pending' in the community moderation list. A course's SEO text and a course quiz had no such state (they went straight to
-- the course page / «حسابي»), so each is kept here as a draft until it is approved (applied), edited, or rejected. kind: 'seo' | 'quiz'; status: pending | approved | rejected.
-- Rollback: DROP TABLE IF EXISTS ai_content_drafts;

CREATE TABLE IF NOT EXISTS ai_content_drafts (
  id varchar(36) NOT NULL,
  tenant_id varchar(36) NOT NULL DEFAULT 'tenant-default',
  kind varchar(20) NOT NULL,
  course_id varchar(36) NOT NULL,
  payload_json longtext NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'pending',
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  reviewed_by varchar(191) DEFAULT NULL,
  reviewed_at datetime DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_ai_drafts_queue (tenant_id, status, kind, course_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
