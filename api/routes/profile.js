'use strict';

const express = require('express');
const { createHash } = require('crypto');
const router = express.Router();

const { pool } = require('../lib/db');
const { isInstituteOwner, requireAuth } = require('../middleware/auth');
const { sanitize } = require('../lib/helpers');
const { clientOfLead } = require('../lib/clientIdentityCopies');
const { findLeadByContact } = require('../lib/leadMatching');
const logger = require('../lib/logger').child({ route: 'profile' });

// Staff identity check for the authenticated tenant.
router.get('/api/me/is-staff', requireAuth, async (req, res) => {
  try {
    const { uid, email } = req.user;
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (isInstituteOwner({ email, uid, tenantId: req.tenantId })) {
      return res.json({ isStaff: true, isAdmin: true });
    }
    const [[row]] = await pool.query(
      `SELECT id, role
       FROM staff
       WHERE tenant_id = ?
         AND (firebase_uid = ? OR LOWER(TRIM(email)) = ?)
         AND is_active = 1
         AND deleted_at IS NULL
       LIMIT 1`,
      [req.tenantId, uid, normalizedEmail]
    );
    res.json({ isStaff: !!row, isAdmin: false, staffId: row?.id, role: row?.role });
  } catch (e) {
    logger.error('profile route failed', { error: e.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// «أكّد رقمك» (25 Nov 2026): the account's WhatsApp number is proven by a code before it ties the account to an old client's record
// (lib/phoneVerification.js). The site asks it of an account that has a number and no client record yet.
const phoneVerification = require('../lib/phoneVerification');
const phoneFailure = (res, error) => {
  if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code });
  logger.error('phone verification failed', { error: error.message });
  return res.status(500).json({ error: 'حصلت مشكلة — جرب تاني' });
};
router.get('/api/me/phone', requireAuth, async (req, res) => {
  try {
    const status = await phoneVerification.phoneStatus({ tenantId: req.tenantId, userId: req.user.uid });
    const [[client]] = await pool.query('SELECT 1 AS ok FROM subscribers WHERE tenant_id=? AND firebase_uid=? AND deleted_at IS NULL LIMIT 1', [req.tenantId, req.user.uid]);
    res.set('Cache-Control', 'no-store');
    res.json({ ...status, hasClientRecord: Boolean(client) });
  } catch (error) { phoneFailure(res, error); }
});
router.post('/api/me/phone/request-code', requireAuth, async (req, res) => {
  try { res.json(await phoneVerification.requestPhoneCode({ tenantId: req.tenantId, userId: req.user.uid })); } catch (error) { phoneFailure(res, error); }
});
router.post('/api/me/phone/verify', requireAuth, async (req, res) => {
  try { res.json(await phoneVerification.verifyPhoneCode({ tenantId: req.tenantId, userId: req.user.uid, code: req.body?.code })); } catch (error) { phoneFailure(res, error); }
});

// Logged-in user opts in for a course / confirms interest.
router.post('/api/me/register-interest', requireAuth, async (req, res) => {
  try {
    const { name, phone, source } = req.body || {};
    const { uid, email } = req.user;
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const safeName = sanitize(name || normalizedEmail.split('@')[0] || 'مستخدم', 255);
    // Kept in the one shape every lead has (lib/phoneNumber.js storedPhone).
    const safePhone = require('../lib/phoneNumber').storedPhone(sanitize(phone || '', 50));
    const safeSource = sanitize(source || 'تسجيل اهتمام', 255);
    // Stable per tenant + account, so retries cannot create duplicate interest leads.
    const digest = createHash('sha256')
      .update(`${req.tenantId}:${uid || normalizedEmail}`)
      .digest('hex')
      .slice(0, 32);
    const id = `reg-${digest}`;

    // The lead these contact details already name is this person's lead (13 Dec 2026, the owner: no lead twice by
    // phone or email). The key above only met a lead stored in this very number's spelling, so a lead under the
    // account's email, or the number written another way, got a twin. That lead is left as it is: anyone can type a
    // number, and the desk's details win.
    const [[ownLead]] = await pool.query('SELECT id FROM leads WHERE id=? AND tenant_id=? LIMIT 1', [id, req.tenantId]);
    if (!ownLead) {
      const known = await findLeadByContact(pool, { tenantId: req.tenantId, phone: safePhone, email: normalizedEmail, includeHidden: true });
      if (known) return res.json({ ok: true, leadId: known.id });
    }

    // The row may be found by its number (one number is one lead): somebody else's is left as it is, and a lead that became a client carries the client's name and number.
    const client = await clientOfLead(pool, { tenantId: req.tenantId, leadId: id });
    const own = client ? 'FALSE' : 'id=VALUES(id)';
    await pool.query(
      `INSERT INTO leads (id, tenant_id, name, email, phone, source, status)
       VALUES (?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         name=IF(${own}, VALUES(name), name),
         email=IF(${own}, VALUES(email), email),
         phone=IF(${own}, VALUES(phone), phone),
         source=IF(${own}, VALUES(source), source),
         hidden=IF(${own}, 0, hidden),
         deleted_at=IF(${own}, NULL, deleted_at)`,
      [id, req.tenantId, safeName, normalizedEmail || null, safePhone || null, safeSource, 'new']
    );
    res.json({ ok: true, leadId: id });
  } catch (e) {
    logger.error('profile route failed', { error: e.message });
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
