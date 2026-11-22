-- 23 Nov 2026, the owner: an ad on «مسار علم النفس المتكامل» brought 1000+ visitors and not one registration, and Google Analytics alone could not say where they left.
-- One row per step a visitor reaches (lib/adFunnel.js), written by POST /api/public/funnel-step. No name, phone or e-mail is kept here: a visit is a random id from a
-- first-party cookie, and user_id is filled only when the visitor signs up. Rows older than 90 days are deleted by lib/dataRetention.js (RETENTION_AD_FUNNEL_DAYS).
CREATE TABLE IF NOT EXISTS ad_funnel_events (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id    VARCHAR(64)  NOT NULL,
  visit_id     CHAR(32)     NOT NULL,
  step         VARCHAR(24)  NOT NULL,
  page_path    VARCHAR(300) NOT NULL DEFAULT '',
  utm_source   VARCHAR(100) NOT NULL DEFAULT '',
  utm_medium   VARCHAR(100) NOT NULL DEFAULT '',
  utm_campaign VARCHAR(100) NOT NULL DEFAULT '',
  has_fbclid   TINYINT(1)   NOT NULL DEFAULT 0,
  in_app       VARCHAR(8)   NOT NULL DEFAULT 'none',
  user_id      VARCHAR(36)  NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ad_funnel_range (tenant_id, created_at, step),
  KEY idx_ad_funnel_visit (tenant_id, visit_id),
  KEY idx_ad_funnel_age (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
