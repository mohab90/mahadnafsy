-- 25 Nov 2026, the owner: a site account is tied to an old client by its phone number only once the number is proven by a WhatsApp code
-- («خليه فعلا يتاكد ان هو الرقم بتاعه بكود واتس»). A signed-in client asks for that code from their account (lib/phoneVerification.js);
-- it is a code of its own kind, so it never signs anybody in and a sign-in code never proves a number for linking.
-- Rollback: DELETE FROM otp_codes WHERE type='phone_verify'; then MODIFY the enum back without it.

ALTER TABLE IF EXISTS otp_codes
  MODIFY COLUMN type ENUM('password_reset','2fa','login','phone_verify') NOT NULL DEFAULT 'password_reset';
