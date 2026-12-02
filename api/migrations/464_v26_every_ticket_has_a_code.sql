-- 2 Dec 2026 live test: refund requests converted from a ticket showed an empty ticket code — no ticket was ever given one. A ticket is now coded when it is
-- opened (routes/support.js, T + the first eight characters of its id); the tickets before are coded the same way here, and the refunds they became take it.
--
-- Rollback: nothing to undo — only empty codes are filled.

UPDATE IGNORE support_tickets SET ticket_code = CONCAT('T', UPPER(LEFT(id, 8))) WHERE ticket_code IS NULL OR ticket_code = '';
UPDATE refund_requests r JOIN support_tickets t ON t.id = r.ticket_id AND t.tenant_id = r.tenant_id
   SET r.ticket_code = t.ticket_code
 WHERE (r.ticket_code IS NULL OR r.ticket_code = '') AND t.ticket_code IS NOT NULL;
