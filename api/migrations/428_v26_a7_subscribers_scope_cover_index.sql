-- 21 Nov 2026, speed of «عملاء الأونلاين» / «عملاء الدقي» after an edit: every successful write drops the kept list of a scope's client ids (lib/httpApp.js ->
-- cacheInvalidateLocal('figures:')), and the next list reads it again with `SELECT s.id FROM subscribers s WHERE tenant_id = ? AND deleted_at IS NULL AND is_active = 1 AND
-- (the caller's branch scope) AND NOT EXISTS (a staff row with that e-mail)`. The optimizer intersected three single-column indexes and read the table row of every client
-- for the e-mail and branch: ~0.9 s at 30,000 clients. This index holds every column that query reads, so it is answered from the index alone (~0.2-0.35 s).
ALTER TABLE subscribers ADD INDEX IF NOT EXISTS idx_subscribers_scope_cover (tenant_id, deleted_at, is_active, email, branch);
