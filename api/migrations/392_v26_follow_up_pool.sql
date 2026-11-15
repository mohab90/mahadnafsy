-- 15 Nov 2026, the owner: when an employee's job ends, their leads and clients go back to sales in a tab «داتا متابعة» that the sales manager distributes.
-- followup_pool_at is the moment the row was put there (when the person who held it left) and followup_pool_from who held it; the tab lists the rows that carry it and
-- have nobody assigned, so a row leaves the tab by being assigned (nothing has to clear the mark).
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS followup_pool_at DATETIME NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS followup_pool_from VARCHAR(36) NULL DEFAULT NULL;
ALTER TABLE leads ADD INDEX IF NOT EXISTS idx_leads_followup_pool (tenant_id, followup_pool_at);
ALTER TABLE subscribers
  ADD COLUMN IF NOT EXISTS followup_pool_at DATETIME NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS followup_pool_from VARCHAR(36) NULL DEFAULT NULL;
ALTER TABLE subscribers ADD INDEX IF NOT EXISTS idx_subscribers_followup_pool (tenant_id, followup_pool_at);
