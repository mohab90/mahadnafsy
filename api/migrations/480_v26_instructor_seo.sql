-- 9 Dec 2026 report, items 20 and 21: an instructor's page took its search title from the name and job title (up to 91 characters) and its description
-- from the whole bio, with nowhere to write a short one. Empty keeps the page as it was.
--
-- Rollback: ALTER TABLE therapists DROP COLUMN seo_title, DROP COLUMN seo_description;

ALTER TABLE therapists ADD COLUMN IF NOT EXISTS seo_title VARCHAR(120) NULL, ADD COLUMN IF NOT EXISTS seo_description VARCHAR(300) NULL;
