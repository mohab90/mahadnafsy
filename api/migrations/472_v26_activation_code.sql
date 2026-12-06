-- 6 Dec 2026, the owner: the welcome message to a new online client carries a code (OTP) on their number besides the link, and the activation page asks for the code,
-- an email and a password, then opens their course. code_hash is the code's HMAC (never the code), code_attempts counts wrong tries (5 lock the code until a new one
-- is sent), code_sent_at and code_resends pace «ابعتلي كود جديد». A link made before this has no code_hash and opens as before.
--
-- Rollback: ALTER TABLE site_activation_links DROP COLUMN code_hash, DROP COLUMN code_attempts, DROP COLUMN code_sent_at, DROP COLUMN code_resends;

ALTER TABLE site_activation_links
  ADD COLUMN IF NOT EXISTS code_hash CHAR(64) NULL DEFAULT NULL AFTER token_hash,
  ADD COLUMN IF NOT EXISTS code_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER code_hash,
  ADD COLUMN IF NOT EXISTS code_sent_at DATETIME NULL DEFAULT NULL AFTER code_attempts,
  ADD COLUMN IF NOT EXISTS code_resends TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER code_sent_at;
