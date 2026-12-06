-- 6 Dec 2026, code review (P8): the staff productivity report (lib/reportRunner.js staffProductivity) joins the activity log to the staff on the actor's email, and
-- the log had no index on the actor: a year's report read every row of the period (1.6 s on the lab's 255,000 rows). With the actor in the index it reads each
-- employee's own rows from the index alone: 488 ms -> 2 ms on the lab.
--
-- Rollback: ALTER TABLE activity_logs DROP INDEX idx_activity_logs_tenant_actor_at;

ALTER TABLE activity_logs ADD INDEX IF NOT EXISTS idx_activity_logs_tenant_actor_at (tenant_id, actor, at);
