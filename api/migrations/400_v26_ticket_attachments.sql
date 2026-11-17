-- 16 Nov 2026 report, suggestion 16: a client opening a ticket from «حسابي ← الدعم» can attach a picture of the problem. It lives in its own table, not on
-- support_tickets, because the inbox lists tickets with SELECT t.* and would otherwise carry every picture in its list. `content` is a `storage:` key when a bucket
-- is set up (lib/storedFiles.js), else the compressed data URL itself (the site sends at most ~1.5 MB).
CREATE TABLE IF NOT EXISTS ticket_attachments (
  id varchar(36) NOT NULL,
  tenant_id varchar(64) NOT NULL,
  ticket_id varchar(36) NOT NULL,
  content mediumtext NOT NULL,
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  KEY idx_ticket_attachments_ticket (tenant_id, ticket_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
