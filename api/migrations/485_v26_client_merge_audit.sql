-- 10 Dec 2026, the owner: «محتاج يبقي زر اسمه دمج انا اعرف ادمج حساب علي حساب تاني في قاعده العملاء». One row per merge the «دمج» button of
-- «قاعدة العملاء» makes (lib/clientMerge.js mergeClientFiles): who merged which file into which and why, and what «تراجع» needs to put it back
-- (snapshot_json: both files' own columns and the keys of every row that moved). The merged file itself is only closed (deleted_at, merged_into_id).
--
-- Rollback: DROP TABLE IF EXISTS client_merge_audit;

CREATE TABLE IF NOT EXISTS client_merge_audit (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  keep_id VARCHAR(36) NOT NULL,
  merged_id VARCHAR(36) NOT NULL,
  actor VARCHAR(255) DEFAULT NULL,
  reason VARCHAR(300) DEFAULT NULL,
  snapshot_json LONGTEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reverted_at DATETIME DEFAULT NULL,
  reverted_by VARCHAR(255) DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_client_merge_keep (tenant_id, keep_id, created_at),
  KEY idx_client_merge_merged (tenant_id, merged_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
