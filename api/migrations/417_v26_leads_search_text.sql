-- 18 Nov 2026, speed: the client database and the system search looked a lead up by folding every lead's name (about ten REPLACEs) and lower-casing its e-mail and code in every scan:
-- 5 s a scan at 550,000 leads, and the screen scans four times (24 s). search_text is that same folded text (name, e-mail, code, apart by CHAR(1)), computed by the database
-- and held in an index that also carries the columns the count asks (hidden, status, merged, deleted), so a «contains» search is counted from the index alone (1 s). The expression is lib/searchText.js foldedSql('name') + LOWER(email) + LOWER(client_code).
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS search_text VARCHAR(400) AS (LEFT(CONCAT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(COALESCE(name, '')), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا'), 'ى', 'ي'), 'ة', 'ه'), 'ؤ', 'و'), 'ئ', 'ي'), CHAR(1), LOWER(COALESCE(email, '')), CHAR(1), LOWER(COALESCE(client_code, ''))), 400)) VIRTUAL,
  ADD INDEX IF NOT EXISTS idx_leads_tenant_search (tenant_id, search_text, hidden, status, merged_into_lead_id, deleted_at);
