-- 30 Nov 2026, the owner: posts for the Facebook page and the Instagram account, written, scheduled and published from the system (lib/socialPublisher.js).
-- One row per post; `results` holds, per target, what Meta answered. A target whose answer never came is UNKNOWN and is never sent again by itself.
--
-- Rollback:
--   DROP TABLE social_posts;

CREATE TABLE IF NOT EXISTS social_posts (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant-default',
  message TEXT NOT NULL,
  image_url VARCHAR(255) NULL DEFAULT NULL,
  targets VARCHAR(60) NOT NULL,
  scheduled_at DATETIME NOT NULL,
  status ENUM('SCHEDULED','PUBLISHING','PUBLISHED','PARTIAL','FAILED','CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
  results TEXT NULL,
  published_at DATETIME NULL DEFAULT NULL,
  created_by VARCHAR(64) NULL DEFAULT NULL,
  created_by_name VARCHAR(160) NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_social_posts_due (status, scheduled_at),
  KEY idx_social_posts_list (tenant_id, scheduled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
