-- 18 Nov 2026, the owner: «اكتشف ايه اكتر الصفحات الغير مستخدمه نهائيا … نتخلص منها وتخفف الكود والعبئ». route_usage counts API routes, which a screen reaches
-- through paths built from fragments, so it cannot say which SCREEN nobody opens. This counts each opening of a panel screen, per Cairo day, per person
-- (lib/pageViews.js, from the panel's own presence beat); tools/page-usage-report.cjs reads it. A row is a day × screen × person: a few thousand a month.
CREATE TABLE IF NOT EXISTS page_views (
  day        DATE         NOT NULL,
  tenant_id  VARCHAR(64)  NOT NULL,
  page       VARCHAR(64)  NOT NULL,
  staff_key  VARCHAR(100) NOT NULL,
  role       VARCHAR(40)  NOT NULL DEFAULT '',
  opens      INT UNSIGNED NOT NULL DEFAULT 0,
  last_seen  DATETIME     NULL,
  PRIMARY KEY (day, tenant_id, page, staff_key),
  KEY idx_page_views_page (tenant_id, page, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
