-- 10 Dec 2026, database review: a sign-in (users.id) is tied to its employee by staff.user_id (migration 474), and the signed-in employee is found
-- by it (lib/authTenant.js findActiveStaff). Nothing stopped one sign-in being tied to two staff rows: the owner opening a login for an address whose
-- sign-in already belonged to another employee (whose own email had since been edited) tied it a second time, and the sign-in then opened either
-- employee, whichever the database returned first. One sign-in is one employee in a tenant; a row with no sign-in (NULL) is not limited.
-- The route refuses such a login before it writes anything (routes/auth/staffAccounts.js, LOGIN_TIED_TO_ANOTHER_EMPLOYEE).
--
-- Live before (10 Dec 2026): 92 staff rows, 32 tied to a sign-in, 32 distinct (tenant_id, user_id) pairs: no duplicate, no empty string.
-- The unique key answers every lookup the plain idx_staff_tenant_user (same columns) did, so that one is dropped.
--
-- Rollback: ALTER TABLE staff ADD INDEX IF NOT EXISTS idx_staff_tenant_user (tenant_id, user_id), DROP INDEX IF EXISTS uq_staff_tenant_user;

ALTER TABLE staff ADD UNIQUE KEY IF NOT EXISTS uq_staff_tenant_user (tenant_id, user_id);
ALTER TABLE staff DROP INDEX IF EXISTS idx_staff_tenant_user;
