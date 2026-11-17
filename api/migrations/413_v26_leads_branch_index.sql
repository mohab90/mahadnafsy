-- 18 Nov 2026, audit fixes: «الفروع» in the settings lists what is still filed under a switched-off branch (lib/disabledBranchRecords.js). With no index on the
-- branch, the newest leads of a branch were found by walking every lead by date — 1.8 s at 550,000 leads when the branch had none. This index answers it at once.
ALTER TABLE leads ADD INDEX IF NOT EXISTS idx_leads_tenant_branchkey_created (tenant_id, branch, created_at);
