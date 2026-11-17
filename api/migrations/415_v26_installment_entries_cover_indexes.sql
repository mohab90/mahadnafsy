-- 18 Nov 2026, speed: the overdue-instalment figures (the management hub, «مركز الأونلاين», the overview board, the 28-day late list) read 120,000 unpaid instalments and took 1.2-1.8 s each on the
-- production-size lab, because the optimizer chose idx_entry_due (tenant, day, paid) and then read the table row of every instalment for its client and amount.
-- idx_entry_due_cover holds those two columns, so a day range is answered from the index alone; with the shorter idx_entry_due gone the unpaid sums use idx_entry_owed (0.3 s).
-- idx_entry_plan_cover holds what the 28-day rule groups by plan (the paid day, the next unpaid instalment): 1.7 s down to 1.0 s.
ALTER TABLE installment_entries
  DROP INDEX IF EXISTS idx_entry_due,
  ADD INDEX IF NOT EXISTS idx_entry_due_cover (tenant_id, due_date, paid, subscriber_id, amount, plan_id),
  ADD INDEX IF NOT EXISTS idx_entry_plan_cover (tenant_id, plan_id, seq, paid, paid_at, amount, due_date);
