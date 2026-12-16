-- 13 Dec 2026, the owner (decision 4): «احنا الاجازات الجمعه فقط من كل أسبوع ٣ أيام عيد الفطر ٤ أيام عيد الاضحي يوم شم النسيم أول يوم رمضان فقط كدا».
-- Fridays are the policy's weekly day off (hr_policy_versions.weekend_days_json). The other four move with the calendar, so HR enters each year's first
-- day here (lib/officialHolidays.js): one row per occasion; its days are the occasion's own count (3, 4, 1, 1). A day they cover is no working day —
-- the fingerprint sheet and the daily absence job never mark anyone absent on it.
--
-- Rollback: DROP TABLE IF EXISTS official_holidays;

CREATE TABLE IF NOT EXISTS official_holidays (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  kind VARCHAR(20) NOT NULL,
  first_day DATE NOT NULL,
  created_by VARCHAR(255) DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_official_holiday (tenant_id, kind, first_day),
  KEY idx_official_holidays_day (tenant_id, first_day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
