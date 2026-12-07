-- 7 Dec 2026, the owner: the welcome carries an activation link, never a sign-in link. The page is tied to the client's account: they write their email, a code
-- comes to it, they write the code, then the password they will keep, and they land in their account. The link keeps the email being proven and when it was.
--
-- Rollback: ALTER TABLE site_activation_links DROP COLUMN pending_email, DROP COLUMN email_verified_at;

ALTER TABLE site_activation_links ADD COLUMN IF NOT EXISTS pending_email VARCHAR(255) NULL DEFAULT NULL;
ALTER TABLE site_activation_links ADD COLUMN IF NOT EXISTS email_verified_at DATETIME NULL DEFAULT NULL;
