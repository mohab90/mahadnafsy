-- How long a subscription opens a track (15 Dec 2026, the owner: «الوصول للكورس سنه لكل الكورسات … سنه ونص للمعالج النفسي المحترف
-- وسنتين ل العلاج النفسي المتكامل المشتركين الحاليين زي ما هما»). Every course stays a year (lib/entitlements.js DEFAULT_ACCESS_MONTHS),
-- «المعالج النفسي المحترف» stays a year and a half (migration 354), and «العلاج النفسي المتكامل» becomes two years.
-- Only the track's own setting changes: lib/entitlements.js reads it when a new subscription is opened, so a client already subscribed
-- keeps the end date stamped on their enrolment. By title, so it touches nothing where the track does not exist (staging, a new tenant).
UPDATE bundles SET access_months = 24
 WHERE (title LIKE '%العلاج النفسي المتكامل%' OR title LIKE '%العلاج النفسي التكاملي%')
   AND title NOT LIKE '%المعالج النفسي المحترف%'
   AND (access_months IS NULL OR access_months <> 24);

UPDATE bundles SET access_months = 18
 WHERE title LIKE '%المعالج النفسي المحترف%' AND (access_months IS NULL OR access_months = 0);

-- The home page's third feature, and the FAQ answer that reads it, promised access for life. Saved text that still says so is replaced;
-- text the owner wrote otherwise is left alone.
UPDATE tenant_settings
   SET config_json = JSON_SET(config_json, '$."home.feature3.title"', 'وصول كامل للمحتوى')
 WHERE section = 'content' AND JSON_VALID(config_json)
   AND JSON_UNQUOTE(JSON_EXTRACT(config_json, '$."home.feature3.title"')) LIKE '%مدى الحياة%';

UPDATE tenant_settings
   SET config_json = JSON_SET(config_json, '$."home.feature3.desc"', 'بعد الاشتراك بتوصل لكل المحاضرات والمراجع لمدة سنة من تاريخ اشتراكك، وسنة ونص في مسار المعالج النفسي المحترف، وسنتين في مسار العلاج النفسي المتكامل، من غير رسوم إضافية.')
 WHERE section = 'content' AND JSON_VALID(config_json)
   AND JSON_UNQUOTE(JSON_EXTRACT(config_json, '$."home.feature3.desc"')) LIKE '%مدى الحياة%';
