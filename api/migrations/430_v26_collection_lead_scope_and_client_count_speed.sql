-- 22 Nov 2026, two slow reads at production scale (lab: 600,000 leads, 30,000 clients).
--
-- 1. The collection officer's lead scope («الليدات المعينة له» + the lead behind each client he collects from) was
--      lead.assigned_cs_id = me OR lead.id IN (SELECT lead_id FROM subscribers WHERE assigned_cs_id = me)
--    and an OR with a subquery cannot use an index: every lead of the table was read, 4-8 s on every collection list, count and counter, an officer with nothing
--    included. leads.client_cs_id names the collection officer of the lead's clients, so the scope is two index lookups (lib/leadAccess.js):
--      NULL  the lead has no client with an officer;   the officer's id  all its clients have that officer;   '*'  they have different officers (the scope then asks
--      the subscribers table for that lead, as before).
--    It is kept by triggers on subscribers (an insert, a change of the officer or of the lead, a delete) and by a trigger on leads for a lead written after its client,
--    so every writer is covered — the routes, the imports, the scripts. A lead's updated_at is kept as it was: nothing about the lead changed.
--
-- 2. GET /api/admin/subscribers/count worked out each client's status from the crm_json blob row by row (JSON_VALID / JSON_CONTAINS_PATH / JSON_EXTRACT on 30,000
--    rows) and had to read the rows to do it. subscribers.client_status_shown is that same expression (lib/crmColumns.js ownedSql: the blob's clientStatus while the
--    blob still has it, else the column) kept by the database, and the index below holds everything the count reads, so it is answered from the index alone.
--
-- Rollback: DROP the four trg_subscribers_lead_cs_* / trg_leads_client_cs_insert triggers, then the column leads.client_cs_id and its index, subscribers.client_status_shown
-- and its index; lib/leadAccess.js and routes/admin/stafflists.js must be rolled back with them.

ALTER TABLE leads ADD COLUMN IF NOT EXISTS client_cs_id VARCHAR(36) NULL DEFAULT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_client_cs ON leads (client_cs_id);

ALTER TABLE subscribers ADD COLUMN IF NOT EXISTS client_status_shown VARCHAR(100) GENERATED ALWAYS AS (LEFT(CASE WHEN JSON_VALID(crm_json) AND JSON_CONTAINS_PATH(crm_json,'one','$.clientStatus') THEN COALESCE(JSON_UNQUOTE(JSON_EXTRACT(crm_json,'$.clientStatus')),'') ELSE COALESCE(client_status,'') END, 100)) STORED;
CREATE INDEX IF NOT EXISTS idx_subscribers_status_cover ON subscribers (tenant_id, deleted_at, is_active, client_status_shown, email, branch);

-- The triggers first, then the backfill, so a client written while it runs is not missed.
CREATE OR REPLACE TRIGGER trg_subscribers_lead_cs_insert AFTER INSERT ON subscribers FOR EACH ROW
  UPDATE leads SET updated_at = updated_at, client_cs_id = (
    SELECT CASE COUNT(DISTINCT NULLIF(s.assigned_cs_id, '')) WHEN 0 THEN NULL WHEN 1 THEN MIN(NULLIF(s.assigned_cs_id, '')) ELSE '*' END
      FROM subscribers s WHERE s.tenant_id = NEW.tenant_id AND s.lead_id = NEW.lead_id)
  WHERE id = NEW.lead_id AND tenant_id = NEW.tenant_id;

CREATE OR REPLACE TRIGGER trg_subscribers_lead_cs_update AFTER UPDATE ON subscribers FOR EACH ROW
  UPDATE leads SET updated_at = updated_at, client_cs_id = (
    SELECT CASE COUNT(DISTINCT NULLIF(s.assigned_cs_id, '')) WHEN 0 THEN NULL WHEN 1 THEN MIN(NULLIF(s.assigned_cs_id, '')) ELSE '*' END
      FROM subscribers s WHERE s.tenant_id = NEW.tenant_id AND s.lead_id = NEW.lead_id)
  WHERE id = NEW.lead_id AND tenant_id = NEW.tenant_id
    AND (NOT (NEW.assigned_cs_id <=> OLD.assigned_cs_id) OR NOT (NEW.lead_id <=> OLD.lead_id) OR NOT (NEW.tenant_id <=> OLD.tenant_id));

-- A client moved off a lead (or to another tenant) leaves that lead's officer to be worked out again without it.
CREATE OR REPLACE TRIGGER trg_subscribers_lead_cs_moved AFTER UPDATE ON subscribers FOR EACH ROW
  UPDATE leads SET updated_at = updated_at, client_cs_id = (
    SELECT CASE COUNT(DISTINCT NULLIF(s.assigned_cs_id, '')) WHEN 0 THEN NULL WHEN 1 THEN MIN(NULLIF(s.assigned_cs_id, '')) ELSE '*' END
      FROM subscribers s WHERE s.tenant_id = OLD.tenant_id AND s.lead_id = OLD.lead_id)
  WHERE id = OLD.lead_id AND tenant_id = OLD.tenant_id
    AND (NOT (NEW.lead_id <=> OLD.lead_id) OR NOT (NEW.tenant_id <=> OLD.tenant_id));

CREATE OR REPLACE TRIGGER trg_subscribers_lead_cs_delete AFTER DELETE ON subscribers FOR EACH ROW
  UPDATE leads SET updated_at = updated_at, client_cs_id = (
    SELECT CASE COUNT(DISTINCT NULLIF(s.assigned_cs_id, '')) WHEN 0 THEN NULL WHEN 1 THEN MIN(NULLIF(s.assigned_cs_id, '')) ELSE '*' END
      FROM subscribers s WHERE s.tenant_id = OLD.tenant_id AND s.lead_id = OLD.lead_id)
  WHERE id = OLD.lead_id AND tenant_id = OLD.tenant_id;

CREATE OR REPLACE TRIGGER trg_leads_client_cs_insert BEFORE INSERT ON leads FOR EACH ROW
  SET NEW.client_cs_id = (
    SELECT CASE COUNT(DISTINCT NULLIF(s.assigned_cs_id, '')) WHEN 0 THEN NULL WHEN 1 THEN MIN(NULLIF(s.assigned_cs_id, '')) ELSE '*' END
      FROM subscribers s WHERE s.tenant_id = NEW.tenant_id AND s.lead_id = NEW.id);

UPDATE leads l
  JOIN (SELECT tenant_id, lead_id,
               CASE COUNT(DISTINCT cs) WHEN 1 THEN MIN(cs) ELSE '*' END AS cs
          FROM (SELECT tenant_id, lead_id, NULLIF(assigned_cs_id, '') AS cs FROM subscribers WHERE lead_id IS NOT NULL) x
         WHERE cs IS NOT NULL
         GROUP BY tenant_id, lead_id) c ON c.lead_id = l.id AND c.tenant_id = l.tenant_id
   SET l.client_cs_id = c.cs, l.updated_at = l.updated_at;
