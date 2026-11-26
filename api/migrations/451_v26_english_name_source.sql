-- 25 Nov 2026, the owner: «خلي السيستم يعمل ترجمه ذكيه للاسم بالعربي مدام الموظف مدخلوش, وخلي في علامه تظهر الاسم دا ترجمتك ولا ادخال موظف يعني طلب من عميل».
-- The client's English name (subscribers.name_en, the one every certificate prints — lib/clientEnglishName.js) now says where it came from:
--   name_en_source  'staff' typed by an employee · 'client' asked for by the client · 'auto' made by the system (lib/englishNameAuto.js); NULL = from before this
--   name_en_auto    the exact name the system made: while name_en still equals it the name is the system's, and any path that changes name_en ends that
-- certificate_requests.name_en_source: the same for the name a request carries (a client's own request from the site is 'client').
-- english_name_translations: what the AI answered for an Arabic name, so the same name is asked once.
--
-- Rollback:
--   ALTER TABLE subscribers DROP COLUMN name_en_source, DROP COLUMN name_en_auto;
--   ALTER TABLE certificate_requests DROP COLUMN name_en_source;
--   DROP TABLE english_name_translations;

ALTER TABLE subscribers
  ADD COLUMN IF NOT EXISTS name_en_source VARCHAR(10) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS name_en_auto VARCHAR(300) NULL DEFAULT NULL;

ALTER TABLE certificate_requests
  ADD COLUMN IF NOT EXISTS name_en_source VARCHAR(10) NULL DEFAULT NULL;

CREATE TABLE IF NOT EXISTS english_name_translations (
  name_ar_key VARCHAR(191) NOT NULL,
  name_en VARCHAR(300) NOT NULL,
  method VARCHAR(10) NOT NULL DEFAULT 'ai',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (name_ar_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
