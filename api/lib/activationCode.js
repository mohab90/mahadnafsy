'use strict';

/**
 * The code (OTP) in a new online client's welcome message (6 Dec 2026, the owner: «الرساله دي كمان يكون فيها otp علي الرقم والسيستم يعمل صفحه مخصصه ... يدخل الotp
 * ويدخل ايميل وباسورد للحساب بتاعه ... وبمجرد ما ياكدهم الصفحه تحوله اتوماتك للكورس بتاعه»). Six digits from a CSPRNG, kept only as an HMAC bound to its link; five
 * wrong tries lock it until a new one is sent; a new one at most every minute and five times per link. Sent on WhatsApp to the client's own number, so the code
 * proves the number as well as the link does.
 */

const crypto = require('node:crypto');
const { resolveSecret } = require('./secretResolver');

const MAX_ATTEMPTS = 5;
const MAX_RESENDS = 5;
const RESEND_AFTER_SECONDS = 60;

const makeCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

function codeHash(tokenHash, code) {
  const secret = String(resolveSecret('OTP_HMAC_SECRET') || resolveSecret('JWT_SECRET') || '');
  if (secret.length < 16) throw new Error('OTP signing secret is not configured');
  return crypto.createHmac('sha256', secret).update(`${tokenHash}\0activation\0${String(code).trim()}`).digest('hex');
}

const cleanCode = value => String(value || '').replace(/[\s-]/g, '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/** Whether `code` is this link's code (constant time). A link made before codes existed has none and needs none. */
function codeMatches(link, code) {
  if (!link.code_hash) return true;
  const given = cleanCode(code);
  if (!/^\d{6}$/.test(given)) return false;
  const a = Buffer.from(codeHash(link.token_hash, given), 'hex');
  const b = Buffer.from(String(link.code_hash), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** The line added to a welcome whose wording (the owner's own template) does not place the code itself. */
const codeLine = code => `كود التفعيل بتاعك: ${code}`;

module.exports = { MAX_ATTEMPTS, MAX_RESENDS, RESEND_AFTER_SECONDS, makeCode, codeHash, codeMatches, cleanCode, codeLine };
