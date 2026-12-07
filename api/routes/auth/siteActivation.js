'use strict';
const { isWeakPassword, WEAK_PASSWORD_MESSAGE } = require('../../lib/weakPasswords');
// «فعّل حسابك»: the page a new online client is sent to on WhatsApp when their payment is confirmed (lib/paymentConfirmedWhatsApp.js) — their own page, apart from
// the site's sign-in and sign-up. Since 6 Dec 2026 (the owner: «الرساله دي كمان يكون فيها otp علي الرقم ... صفحه مخصصه ... يدخل الotp ويدخل ايميل وباسورد للحساب
// بتاعه ... وبمجرد ما ياكدهم الصفحه تحوله اتوماتك للكورس بتاعه») the message carries a code too, and the page asks for the code, an email and a password: that makes the
// site account, ties it to their client record, signs them in and sends them to their course. Opened from the link, the link names the client; opened bare, the
// client gives the number the message came to. The token is random and kept only as a SHA-256; the code only as an HMAC (lib/activationCode.js), five wrong
// tries lock it until a new one is sent. One part of routes/auth.js.
const { Router } = require('express');
const {
  logger, pool, bcrypt, uuidv4, signAccessToken, setAuthCookie, invalidateIdentity, logLoginAttempt,
  rotateSingleSession, claimWhatsAppIdentity, ADMIN_EMAILS,
} = require('./_shared');
const { hashToken } = require('../../lib/paymentConfirmedWhatsApp');
const { staffOwnsEmail, STAFF_EMAIL_REFUSAL } = require('../../lib/staffEmailGuard');
const { issueEmailVerification } = require('../../lib/emailVerification');
const { findAccountByPhone } = require('../../lib/whatsappOtp');
const { toDialable } = require('../../lib/phoneNumber');
const { spellingsOf } = require('../../lib/phoneDuplicates');
const activationCode = require('../../lib/activationCode');
const outbox = require('../../lib/outbox');
const { activationLimiter } = require('../../middleware/rateLimits');

const router = Router();

const GONE = { error: 'الرابط ده انتهى أو اتستخدم قبل كده — لو محتاج رابط جديد كلّم خدمة العملاء.', code: 'LINK_GONE' };
const EXISTS = { error: 'عندك حساب على الموقع بالفعل — ادخل برقمك أو إيميلك وكلمة السر، ولو نسيتها اضغط «نسيت كلمة المرور».', code: 'ACCOUNT_EXISTS' };
const LOCKED = { error: 'الكود اتكتب غلط كذا مرة — اضغط «ابعتلي كود جديد» وهيوصلك كود تاني على الواتساب.', code: 'CODE_LOCKED' };
const NO_MATCH = { error: 'الرقم أو الكود مش مظبوطين — اتأكد من الكود اللي وصلك في رسالة الواتساب.', code: 'WRONG_CODE' };
const RESEND_LIMIT = { error: 'اتبعت أكتر من كود — كلّم خدمة العملاء وهيساعدوك تفعّل حسابك.', code: 'RESEND_LIMIT' };
const DASHBOARD = '/my-account';
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const LINK_SQL = `SELECT l.id, l.subscriber_id, l.used_at, l.expires_at < NOW() AS expired, l.token_hash, l.code_hash, l.code_attempts, l.code_sent_at, l.code_resends,
            l.pending_email, l.email_verified_at,
            (SELECT u.email FROM users u WHERE u.id = s.firebase_uid AND u.tenant_id = s.tenant_id LIMIT 1) AS account_email,
            TIMESTAMPDIFF(SECOND, l.code_sent_at, NOW()) AS code_age,
            (SELECT COALESCE(CONCAT('/course/', p.course_id), CONCAT('/bundle/', p.bundle_id)) FROM payments p WHERE p.id = l.payment_id AND p.tenant_id = l.tenant_id) AS landing,
            s.name, s.email, s.phone, s.firebase_uid,
            EXISTS (SELECT 1 FROM users u WHERE u.id = s.firebase_uid AND u.tenant_id = s.tenant_id AND u.is_active = 1) AS has_account
       FROM site_activation_links l
       JOIN subscribers s ON s.id = l.subscriber_id AND s.tenant_id = l.tenant_id AND s.deleted_at IS NULL`;

const usable = row => (row && !row.used_at && Number(row.expired) !== 1 ? row : null);

/** The link's row and its client, by its token, or null when it is unknown, expired or spent. */
async function linkOf(db, tenantId, token, lock = false) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ''))) return null;
  const [[row]] = await db.query(`${LINK_SQL} WHERE l.tenant_id = ? AND l.token_hash = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [tenantId, hashToken(token)]);
  return usable(row);
}

/** The open links (with a code) of the clients on this number, newest first — the page opened without its link. */
async function linksOfPhone(db, tenantId, phone, lock = false) {
  // Every spelling of the number, compared on indexed columns: RIGHT(phone_digits, 10) read every client of the institute (7 Dec 2026 review, P8).
  const spellings = spellingsOf(phone);
  const digitSpellings = [...new Set(spellings.map(spelling => spelling.replace(/\D/g, '')).filter(digits => digits.length >= 8))];
  if (!digitSpellings.length) return [];
  const [rows] = await db.query(
    `${LINK_SQL} WHERE l.tenant_id = ? AND l.used_at IS NULL AND l.expires_at > NOW() AND l.code_hash IS NOT NULL
        AND (s.phone IN (?) OR s.phone_digits IN (?))
      ORDER BY l.created_at DESC LIMIT 5${lock ? ' FOR UPDATE' : ''}`, [tenantId, spellings, digitSpellings]);
  return rows.map(usable).filter(Boolean);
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

/** «m•••@gmail.com»: enough for the client to know where the code went. */
const maskedEmail = email => {
  const [user, domain] = String(email || '').split('@');
  return domain ? `${user.slice(0, 1)}${'•'.repeat(Math.min(6, Math.max(1, user.length - 1)))}@${domain}` : '';
};

router.get('/api/auth/activation/:token', activationLimiter, async (req, res) => {
  try {
    const link = await linkOf(pool, req.tenantId, req.params.token);
    if (!link) return res.status(410).json(GONE);
    res.json({
      name: link.name || '', phone: masked(link.phone), email: link.email || link.account_email || '',
      courses: await coursesOf(req.tenantId, link.subscriber_id), hasAccount: Number(link.has_account) === 1, landing: link.landing || null,
      needsCode: Boolean(link.code_hash), codeLocked: Boolean(link.code_hash) && Number(link.code_attempts) >= activationCode.MAX_ATTEMPTS,
      // The steps of the page (7 Dec 2026): email → the code sent to it → the password. Where the client stands, so a page opened again picks up there.
      emailSent: Boolean(link.pending_email && link.code_hash), emailVerified: Boolean(link.pending_email && link.email_verified_at),
      pendingEmail: link.pending_email ? maskedEmail(link.pending_email) : '',
    });
  } catch (error) { logger.error('[activation] read failed', error.message); res.status(500).json({ error: 'تعذّر فتح الرابط' }); }
});

/** The checks the page's fields need before anything is read: { email, password } or a refusal. */
function readForm(body) {
  const password = String(body?.password || '');
  const email = String(body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200) return { refusal: { error: 'اكتب إيميل صحيح — هتدخل بيه على الموقع بعد كده', code: 'BAD_EMAIL' } };
  if (password.length < 8 || password.length > 128) return { refusal: { error: 'كلمة السر لازم تكون 8 حروف أو أرقام على الأقل', code: 'WEAK_PASSWORD' } };
  if (isWeakPassword(password)) return { refusal: { error: WEAK_PASSWORD_MESSAGE, code: 'WEAK_PASSWORD' } };
  return { email, password };
}

/**
 * The site account a link opens again, if the client has one: { id } (id null when none) or a refusal. Tied to the record, or else the client account on
 * the number the link was sent to — never a staff account on it.
 */
async function accountOfLink(conn, tenantId, link) {
  if (Number(link.has_account) === 1) return { id: link.firebase_uid };
  const byPhone = await findAccountByPhone(conn, { tenantId, phone: link.phone });
  if (!byPhone) return { id: null };
  const [[row]] = await conn.query('SELECT role, is_active FROM users WHERE id=? AND tenant_id=?', [byPhone.id, tenantId]);
  if (String(row?.role || '') !== 'user' || Number(row?.is_active) !== 1) return { refusal: [409, EXISTS] };
  return { id: byPhone.id };
}

/**
 * Open the account for one link whose code was checked: the user, tied to the client record, the link spent. Inside the caller's transaction.
 * Resolves { userId, name, landing } or { refusal: [status, body] }.
 */
async function openAccount(conn, tenantId, link, { email, password }, { emailProven = false } = {}) {
  if (emailProven) {
    // The email was proven by the code sent to it on this page (7 Dec 2026): it becomes the account's, verified, and the client lands on their own dashboard.
    const account = await accountOfLink(conn, tenantId, link);
    if (account.refusal) return account;
    const [[taken]] = await conn.query('SELECT id FROM users WHERE tenant_id=? AND email=? AND id <> ? LIMIT 1', [tenantId, email, account.id || '']);
    if (taken) return { refusal: [409, { error: 'الإيميل ده عليه حساب تاني على الموقع — ارجع واكتب إيميل تاني.', code: 'EMAIL_TAKEN' }] };
    if (await staffOwnsEmail(conn, tenantId, email, ADMIN_EMAILS)) return { refusal: [STAFF_EMAIL_REFUSAL.status, STAFF_EMAIL_REFUSAL.body] };
    const name = String(link.name || '').trim() || 'عميل';
    if (account.id) {
      // A client who already has an account (tied to the record, or on the number the link came to): the link is their way back in, with the password
      // they choose now, and the account is tied to the record.
      await conn.query('UPDATE users SET email=?, email_unverified=0, password_hash=? WHERE id=? AND tenant_id=?', [email, await bcrypt.hash(password, 12), account.id, tenantId]);
      await conn.query("UPDATE subscribers SET firebase_uid=?, email=COALESCE(NULLIF(email, ''), ?) WHERE id=? AND tenant_id=?", [account.id, email, link.subscriber_id, tenantId]);
      await conn.query('UPDATE site_activation_links SET used_at=NOW(), user_id=? WHERE id=? AND tenant_id=?', [account.id, link.id, tenantId]);
      return { userId: account.id, name, landing: DASHBOARD, verified: true };
    }
    const phone = await claimWhatsAppIdentity(conn, { tenantId, phone: link.phone });
    const userId = uuidv4();
    await conn.query(
      'INSERT INTO users (id, tenant_id, email, email_unverified, phone, password_hash, name, role, is_active, phone_verified_at) VALUES (?,?,?,0,?,?,?,?,1,?)',
      [userId, tenantId, email, phone, await bcrypt.hash(password, 12), name, 'user', null]);
    await conn.query("UPDATE subscribers SET firebase_uid=?, email=COALESCE(NULLIF(email, ''), ?) WHERE id=? AND tenant_id=?", [userId, email, link.subscriber_id, tenantId]);
    await conn.query('UPDATE site_activation_links SET used_at=NOW(), user_id=? WHERE id=? AND tenant_id=?', [userId, link.id, tenantId]);
    return { userId, name, landing: DASHBOARD, verified: true };
  }
  if (Number(link.has_account) === 1) return { refusal: [409, EXISTS] };
  // A number that already opens an account: that account is the client's way in, not a second one.
  if (await findAccountByPhone(conn, { tenantId, phone: link.phone })) return { refusal: [409, EXISTS] };
  const [[taken]] = await conn.query('SELECT id FROM users WHERE tenant_id=? AND email=? LIMIT 1', [tenantId, email]);
  if (taken) return { refusal: [409, { error: 'الإيميل ده عليه حساب تاني على الموقع — اكتب إيميل تاني، أو ادخل بالحساب ده لو بتاعك.', code: 'EMAIL_TAKEN' }] };
  // A staff member's address would make this client that employee: lib/authTenant.js ties a staff row with no sign-in yet to the login carrying its email.
  if (await staffOwnsEmail(conn, tenantId, email, ADMIN_EMAILS)) return { refusal: [STAFF_EMAIL_REFUSAL.status, STAFF_EMAIL_REFUSAL.body] };
  const phone = await claimWhatsAppIdentity(conn, { tenantId, phone: link.phone });
  const userId = uuidv4();
  const name = String(link.name || '').trim() || 'عميل';
  await conn.query(
    // The number is proven by the code; the email is a claim until its owner proves it (lib/emailVerification.js) — never a way in, nor a password reset's address, before.
    'INSERT INTO users (id, tenant_id, email, email_unverified, phone, password_hash, name, role, is_active, phone_verified_at) VALUES (?,?,?,1,?,?,?,?,1,?)',
    [userId, tenantId, email, phone, await bcrypt.hash(password, 12), name, 'user', phone ? new Date() : null]);
  // Tied to the client record, so /api/me/* finds their courses and payments straight away; the email they chose becomes the record's when it had none.
  await conn.query("UPDATE subscribers SET firebase_uid=?, email=COALESCE(NULLIF(email, ''), ?) WHERE id=? AND tenant_id=?", [userId, email, link.subscriber_id, tenantId]);
  await conn.query('UPDATE site_activation_links SET used_at=NOW(), user_id=? WHERE id=? AND tenant_id=?', [userId, link.id, tenantId]);
  return { userId, name, landing: link.landing || null };
}

/** Signs the new account in and answers the page: where to go next. */
async function signInAndAnswer(req, res, { userId, email, name, landing, verified = false }) {
  try {
    const session = await rotateSingleSession(pool, { userId, tenantId: req.tenantId, req, allowConcurrent: false });
    invalidateIdentity(req.tenantId, userId, email);
    setAuthCookie(res, signAccessToken({ uid: userId, email, tenantId: req.tenantId, sessionVersion: session.sessionVersion, sessionId: session.sessionId, isStaff: false }));
    await logLoginAttempt({ userId, email, req, status: 'success' }).catch(() => {});
  } catch (error) {
    // The account is made; only the automatic sign-in failed — the client signs in by hand.
    logger.warn('[activation] signed up but not signed in', error.message);
    return res.json({ ok: true, signedIn: false, name, landing });
  }
  if (verified) return res.json({ ok: true, signedIn: true, name, landing });
  return res.json({ ok: true, signedIn: true, name, landing, emailVerificationPending: true,
    notice: 'بعتنالك رسالة تأكيد على إيميلك. لحد ما تأكده ادخل برقم الموبايل اللي جالك عليه الكود.' });
}

const EMAIL_FIRST = { error: 'اكتب إيميلك الأول، وهيوصلك عليه كود تكتبه هنا.', code: 'EMAIL_FIRST' };

/**
 * The page's «فعّل حسابي»: `pick(conn)` finds the link(s) under lock.
 *  - A link whose email was proven on this page (7 Dec 2026: email → the code sent to it → the password) opens with the password alone, the email verified.
 *  - Otherwise the code that came on WhatsApp (links of 6 Dec, and the page opened bare by phone): the first link it matches is opened. A wrong code counts
 *    once, against the newest open link (committed, so the count survives): counted against every link of the number, a daughter's five wrong tries locked
 *    her mother's link on the same phone too (7 Dec 2026 review, B9). A locked one is refused until a new code is sent — by its link, or by the number.
 */
async function activate(req, res, pick) {
  const tenantId = req.tenantId;
  const conn = await pool.getConnection();
  let opened = null;
  let email = '';
  try {
    await conn.beginTransaction();
    const { links, gone } = await pick(conn);
    if (!links.length) { await conn.rollback(); return res.status(gone ? 410 : 400).json(gone ? GONE : NO_MATCH); }
    const proven = links.length === 1 && links[0].pending_email && links[0].email_verified_at ? links[0] : null;
    if (proven) {
      const form = readForm({ ...req.body, email: proven.pending_email });
      if (form.refusal) { await conn.rollback(); return res.status(400).json(form.refusal); }
      const result = await openAccount(conn, tenantId, proven, form, { emailProven: true });
      if (result.refusal) { await conn.rollback(); return res.status(result.refusal[0]).json(result.refusal[1]); }
      await conn.commit();
      opened = result;
      email = form.email;
    } else {
      // Only a code that came on WhatsApp opens here; a link with none (the welcome since 7 Dec) goes through the email step first.
      const coded = links.filter(link => link.code_hash && !link.pending_email);
      if (!coded.length) { await conn.rollback(); return res.status(400).json(EMAIL_FIRST); }
      const form = readForm(req.body);
      if (form.refusal) { await conn.rollback(); return res.status(400).json(form.refusal); }
      const open = coded.filter(link => Number(link.code_attempts) < activationCode.MAX_ATTEMPTS);
      if (!open.length) { await conn.rollback(); return res.status(429).json(LOCKED); }
      const link = open.find(candidate => activationCode.codeMatches(candidate, req.body?.code));
      if (!link) {
        const counted = open[0];
        await conn.query('UPDATE site_activation_links SET code_attempts = code_attempts + 1 WHERE tenant_id=? AND id=?', [tenantId, counted.id]);
        await conn.commit();
        const tries = open.map(candidate => Number(candidate.code_attempts) + (candidate === counted ? 1 : 0));
        const left = Math.max(0, activationCode.MAX_ATTEMPTS - Math.min(...tries));
        return res.status(400).json(left ? { ...NO_MATCH, error: `الكود مش مظبوط — فاضلك ${left} محاولات.`, attemptsLeft: left } : LOCKED);
      }
      const result = await openAccount(conn, tenantId, link, form);
      if (result.refusal) { await conn.rollback(); return res.status(result.refusal[0]).json(result.refusal[1]); }
      await conn.commit();
      opened = result;
      email = form.email;
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[activation] failed', error.message);
    return res.status(500).json({ error: 'تعذّر فتح الحساب — جرّب تاني' });
  } finally { conn.release(); }
  if (!opened.verified) {
    issueEmailVerification(pool, { tenantId, userId: opened.userId, email, name: opened.name })
      .catch(error => logger.warn('[activation] verification email not sent', error.message));
  }
  return signInAndAnswer(req, res, { ...opened, email });
}

const EMAIL_LOCKED = { error: 'الكود اتكتب غلط كذا مرة — اضغط «ابعتلي كود جديد» وهيوصلك كود تاني على إيميلك.', code: 'CODE_LOCKED' };

/** The code mail: the code alone, nothing of the client's but the institute's greeting. */
const codeMail = code => `<p>أهلاً بيك في معهد الدراسات النفسية،</p>
  <p>ده كود تفعيل حسابك على الموقع، اكتبه في صفحة التفعيل:</p>
  <div class="otp-box">${code}</div>
  <p style="color:#888;font-size:13px;text-align:center;">الكود ليك انت بس. لو مش انت اللي طلبته تجاهل الرسالة.</p>`;

// Step 1 of the page (7 Dec 2026, the owner: «نقوله دخل ايميلك هنا ,,, يدخله ويجيله الكود»): the email the account will carry gets a code. Asked again it
// sends a new one — at most every minute and MAX_RESENDS times per link.
router.post('/api/auth/activation/:token/email', activationLimiter, async (req, res) => {
  const tenantId = req.tenantId;
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200) return res.status(400).json({ error: 'اكتب إيميل صحيح — هتدخل بيه على الموقع بعد كده', code: 'BAD_EMAIL' });
  const conn = await pool.getConnection();
  let code;
  try {
    await conn.beginTransaction();
    const link = await linkOf(conn, tenantId, req.params.token, true);
    if (!link) { await conn.rollback(); return res.status(410).json(GONE); }
    const [[taken]] = await conn.query('SELECT id FROM users WHERE tenant_id=? AND email=? AND id <> ? LIMIT 1', [tenantId, email, link.firebase_uid || '']);
    if (taken) { await conn.rollback(); return res.status(409).json({ error: 'الإيميل ده عليه حساب تاني على الموقع — اكتب إيميل تاني.', code: 'EMAIL_TAKEN' }); }
    if (await staffOwnsEmail(conn, tenantId, email, ADMIN_EMAILS)) { await conn.rollback(); return res.status(STAFF_EMAIL_REFUSAL.status).json(STAFF_EMAIL_REFUSAL.body); }
    if (Number(link.code_resends) >= activationCode.MAX_RESENDS) { await conn.rollback(); return res.status(429).json(RESEND_LIMIT); }
    if (link.pending_email && link.code_sent_at && Number(link.code_age) < activationCode.RESEND_AFTER_SECONDS) {
      await conn.rollback();
      return res.status(429).json({ error: 'استنى دقيقة وبعدين اطلب كود جديد.', code: 'RESEND_TOO_SOON', retryAfter: activationCode.RESEND_AFTER_SECONDS - Number(link.code_age) });
    }
    code = activationCode.makeCode();
    await conn.query(
      `UPDATE site_activation_links SET code_hash=?, code_attempts=0, code_sent_at=NOW(), code_resends=code_resends+1, pending_email=?, email_verified_at=NULL
        WHERE id=? AND tenant_id=?`, [activationCode.codeHash(link.token_hash, code), email, link.id, tenantId]);
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[activation] email step failed', error.message);
    return res.status(500).json({ error: 'تعذّر إرسال الكود — جرّب تاني' });
  } finally { conn.release(); }
  try {
    const sent = await require('../../lib/email').sendEmail(email, 'كود تفعيل حسابك — معهد الدراسات النفسية', codeMail(code), { tenantId, category: 'otp' });
    if (sent?.suppressed) throw new Error('suppressed');
  } catch (error) {
    logger.warn('[activation] code email not sent', error.message);
    return res.status(502).json({ error: 'الإيميل ما اتبعتش — اتأكد إنه مكتوب صح وجرّب تاني، أو كلّم خدمة العملاء.', code: 'EMAIL_NOT_SENT' });
  }
  return res.json({ ok: true, sentTo: maskedEmail(email) });
});

// Step 2: the code from the email. Five wrong tries lock it until a new one is sent.
router.post('/api/auth/activation/:token/verify', activationLimiter, async (req, res) => {
  const tenantId = req.tenantId;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const link = await linkOf(conn, tenantId, req.params.token, true);
    if (!link) { await conn.rollback(); return res.status(410).json(GONE); }
    if (!link.pending_email || !link.code_hash) { await conn.rollback(); return res.status(400).json(EMAIL_FIRST); }
    if (link.email_verified_at) { await conn.rollback(); return res.json({ ok: true }); }
    if (Number(link.code_attempts) >= activationCode.MAX_ATTEMPTS) { await conn.rollback(); return res.status(429).json(EMAIL_LOCKED); }
    if (!activationCode.codeMatches(link, req.body?.code)) {
      await conn.query('UPDATE site_activation_links SET code_attempts = code_attempts + 1 WHERE tenant_id=? AND id=?', [tenantId, link.id]);
      await conn.commit();
      const left = Math.max(0, activationCode.MAX_ATTEMPTS - Number(link.code_attempts) - 1);
      return res.status(400).json(left ? { error: `الكود مش مظبوط — فاضلك ${left} محاولات.`, code: 'WRONG_CODE', attemptsLeft: left } : EMAIL_LOCKED);
    }
    await conn.query('UPDATE site_activation_links SET email_verified_at=NOW() WHERE tenant_id=? AND id=?', [tenantId, link.id]);
    await conn.commit();
    return res.json({ ok: true });
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[activation] verify failed', error.message);
    return res.status(500).json({ error: 'تعذّر التأكد من الكود — جرّب تاني' });
  } finally { conn.release(); }
});

router.post('/api/auth/activation/:token', activationLimiter, (req, res) => activate(req, res, async conn => {
  const link = await linkOf(conn, req.tenantId, req.params.token, true);
  return link ? { links: [link] } : { links: [], gone: true };
}));

// Opened without the link: the number the message came to picks the client's open links, the code picks the one.
router.post('/api/auth/activation-by-phone', activationLimiter, (req, res) => activate(req, res, async conn => ({
  links: await linksOfPhone(conn, req.tenantId, req.body?.phone, true),
})));

/** A new code on one link, inside the caller's transaction: [status, body] when refused, null when queued. */
async function sendNewCode(conn, tenantId, link) {
  if (Number(link.code_resends) >= activationCode.MAX_RESENDS) return [429, RESEND_LIMIT];
  if (link.code_sent_at && Number(link.code_age) < activationCode.RESEND_AFTER_SECONDS) {
    return [429, { error: 'استنى دقيقة وبعدين اطلب كود جديد.', code: 'RESEND_TOO_SOON', retryAfter: activationCode.RESEND_AFTER_SECONDS - Number(link.code_age) }];
  }
  const recipient = toDialable(link.phone);
  if (!recipient) return [409, { error: 'مفيش رقم واتساب صالح على ملفك — كلّم خدمة العملاء.', code: 'NO_PHONE' }];
  const code = activationCode.makeCode();
  const resends = Number(link.code_resends) + 1;
  await conn.query('UPDATE site_activation_links SET code_hash=?, code_attempts=0, code_sent_at=NOW(), code_resends=?, pending_email=NULL, email_verified_at=NULL WHERE id=? AND tenant_id=?',
    [activationCode.codeHash(link.token_hash, code), resends, link.id, tenantId]);
  await outbox.enqueue({
    channel: 'whatsapp', recipient, tenantId, dedupeKey: `activation-code:${link.id}:${resends}`, refType: 'activation_code', refId: link.id,
    payload: { message: `${activationCode.codeLine(code)}\nاكتبه في صفحة تفعيل حسابك على موقع معهد الدراسات النفسية. الكود ليك انت بس.`, category: 'online_welcome' },
  }, conn);
  return null;
}

/** «ابعتلي كود جديد»: `pick(conn)` finds the link(s) under lock; each gets a new code to its own client's number — at most every minute and MAX_RESENDS times. */
async function resend(req, res, pick) {
  const tenantId = req.tenantId;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const links = await pick(conn);
    if (!links.length) { await conn.rollback(); return res.status(410).json(GONE); }
    let refusal = null;
    let sent = null;
    for (const link of links) {
      const refused = await sendNewCode(conn, tenantId, link);
      if (refused) refusal = refusal || refused; else sent = sent || link;
    }
    if (!sent) { await conn.rollback(); return res.status(refusal[0]).json(refusal[1]); }
    await conn.commit();
    res.json({ ok: true, sentTo: masked(sent.phone) });
  } catch (error) {
    await conn.rollback().catch(() => {});
    logger.error('[activation] resend failed', error.message);
    res.status(500).json({ error: 'تعذّر إرسال كود جديد — جرّب تاني' });
  } finally { conn.release(); }
}

router.post('/api/auth/activation/:token/resend', activationLimiter, (req, res) => resend(req, res, async conn => {
  const link = await linkOf(conn, req.tenantId, req.params.token, true);
  return link ? [link] : [];
}));

// The page opened without its link could not ask for a new code at all, and a locked code waited for customer service (B9): the number asks, the same
// limits hold on each of its links, and the code still goes only to the number on the client's file.
router.post('/api/auth/activation-by-phone/resend', activationLimiter, (req, res) => resend(req, res, conn => linksOfPhone(conn, req.tenantId, req.body?.phone, true)));

module.exports = router;
