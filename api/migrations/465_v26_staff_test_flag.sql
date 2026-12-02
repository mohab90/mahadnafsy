-- 2 Dec 2026 live test: test accounts («QA دور …», «Meta Reviewer TEST», «اختبار QA - محاضر») were handed problems, listed as payment executors and counted in
-- reports. A staff row now says it is a test account; routing, the executor lists and the staff reports leave it out. Which rows are test accounts is the
-- owner's call: api/tools/test-accounts.cjs marks them (dry run first).
--
-- Rollback:
--   ALTER TABLE staff DROP COLUMN is_test;

ALTER TABLE staff ADD COLUMN IF NOT EXISTS is_test TINYINT(1) NOT NULL DEFAULT 0;
