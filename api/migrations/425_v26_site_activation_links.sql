-- 19 Nov 2026: a new online client whose payment is confirmed gets a WhatsApp message with a personal link that opens their account on the site
-- (lib/paymentConfirmedWhatsApp.js, routes/siteActivation.js). The link carries a random token; only its SHA-256 is kept here, it expires, and it is
-- spent the first time it makes the account. One row per payment at most (the message is queued once per payment).
CREATE TABLE IF NOT EXISTS site_activation_links (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  subscriber_id VARCHAR(36) NOT NULL,
  payment_id VARCHAR(100) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME DEFAULT NULL,
  user_id VARCHAR(36) DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_site_activation_token (token_hash),
  UNIQUE KEY uq_site_activation_payment (tenant_id, payment_id),
  KEY idx_site_activation_subscriber (tenant_id, subscriber_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
