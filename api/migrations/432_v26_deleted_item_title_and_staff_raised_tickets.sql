-- 22 Nov 2026, two owner decisions.
--
-- A) «حذف كورس أو مسار عليه شهادات»: the course_completions → courses foreign key went in migration 420, so a deleted course or track left its issued
-- certificates with no title. The delete now asks what the certificates do: keep the deleted item's name (this snapshot, written on the rows in the same
-- transaction as the delete, and read only when the item itself is gone) or move to another existing course or track. NULL on every row until then.
--
-- B) A problem a staff member raises about a client is not the client's to see in «حسابي ← الدعم». created_by_* only exists since migration 267 and is empty for
-- the other ways a ticket is born, so one explicit flag marks it. Staff-raised: created_by is set, or (older rows) no source and the employee made the «created» event.
-- Tickets the client wrote, the assistant opened, a rating opened or a converted contact message stay 0.
--
-- Rollback: ALTER TABLE support_tickets DROP COLUMN raised_by_staff; ALTER TABLE certificate_requests DROP COLUMN item_title, DROP COLUMN item_title_en, DROP COLUMN item_is_track;
--           ALTER TABLE course_completions DROP COLUMN item_title, DROP COLUMN item_title_en, DROP COLUMN item_hours, DROP COLUMN item_is_track;

ALTER TABLE course_completions
  ADD COLUMN IF NOT EXISTS item_title VARCHAR(500) NULL DEFAULT NULL COMMENT 'the deleted course or track title, kept when the admin chose to keep the name',
  ADD COLUMN IF NOT EXISTS item_title_en VARCHAR(500) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS item_hours DOUBLE NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS item_is_track TINYINT(1) NULL DEFAULT NULL;

ALTER TABLE certificate_requests
  ADD COLUMN IF NOT EXISTS item_title VARCHAR(500) NULL DEFAULT NULL COMMENT 'the deleted course or track title, kept when the admin chose to keep the name',
  ADD COLUMN IF NOT EXISTS item_title_en VARCHAR(500) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS item_is_track TINYINT(1) NULL DEFAULT NULL;

ALTER TABLE support_tickets
  ADD COLUMN IF NOT EXISTS raised_by_staff TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = an employee raised it about the client; the client never sees it';

UPDATE support_tickets t SET t.raised_by_staff = 1
 WHERE t.raised_by_staff = 0
   AND (t.created_by_id IS NOT NULL OR t.created_by_name IS NOT NULL
        OR (t.source_type IS NULL AND EXISTS (SELECT 1 FROM ticket_events e WHERE e.ticket_id = t.id AND e.event_type = 'created' AND e.actor_id IS NOT NULL)));
