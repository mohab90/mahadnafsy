-- 19 Nov 2026, speed of «عملاء الأونلاين» and «عملاء الدقي»: what the lists read of each client (lib/staffClientsView.js clientFacts), kept
-- per client with the signature of the rows it was worked out from (lib/clientListFacts.js). A list reads these instead of reading and
-- shaping the whole scope in full (5-6 s); a client whose signature moved is worked out again. tools/rebuild-client-list-facts.cjs fills it.
CREATE TABLE IF NOT EXISTS client_list_facts (
  tenant_id VARCHAR(64) NOT NULL,
  subscriber_id VARCHAR(36) NOT NULL,
  signature CHAR(32) NOT NULL,
  sort_at DATETIME DEFAULT NULL,
  created_at DATETIME DEFAULT NULL,
  facts LONGTEXT NOT NULL,
  refreshed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, subscriber_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
