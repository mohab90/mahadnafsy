-- 16 Nov 2026, code-quality report: «الأقساط» in the accounts adds up every unpaid instalment of the tenant in the database (lib/installmentsOverview.js). This index holds
-- what that sum reads (plan, due day, amount, client) in plan order, so the sum is one pass over the index (about 0.2 s over 270,000 unpaid instalments) instead of a read of the table rows.
ALTER TABLE installment_entries ADD INDEX IF NOT EXISTS idx_entry_owed (tenant_id, paid, plan_id, due_date, amount, subscriber_id);
