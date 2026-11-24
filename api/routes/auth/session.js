'use strict';
// Signing in and out: /api/auth/login, /logout, /me.
// One part of routes/auth.js, which puts the parts back together in order.
const { Router } = require('express');
const {
  logger,
  bcrypt,
  pool,
  requireDb,
  signAccessToken,
  setAuthCookie,
  clearAuthCookie,
  tokenExpiryMs,
  revokeToken,
  isInstituteOwner,
  requireAuth,
  requireAdmin,
  invalidateIdentity,
  loginLimiter,
  isString,
  isEmail,
  validateBody,
  logLoginAttempt,
  FULL_ACCESS_ROLES,
  isGridBound,
  resolvePermissions,
  rotateSingleSession,
  closeSingleSession,
  getSharingLock,
  enforceSharingLimit,
  normalizeWhatsAppNumber,
  isPlausibleNumber,
  identitySpellings,
} = require('./_shared');

const deleteRights = require('../../lib/deleteRights');
const { rememberKnownLogin } = require('../../lib/knownLogin');
const { accountNeedsEmailCode, startEmailCodeStep } = require('../../lib/loginEmailCode');
const { isTrustedDevice } = require('../../lib/trustedDevice');

// The one refusal for a wrong identifier, a wrong password and an account with
// no password yet: anything more specific says which numbers and addresses
// have accounts here. The sign-in screen explains the WhatsApp and «نسيت كلمة
// المرور» ways in for everyone alike.
const INVALID_CREDENTIALS = 'Invalid credentials';

const router = Router();

// POST /api/auth/login
router.post('/api/auth/login', loginLimiter, requireDb,
  validateBody({
    email:    v => isEmail(v) || isPlausibleNumber(normalizeWhatsAppNumber(v)) || 'البريد الإلكتروني أو رقم الهاتف غير صحيح',
    password: v => isString(v, 200)   || 'Password is required',
  }),
  async (req, res) => {
  // Identifier is an email OR a WhatsApp number typed into the same field;
  // whichever shape it has decides which column it's looked up against.
  // Email login is a permanent, first-class path — most existing customers
  // only ever had an email account, and a missing env var must never be able
  // to lock all of them out again the way it did when this was gated behind
  // AUTH_ALLOW_EMAIL_LOGIN.
  const { email: rawIdentifier, password } = req.body || {};
  const identifierIsEmail = isEmail(rawIdentifier);
  const email = identifierIsEmail ? rawIdentifier.toLowerCase().trim() : null;
  const phoneIdentity = identifierIsEmail ? null : normalizeWhatsAppNumber(rawIdentifier);
  const logIdentifier = identifierIsEmail ? email : phoneIdentity;
  // What the log records of the attempt: an e-mail in `email`, a number in `phone` (it used to be filed under e-mail).
  const tried = identifierIsEmail ? { email: logIdentifier } : { phone: logIdentifier };
  let conn;
  try {
    conn = await pool.getConnection();
    const [rows] = identifierIsEmail
      ? await conn.execute(
          `SELECT u.id, u.email, u.name, u.password_hash, u.session_version, u.email_unverified,
                  EXISTS(SELECT 1 FROM staff s WHERE s.tenant_id=u.tenant_id AND s.is_active=1
                          AND s.email<>'' AND LOWER(TRIM(s.email))=LOWER(TRIM(u.email))) AS is_staff
           FROM users u WHERE u.tenant_id=? AND u.email = ? AND u.is_active = 1
            -- An address typed at sign-up and not yet proven is no way in
            -- (lib/emailVerification.js); the number it signed up with is.
            AND u.email_unverified = 0`,
          [req.tenantId, email])
      // Every spelling the number can be stored as, not the one this normaliser
      // happens to produce. `u.phone = ?` compared against toIdentity() only
      // finds an account whose stored phone is already in identity form —
      // 1012345678. Rows written by an import, by staff creating the account, or
      // by any path that saved what the customer typed hold 01012345678 or
      // 201012345678 instead, and their owner could not sign in with the very
      // number they gave: 16 accounts on production are in that state, and for a
      // customer with no email on file it is their only way in.
      //
      // Exact set, never a trailing wildcard — see lib/leadMatching.js for why
      // "ends with these digits" is not the same as "is this number".
      : await (async () => {
        const spellings = identitySpellings(rawIdentifier);
        if (!spellings.length) return [[]];
        return conn.execute(
          `SELECT u.id, u.email, u.name, u.password_hash, u.session_version, u.email_unverified,
                  EXISTS(SELECT 1 FROM staff s WHERE s.tenant_id=u.tenant_id AND s.is_active=1
                          AND s.email<>'' AND LOWER(TRIM(s.email))=LOWER(TRIM(u.email))) AS is_staff
           FROM users u
            WHERE u.tenant_id=? AND u.is_active = 1
              AND u.phone IN (${spellings.map(() => '?').join(',')})
            LIMIT 1`,
          [req.tenantId, ...spellings]);
      })();
    // An address typed at sign-up and not yet proven is no way in; the row is read here, and the password is checked once the connection is given back (below).
    let unproven = null;
    if (rows.length === 0 && identifierIsEmail) {
      [[unproven]] = await conn.execute(
        'SELECT id, password_hash FROM users WHERE tenant_id=? AND email = ? AND is_active = 1 AND email_unverified = 1 LIMIT 1', [req.tenantId, email]);
    }
    if (rows.length === 0) {
      // No users record — check whether they exist as a subscriber (a client the
      // desk added). Looked up by phone as well as by email now: a client with
      // no email on file who types the number the institute has for them used to
      // fall straight through to "no active account", which tells a paying
      // customer they do not exist. 28 subscribers on production have no email,
      // and for them the phone is the only identifier there is.
      const [[subExists]] = await (async () => {
        if (identifierIsEmail) {
          return conn.execute(
            'SELECT id, email FROM subscribers WHERE tenant_id=? AND email = ? AND is_active = 1 LIMIT 1',
            [req.tenantId, email]
          );
        }
        const spellings = identitySpellings(rawIdentifier);
        if (!spellings.length) return [[null]];
        return conn.execute(
          `SELECT id, email FROM subscribers
            WHERE tenant_id=? AND is_active = 1 AND deleted_at IS NULL
              AND REGEXP_REPLACE(phone,'[^0-9]','') IN (${spellings.map(() => '?').join(',')})
            LIMIT 1`,
          [req.tenantId, ...spellings]
        );
      })();
      conn.release();
      conn = null;
      // Same cost as checking a real password, so the time taken says nothing either.
      // With the right password the person is told why the address does not work yet, and that the number they signed up with does (16 Nov 2026 full test: «الإيميل أو كلمة المرور غير صحيحة» for a
      // password that was right). Only after the password matches, so a stranger learns nothing about which addresses exist; one bcrypt compare either way.
      if (unproven) {
        if (await bcrypt.compare(password, unproven.password_hash)) {
          await logLoginAttempt({ userId: unproven.id, email, req, status: 'failed', failureReason: 'email_not_verified' });
          return res.status(401).json({
            error: 'ادخل برقم الموبايل لحد ما تأكد إيميلك — بعتنالك رسالة تأكيد على الإيميل، وبعد ما تأكده تقدر تدخل بيه.',
            code: 'EMAIL_NOT_VERIFIED',
          });
        }
      } else {
        await bcrypt.compareDummy(password);
      }
      // The log keeps the difference (a client the desk added, with no
      // password yet); the answer does not.
      logger.info('[login] %s for:', subExists ? 'no password set (subscriber only)' : 'no active account', logIdentifier);
      await logLoginAttempt({ ...tried, req, status: 'failed', failureReason: subExists ? 'password_not_set' : 'account_not_found' });
      return res.status(401).json({ error: INVALID_CREDENTIALS });
    }
    const user = rows[0];
    // Do not hold a scarce MySQL connection while bcrypt runs or while
    // logLoginAttempt acquires its own connection. At pool-sized login bursts
    // that otherwise forms a circular wait and every request times out.
    conn.release();
    conn = null;
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      logger.info('[login] wrong password for:', logIdentifier);
      await logLoginAttempt({ userId: user.id, email: user.email, req, status: 'failed', failureReason: 'wrong_password' });
      return res.status(401).json({ error: INVALID_CREDENTIALS });
    }
    // This browser has now proven the password: the login limiters stop
    // counting it with strangers on its network (lib/knownLogin.js).
    rememberKnownLogin(req, res, rawIdentifier);
    // An account serving a sharing lock is refused even with the right
    // password — checked after it, so the lock does not tell a stranger the
    // account exists.
    const activeLock = await getSharingLock(req.tenantId || 'tenant-default', user.id);
    if (activeLock.locked) {
      await logLoginAttempt({
        userId: user.id, email: user.email, req, status: 'failed', failureReason: 'sharing_locked',
      });
      return res.status(423).json({
        error: `الحساب موقوف مؤقتاً بسبب الاستخدام من أجهزة متعددة (${activeLock.reason || 'مشاركة الحساب'}). حاول لاحقاً أو تواصل مع الدعم.`,
        code: 'ACCOUNT_SHARING_LOCKED',
      });
    }
    // ── An important account (lib/mfaPolicy.js) owes the code sent to its email before it gets a session ──
    // — unless this browser proved the mailbox within the week and nobody has been guessing the password since (lib/trustedDevice.js).
    const needsCode = await accountNeedsEmailCode({ tenantId: req.tenantId || 'tenant-default', user });
    const trustedDevice = needsCode && await isTrustedDevice(req, { db: pool, tenantId: req.tenantId || 'tenant-default', user });
    if (needsCode && !trustedDevice) {
      try {
        return res.json(await startEmailCodeStep(req, { user, tenantId: req.tenantId || 'tenant-default', via: 'password' }));
      } catch (error) {
        if (!error.statusCode) throw error;
        await logLoginAttempt({ userId: user.id, email: user.email, req, status: 'failed', failureReason: String(error.code || 'email_code').toLowerCase() });
        return res.status(error.statusCode).json({ error: error.message, code: error.code });
      }
    }
    // Configured administrators count as staff for the concurrent-device rule.
    // is_staff is derived purely from the `staff` table, but an owner listed in
    // ADMIN_EMAILS/ADMIN_UIDS may have no row there at all — and that account is
    // the one most likely to have the admin panel and the public site open at
    // once, which are the same login. Without this it fell under the one-device
    // rule and evicted itself on every sign-in: the "logged out every few
    // minutes" report, with session_version climbing into the dozens.
    //
    // The rule exists to stop a paid account being shared for course video, so
    // customers keep it. This grants no permission — only concurrency.
    const isOperator = Boolean(user.is_staff)
      || isInstituteOwner({ email: user.email, uid: user.id, tenantId: req.tenantId });
    const session = await rotateSingleSession(pool, {
      userId: user.id, tenantId: req.tenantId || 'tenant-default', req,
      allowConcurrent: isOperator,
    });
    invalidateIdentity(req.tenantId, user.id, user.email);
    const token = signAccessToken({
      uid: user.id, email: user.email, tenantId: req.tenantId || 'tenant-default',
      sessionVersion: session.sessionVersion, sessionId: session.sessionId, mfaVerified: trustedDevice === true,
      // Signed into the token so middleware/auth.js never queries `staff` itself
      // (every staff lookup there must go through the tenant-scoped helper).
      // Decides concurrent-device allowance only — it grants no permission.
      isStaff: isOperator,
    });
    // Link subscriber record to this user account (best-effort) — by a proven
    // address only: a phone sign-in of an account whose email is still a claim
    // must not take the client record that holds that email.
    if (user.email && Number(user.email_unverified) !== 1) {
      pool.query(
        // `email = ?` rides uq_subs_tenant_email (the collation already ignores case): wrapping the column in LOWER(TRIM())
        // read every client of the tenant on each sign-in — 1.0 s of database time at 30,000 clients, nobody waiting on it.
        `UPDATE subscribers SET firebase_uid = ? WHERE tenant_id=? AND email = ? AND firebase_uid IS NULL LIMIT 1`,
        [user.id, req.tenantId, String(user.email).trim().toLowerCase()]
      ).catch(() => {});
    }
    // Track login count and last login. Columns are owned by migrations, not the login path.
    pool.query(
      `UPDATE users SET login_count = COALESCE(login_count, 0) + 1, last_login = NOW() WHERE id = ? AND tenant_id=?`,
      [user.id, req.tenantId]
    ).catch(() => {});
    // NOTE: Do NOT auto-create a subscriber record on login.
    // Only real paid subscribers (created by admin staff) should appear in the subscribers table.
    // Unenrolled users will see the "حسابك قيد المراجعة" screen after login — this is intentional.
    setAuthCookie(res, token);
    await logLoginAttempt({ userId: user.id, email: user.email, req, status: 'success' });
    // Runs AFTER the attempt is recorded so the current device counts. If this login
    // pushes the account past the allowance it is suspended and the session just
    // issued is revoked, so the token above stops working on the next request.
    const sharing = await enforceSharingLimit({
      tenantId: req.tenantId || 'tenant-default', userId: user.id, email: user.email,
    });
    if (sharing.locked) {
      // The row above says «نجح» — the password was right — but this sign-in is refused: the log says so too.
      await logLoginAttempt({ userId: user.id, email: user.email, req, status: 'failed', failureReason: 'sharing_limit_locked' });
      return res.status(423).json({
        error: `تم إيقاف الحساب مؤقتاً بعد تسجيل الدخول من ${sharing.distinctDevices} أجهزة مختلفة. تواصل مع الدعم.`,
        code: 'ACCOUNT_SHARING_LOCKED',
      });
    }
    res.json({ ok: true, user: { uid: user.id, email: user.email, displayName: user.name || '' } });
  } catch (err) {
    // A third device (lib/customerDevices.js): refused with the reason.
    if (err?.code === 'DEVICE_LIMIT' && !res.headersSent) {
      await logLoginAttempt({ ...(isEmail(rawIdentifier) ? { email: String(rawIdentifier).toLowerCase().trim() } : { phone: rawIdentifier }), req, status: 'failed', failureReason: 'device_limit' })
        .catch(() => {});
      return res.status(403).json({ error: err.message, code: err.code });
    }
    logger.error('[auth/login]', err);
    if (!res.headersSent) {
      const status = err && ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST'].includes(err.code) ? 503 : 500;
      res.status(status).json({ error: status === 503 ? 'Database unavailable' : 'Login failed' });
    }
  } finally { if (conn) conn.release(); }
});

// POST /api/auth/logout — invalidate token immediately (client must clear storage too)
router.post('/api/auth/logout', requireAuth, async (req, res) => {
  const { jti } = req.user || {};
  if (jti) await revokeToken(jti, tokenExpiryMs(req.user));
  await closeSingleSession(pool, {
    userId: req.user.uid, tenantId: req.tenantId, sessionId: req.user.session_id,
  });
  invalidateIdentity(req.tenantId, req.user.uid, req.user.email);
  clearAuthCookie(res);
  res.json({ ok: true });
});

// GET /api/auth/me
router.get('/api/auth/me', requireAuth, requireDb, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const [rows] = await conn.execute('SELECT id, email, name, phone, email_unverified FROM users WHERE id = ? AND tenant_id=?', [req.user.uid, req.tenantId]);
    if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
    const u = rows[0];
    let isAdmin = isInstituteOwner({ email: u.email, uid: u.id, tenantId: req.tenantId });
    let staffPermissions = null;
    let gridBound = false;
    if (!isAdmin) {
      // Staff with a full-access role — the list requireAdmin enforces. This
      // kept a list of its own that added daqqi_manager and online_manager, so
      // the panel showed those two every section and skipped their permission
      // checks while the server refused them the data behind it.
      const [[staff]] = u.email && Number(u.email_unverified) !== 1 ? await conn.execute(
        `SELECT role, permissions_json FROM staff WHERE tenant_id=? AND LOWER(TRIM(email)) COLLATE utf8mb4_unicode_ci = ? AND is_active = 1 LIMIT 1`,
        [req.tenantId, u.email.toLowerCase().trim()]
      ) : [[null]];
      if (staff && FULL_ACCESS_ROLES.includes(String(staff.role || '').toLowerCase())) isAdmin = true;
      // A manager whose grid was saved holds what the grid says (constants/permissions.js isGridBound): the panel is told the list, not '*'.
      gridBound = isGridBound(staff);
      // What this employee may do, decided once, here. The panel's first load
      // asks for a dozen lists and used to send them all whatever the account:
      // for anyone but an admin most came back 403, on every page load. It can
      // ask for what it holds now, and it holds this before the first request.
      // null for a customer, who is not staff at all.
      staffPermissions = staff ? resolvePermissions({ role: staff.role, permissions_json: staff.permissions_json }) : null;
    }
    // Surface the user's phone. Subscriber and lead rows come first because they
    // carry the number the desk has actually been calling; users.phone is the
    // fallback.
    //
    // That fallback was missing, and the comment here still claimed the users
    // table had no phone at all — it does, registration has stored the WhatsApp
    // identity there since 196_v25_phone_identity_leads_unique. A customer who
    // had just signed up with their number, and was not yet a subscriber or a
    // lead, got an empty string back: checkout then asked them to type in the
    // number they had given one screen earlier.
    //
    // The bare column, not lower-cased and trimmed in SQL: every page load of every employee runs this, an employee is in
    // neither table, and a function around the column put both indexes out of reach — each sign-in scanned all
    // the leads (0.67 s at 150,000, the head of every other request's chain). The column is utf8mb4_unicode_ci,
    // so case never mattered, and stored emails are trimmed (migration 207; the write paths trim).
    let phone = '';
    try {
      // Not by an address still waiting to be proven: that would show a
      // stranger the phone number of whoever the address belongs to.
      const em = Number(u.email_unverified) === 1 ? '' : (u.email || '').toLowerCase().trim();
      if (em) {
        const [[subRow]] = await conn.execute(
          "SELECT phone FROM subscribers WHERE tenant_id=? AND email=? AND phone IS NOT NULL AND phone<>'' LIMIT 1", [req.tenantId, em]
        );
        phone = subRow?.phone || '';
        if (!phone) {
          const [[leadRow]] = await conn.execute(
            "SELECT phone FROM leads WHERE tenant_id=? AND email=? AND phone IS NOT NULL AND phone<>'' ORDER BY created_at DESC LIMIT 1", [req.tenantId, em]
          );
          phone = leadRow?.phone || '';
        }
      }
      if (!phone) phone = u.phone || '';
    } catch { /* phone is best-effort */ }
    // Whether the delete buttons are drawn at all — «شيل من صلاحيات اي شخص غير
    // المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026). The server refuses
    // the deletion anyway (lib/deleteRights.js); this only stops the panel
    // offering a button that would answer 403. A customer is neither.
    let canDelete = false;
    let canManageDeleteRights = false;
    let canDeleteMoney = false;
    if (isAdmin || staffPermissions) {
      try {
        canDelete = await deleteRights.canDelete(req);
        canManageDeleteRights = await deleteRights.isDeleteManager(req);
        canDeleteMoney = await deleteRights.canDeleteMoneyRecords(req);
      } catch (error) { logger.warn('[auth/me] delete rights unavailable', { error: error.message }); }
    }
    // «Is this account a member of staff?» — what GET /api/me/is-staff answers, by the same rule (an active staff row of this institute by id or address, or the
    // owner), here on request (?include=isStaff) so the public site does not make a second request on every page. The panel does not ask and pays nothing.
    let isStaff;
    if (req.query.include === 'isStaff') {
      if (isInstituteOwner({ email: u.email, uid: u.id, tenantId: req.tenantId })) isStaff = true;
      else {
        const [[staffRow]] = await conn.execute(
          `SELECT id FROM staff WHERE tenant_id = ? AND (firebase_uid = ? OR LOWER(TRIM(email)) = ?) AND is_active = 1 AND deleted_at IS NULL LIMIT 1`,
          [req.tenantId, u.id, String(u.email || '').trim().toLowerCase()]);
        isStaff = Boolean(staffRow);
      }
    }
    res.json({ uid: u.id, email: u.email, emailVerified: Boolean(u.email) && Number(u.email_unverified) !== 1,
      displayName: u.name || '', phone, isAdmin,
      permissions: isAdmin && !gridBound ? '*' : staffPermissions, canDelete, canManageDeleteRights, canDeleteMoney,
      ...(isStaff === undefined ? {} : { isStaff }) });
  } catch (err) {
    logger.error('[auth/me]', err);
    if (!res.headersSent) {
      const status = err && ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST'].includes(err.code) ? 503 : 500;
      res.status(status).json({ error: status === 503 ? 'Database unavailable' : 'Server error' });
    }
  } finally { if (conn) conn.release(); }
});

module.exports = router;
