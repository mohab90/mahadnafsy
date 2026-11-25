'use strict';

// A signed-in client proves the WhatsApp number on their account (25 Nov 2026, the owner: «خليه فعلا يتاكد ان هو الرقم بتاعه بكود واتس»).
// The number typed at sign-up is only a claim: until it is proven, it ties the account to no client record (lib/autoLinkAccounts.js,
// lib/subscriberIdentity.js), so somebody who types an old client's number does not see that client's courses, payments or certificates.
// Proving it sets users.phone_verified_at and links the account to the client who holds that number straight away.

const crypto = require('crypto');
const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { sendWhatsApp } = require('./whatsapp');
const { resolveSecret } = require('./secretResolver');
const logger = require('./logger');

const CODE_TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const CODES_PER_HOUR = 5;
const RESEND_SECONDS = 60;

const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, code });

function hashCode({ tenantId, userId, phone, code }) {
  // The secret of the sign-in codes (lib/whatsappOtp.js), with this kind and the account in the message so neither code passes for the other.
  const secret = String(resolveSecret('OTP_HMAC_SECRET') || resolveSecret('JWT_SECRET') || '');
  if (secret.length < 16) throw new Error('OTP signing secret is not configured');
  return crypto.createHmac('sha256', secret).update(`${tenantId}\0${userId}\0${phone}\0phone_verify\0${code}`).digest('hex');
}

async function accountOf(db, tenantId, userId) {
  const [[user]] = await db.query('SELECT id, phone, phone_verified_at FROM users WHERE id=? AND tenant_id=? AND is_active=1 LIMIT 1', [userId, tenantId]);
  if (!user) throw fail('الحساب غير متاح', 401);
  return user;
}

/** Whether the account's number is proven, and the number itself (for the screen). */
async function phoneStatus({ tenantId, userId }, db = pool) {
  const user = await accountOf(db, tenantId, userId);
  return { phone: user.phone || null, verified: Boolean(user.phone && user.phone_verified_at) };
}

/** Sends a six-digit code by WhatsApp to the number already on the account. */
async function requestPhoneCode({ tenantId, userId }, db = pool) {
  const user = await accountOf(db, tenantId, userId);
  if (!user.phone) throw fail('مفيش رقم واتساب على حسابك — كلّم خدمة العملاء', 400, 'NO_PHONE');
  if (user.phone_verified_at) return { ok: true, verified: true };
  const [[recent]] = await db.query(
    `SELECT COUNT(*) AS n, MAX(created_at > DATE_SUB(NOW(), INTERVAL ? SECOND)) AS justSent FROM otp_codes
      WHERE tenant_id=? AND user_id=? AND type='phone_verify' AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR) AND delivery_status <> 'failed'`,
    [RESEND_SECONDS, tenantId, userId]);
  if (Number(recent?.justSent) === 1) throw fail('بعتنالك كود من أقل من دقيقة — استنى شوية وجرب تاني', 429, 'TOO_SOON');
  if (Number(recent?.n || 0) >= CODES_PER_HOUR) throw fail('طلبت كود كتير في الساعة دي — جرب بعد شوية', 429, 'TOO_MANY');

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const id = uuidv4();
  await db.query("UPDATE otp_codes SET used=1 WHERE tenant_id=? AND user_id=? AND type='phone_verify' AND used=0", [tenantId, userId]);
  await db.query(
    `INSERT INTO otp_codes (id, tenant_id, user_id, phone, code, type, expires_at)
     VALUES (?,?,?,?,?,'phone_verify', DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
    [id, tenantId, userId, user.phone, hashCode({ tenantId, userId, phone: user.phone, code }), CODE_TTL_MINUTES]);
  const result = await sendWhatsApp(user.phone, `كود تأكيد رقمك في معهد الدراسات النفسية: ${code}\nصالح ${CODE_TTL_MINUTES} دقايق. متديهوش لحد.`, { tenantId, category: 'otp' })
    .catch(error => ({ ok: false, reason: error.message }));
  if (!result?.ok) {
    await db.query("UPDATE otp_codes SET used=1, delivery_status='failed' WHERE id=?", [id]).catch(() => {});
    logger.warn('[phone-verify] delivery failed', { reason: String(result?.reason || '').slice(0, 80) });
    throw fail('مقدرناش نبعت الكود على واتساب — جرب كمان شوية', 503, 'NOT_SENT');
  }
  return { ok: true, sent: true, expiresInMinutes: CODE_TTL_MINUTES };
}

/** Checks the code; on success the number is proven and the account is linked to the client who holds it. */
async function verifyPhoneCode({ tenantId, userId, code }, db = pool) {
  const digits = String(code || '').replace(/\D/g, '');
  if (digits.length !== 6) throw fail('الكود 6 أرقام', 400, 'BAD_CODE');
  const user = await accountOf(db, tenantId, userId);
  if (user.phone_verified_at) return { ok: true, verified: true, linked: false };
  const [[row]] = await db.query(
    `SELECT id, code, attempts, phone FROM otp_codes
      WHERE tenant_id=? AND user_id=? AND type='phone_verify' AND used=0 AND expires_at > NOW()
      ORDER BY created_at DESC LIMIT 1`,
    [tenantId, userId]);
  if (!row || row.phone !== user.phone) throw fail('الكود غلط أو خلص وقته — اطلب كود جديد', 400, 'BAD_CODE');
  if (Number(row.attempts || 0) >= MAX_ATTEMPTS) {
    await db.query('UPDATE otp_codes SET used=1 WHERE id=?', [row.id]);
    throw fail('جربت كتير — اطلب كود جديد', 429, 'TOO_MANY_TRIES');
  }
  const expected = Buffer.from(hashCode({ tenantId, userId, phone: user.phone, code: digits }), 'hex');
  const stored = Buffer.from(String(row.code || ''), 'hex');
  if (expected.length !== stored.length || !crypto.timingSafeEqual(expected, stored)) {
    await db.query('UPDATE otp_codes SET attempts = COALESCE(attempts,0) + 1 WHERE id=?', [row.id]);
    throw fail('الكود غلط', 400, 'BAD_CODE');
  }
  await db.query('UPDATE otp_codes SET used=1 WHERE id=?', [row.id]);
  await db.query('UPDATE users SET phone_verified_at = NOW() WHERE id=? AND tenant_id=? AND phone=?', [userId, tenantId, user.phone]);
  const done = await require('./autoLinkAccounts').autoLinkAccounts(db, { tenantId, userIds: [userId] });
  return { ok: true, verified: true, linked: Boolean(done.number || done.email) };
}

module.exports = { phoneStatus, requestPhoneCode, verifyPhoneCode };
