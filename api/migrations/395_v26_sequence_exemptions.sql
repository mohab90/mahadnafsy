-- 16 Nov 2026, the owner: the receipts/expenses sequence check must not warn for (a) an expense that moved to another branch and was renumbered, (b) a receipt or expense deleted by
-- the owner/admin. Each such number is written here when it happens; the check skips a number listed here. A deletion by anyone else leaves no row, so it stays flagged.
CREATE TABLE IF NOT EXISTS sequence_exemptions (
  tenant_id VARCHAR(64) NOT NULL,
  kind ENUM('receipt','expense') NOT NULL,
  branch VARCHAR(32) NOT NULL,
  number INT NOT NULL,
  reason VARCHAR(32) NOT NULL,
  created_by VARCHAR(255) NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, kind, branch, number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
