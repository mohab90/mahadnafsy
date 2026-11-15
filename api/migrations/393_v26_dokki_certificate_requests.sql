-- 15 Nov 2026, the owner: the Dokki branch requests the INSTITUTE certificates of a group of its clients («شهادات المعهد للدقي»). One request names a round and the clients picked
-- (each with at least 80% of the course's agreed price paid, checked on the server); customer service moves it received → printed → shipped to the branch → delivered at the branch,
-- each step dated and signed. A Dokki client's institute certificate is issued by no other path (lib/instituteCertificates.js sweep, the desk's «add») unless the branch asked for it here.
CREATE TABLE IF NOT EXISTS dokki_certificate_requests (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(36) NOT NULL DEFAULT 'branch-daqqi',
  round_id VARCHAR(36) NOT NULL,
  round_code VARCHAR(50) NULL DEFAULT NULL,
  course_id VARCHAR(36) NOT NULL,
  status ENUM('RECEIVED','PRINTED','SHIPPED','DELIVERED') NOT NULL DEFAULT 'RECEIVED',
  note VARCHAR(500) NULL DEFAULT NULL,
  requested_by VARCHAR(36) NULL DEFAULT NULL,
  requested_by_name VARCHAR(255) NULL DEFAULT NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  printed_at DATETIME NULL DEFAULT NULL,
  printed_by VARCHAR(255) NULL DEFAULT NULL,
  shipped_at DATETIME NULL DEFAULT NULL,
  shipped_by VARCHAR(255) NULL DEFAULT NULL,
  delivered_at DATETIME NULL DEFAULT NULL,
  delivered_by VARCHAR(255) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_dokki_cert_req_tenant (tenant_id, status, requested_at),
  KEY idx_dokki_cert_req_round (tenant_id, round_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dokki_certificate_request_items (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  request_id VARCHAR(36) NOT NULL,
  subscriber_id VARCHAR(36) NOT NULL,
  course_id VARCHAR(36) NOT NULL,
  paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  price DECIMAL(14,2) NOT NULL DEFAULT 0,
  completion_id VARCHAR(36) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dokki_cert_item (tenant_id, request_id, subscriber_id),
  KEY idx_dokki_cert_item_client (tenant_id, subscriber_id, course_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
