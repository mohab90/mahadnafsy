-- 6 Dec 2026, code review (A4): the signed-in employee was found by the text of the email on the staff row, so whoever could edit that text could make a
-- row answer for another person's sign-in. The row now carries the sign-in account it belongs to (users.id); the request finds the employee by that id,
-- and an email that matches a row tied to another account is refused (lib/authTenant.js findActiveStaff).
--
-- Rollback: ALTER TABLE staff DROP INDEX idx_staff_tenant_user, DROP COLUMN user_id;

ALTER TABLE staff ADD COLUMN IF NOT EXISTS user_id VARCHAR(100) NULL DEFAULT NULL;
ALTER TABLE staff ADD INDEX IF NOT EXISTS idx_staff_tenant_user (tenant_id, user_id);

-- Each live account is tied to the one sign-in that holds its email today (one sign-in per email per tenant). An email held by two live staff rows is
-- left untied: the first sign-in ties it (findActiveStaff), so nothing is guessed here.
UPDATE staff s
  JOIN users u ON u.tenant_id = s.tenant_id AND LOWER(TRIM(u.email)) COLLATE utf8mb4_unicode_ci = LOWER(TRIM(s.email)) COLLATE utf8mb4_unicode_ci
   SET s.user_id = u.id
 WHERE s.user_id IS NULL AND s.deleted_at IS NULL AND COALESCE(TRIM(s.email), '') <> ''
   AND (SELECT COUNT(*) FROM (SELECT tenant_id, email, deleted_at FROM staff) twin
         WHERE twin.tenant_id = s.tenant_id AND twin.deleted_at IS NULL
           AND LOWER(TRIM(twin.email)) COLLATE utf8mb4_unicode_ci = LOWER(TRIM(s.email)) COLLATE utf8mb4_unicode_ci) = 1;
