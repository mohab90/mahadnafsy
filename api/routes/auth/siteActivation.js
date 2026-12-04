'use strict';
const { isWeakPassword, WEAK_PASSWORD_MESSAGE } = require('../../lib/weakPasswords');
// «افتح حسابك»: the personal link a new online client is sent on WhatsApp when their payment is confirmed
// (lib/paymentConfirmedWhatsApp.js). It names the client and their course; choosing a password makes the site account,
// ties it to their client record — so «حسابي» shows their course at once — and signs them in. The token is random, only its
// SHA-256 is stored, it expires, and it is spent by the account it makes. One part of routes/auth.js.
const { Router } = require('express');
const {
  logger, pool, bcrypt, uuidv4, signAccessToken, setAuthCookie, invalidateIdentity, registerLimiter, logLoginAttempt,
  rotateSingleSession, claimWhatsAppIdentity,
} = require('./_shared');
const { hashToken } = require('../../lib/paymentConfirmedWhatsApp');
const { findAccountByPhone } = require('../../lib/whatsappOtp');

const router = Router();

const GONE = { error: 'الرابط ده انتهى أو اتستخدم قبل كده — لو محتاج رابط جديد كلّم خدمة العملاء.', code: 'LINK_GONE' };
const EXISTS = { error: 'عندك حساب على الموقع بالفعل — ادخل برقمك أو إيميلك وكلمة السر، ولو نسيتها اضغط «نسيت كلمة المرور».', code: 'ACCOUNT_EXISTS' };

/** The link's row and its client, or null when it is unknown, expired or spent. */
async function linkOf(db, tenantId, token, lock = false) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ''))) return null;
  const [[row]] = await db.query(
    `SELECT l.id, l.subscriber_id, l.used_at, l.expires_at < NOW() AS expired,
            (SELECT COALESCE(CONCAT('/course/', p.course_id), CONCAT('/bundle/', p.bundle_id)) FROM payments p WHERE p.id = l.payment_id AND p.tenant_id = l.tenant_id) AS landing,
            s.name, s.email, s.phone, s.firebase_uid,
            EXISTS (SELECT 1 FROM users u WHERE u.id = s.firebase_uid AND u.tenant_id = s.tenant_id AND u.is_active = 1) AS has_account
       FROM site_activation_links l
       JOIN subscribers s ON s.id = l.subscriber_id AND s.tenant_id = l.tenant_id AND s.deleted_at IS NULL
      WHERE l.tenant_id = ? AND l.token_hash = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [tenantId, hashToken(token)]);
  if (!row || row.used_at || Number(row.expired) === 1) return null;
  return row;
}

/** What the client holds, to show on the page before they choose a password. */
async function coursesOf(tenantId, subscriberId) {
  const [rows] = await pool.query(
    `SELECT DISTINCT COALESCE(c.title, b.title, p.item_title) AS title
       FROM payments p
       LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id
       LEFT JOIN bundles b ON b.id = p.bundle_id AND b.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.subscriber_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL
      LIMIT 10`, [tenantId, subscriberId]);
  return rows.map(row => row.title).filter(Boolean);
}

const masked = phone => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length > 4 ? `${'•'.repeat(Math.min(8, digits.length - 4))}${digits.slice(-4)}` : '';
};

router.get('/api/auth/activation/:token', registerLimiter, async (req, res) => {
  try {
    const link = await linkOf(pool, req.tenantId, req.params.token);
    if (!link) return res.status(410).json(GONE);
    res.json({
      name: link.name || '', phone: masked(link.phone), email: link.email || '',
      courses: await coursesOf(req.tenantId, link.subscriber_id), hasAccount: Number(link.has_account) === 1, landing: link.landing || null,
    });
  } catch (error) { logger.error('[activation] read failed', error.message); res.status(500).json({ error: 'تعذّر فتح الرابط' }); }
});

router.post('/api/auth/activation/:token', registerLimiter, async (req, res) => {
  const password = String(req.body?.password || '');
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'كلمة السر لازم تكون 8 حروف أو أرقام على الأقل', code: 'WEAK_PASSWORD' });
  if (isWeakPassword(password)) return res.status(400).json({ error: WEAK_PASSWORD_MESSAGE, code: 'WEAK_PASSWORD' });
  const tenantId = req.tenantId;
  const conn = await pool.getConnection();
  let userId; let name; let email; let landing = null;
  try {
    await conn.beginTransaction();
    const link = await linkOf(conn, tenantId, req.params.token, true);
    if (!link) { await conn.rollback(); return res.status(410).json(GONE); }
    if (Number(link.has_account) === 1) { await conn.rollback(); return res.status(409).json(EXISTS); }
    // «بمجرد الدخول يدخل علي صفحه الكورس بتاعه» (4 Dec 2026): the page of the course this link was sent for.
    landing = link.landing || null;
    email = String(link.email || '').toLowerCase().trim() || null;
    // A number or e-mail that already opens an account: that account is the client's way in, not a second one.
    if (await findAccountByPhone(conn, { tenantId, phone: link.phone })) { await conn.rollback(); return res.status(409).json(EXISTS); }
    if (email) {
      const [[taken]] = await conn.query('SELECT id FROM users WHERE tenant_id=? AND email=? LIMIT 1', [tenantId, email]);
      if (taken) { await conn.rollback(); return res.status(409).json(EXISTS); }
    }
    const phone = await claimWhatsAppIdentity(conn, { tenantId, phone: link.phone });
    if (!phone && !email) { await conn.rollback(); return res.status(409).json({ error: 'مفيش رقم أو إيميل صالح على ملفك — كلّم خدمة العملاء.', code: 'NO_IDENTITY' }); }
    userId = uuidv4();
    name = String(link.name || '').trim() || 'عميل';
    await conn.query(
      'INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active, phone_verified_at) VALUES (?,?,?,?,?,?,?,1,?)',
      [userId, tenantId, email, phone, await bcrypt.hash(password, 12), name, 'user', phone ? new Date() : null]);
    // Tied to the client record, so /api/me/* finds their courses and payments straight away.
    await conn.query('UPDATE subscribers SET firebase_uid=? WHERE id=? AND tenant_id=?', [userId, link.subscriber_id, tenantId]);
    await conn.query('UPDATE site_activation_links SET used_at=NOW(), user_id=? WHERE id=? AND tenant_id=?', [userId, link.id, tenantId]);
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[activation] failed', error.message);
    return res.status(500).json({ error: 'تعذّر فتح الحساب — جرّب تاني' });
  } finally { conn.release(); }
  try {
    const session = await rotateSingleSession(pool, { userId, tenantId, req, allowConcurrent: false });
    invalidateIdentity(tenantId, userId, email);
    setAuthCookie(res, signAccessToken({ uid: userId, email, tenantId, sessionVersion: session.sessionVersion, sessionId: session.sessionId, isStaff: false }));
    await logLoginAttempt({ userId, email, req, status: 'success' }).catch(() => {});
  } catch (error) {
    // The account is made; only the automatic sign-in failed — the client signs in by hand.
    logger.warn('[activation] signed up but not signed in', error.message);
    return res.json({ ok: true, signedIn: false, name, landing });
  }
  res.json({ ok: true, signedIn: true, name, landing });
});

module.exports = router;
