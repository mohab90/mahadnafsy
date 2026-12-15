-- 15 Dec 2026, test report item 52: a website enquiry was tied to a client's file on its own whenever the phone or email matched, so anyone
-- who typed a client's number opened a conversation on that client's file. The enquiry now keeps the match as a suggestion only; the
-- employee who knows the caller links it from the inbox (PUT /api/admin/tickets/:id/link-client). Empty for every older ticket.
--
-- Rollback: ALTER TABLE support_tickets DROP COLUMN suggested_subscriber_id;

ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS suggested_subscriber_id VARCHAR(36) NULL DEFAULT NULL AFTER subscriber_id;
