-- 16 Nov 2026, the owner: a cash box can be deleted. A box with no movement and no balance is removed from the institute's list; one that has history is never lost — it is
-- ARCHIVED here (hidden from the boxes screen and the pickers while it holds nothing), and its payments, withdrawals and expenses stay readable under its name.
CREATE TABLE IF NOT EXISTS box_archive (
  tenant_id VARCHAR(64) NOT NULL,
  method VARCHAR(191) NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'EGP',
  archived_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_by VARCHAR(255) NULL DEFAULT NULL,
  PRIMARY KEY (tenant_id, method, currency)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE box_balance_events
  MODIFY kind ENUM('reset','set_balance','set_total','reset_all','withdraw','transfer','merge','void_withdrawal','box_deleted','box_archived') NOT NULL;
