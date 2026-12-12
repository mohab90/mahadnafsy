'use strict';
// «شهادات الروند» (23 Nov 2026): a Dokki round's clients with the state of each one's institute certificate, and the round's issued certificates as one document to print.
// Who: the branch's staff, the administration and the certificates desk (lib/dokkiCertificateAccess.js); the round must be a Dokki round (lib/dokkiCertificateRequests.js loadRound).
const crypto = require('node:crypto');
const express = require('express');
const router = express.Router();
const logger = require('../lib/logger');
const { pool } = require('../lib/db');
const { isBranchStaff, readers } = require('../lib/dokkiCertificateAccess');
const { issuedCertificateRows, roundCertificates } = require('../lib/dokkiRoundCertificates');
const { batchCertificatesPage } = require('../lib/certificateRender');
const { getBrandSettings } = require('../lib/brandSettings');
const { publicSiteUrl } = require('../lib/siteUrl');

const refuse = (res, error, tag) => {
  if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ error: error.message, code: error.code });
  logger.error(tag, error.message);
  return res.status(500).json({ error: 'Internal server error' });
};

// The Dokki rounds to choose from, newest first, each with how many clients it holds (counted by the database).
router.get('/api/admin/dokki-rounds/certificates', ...readers, async (req, res) => {
  try {
    const [rounds] = await pool.query(
      `SELECT r.id, r.code, r.status, r.start_date, COALESCE(NULLIF(c.title_ar, ''), c.title) AS course_title,
              (SELECT COUNT(*) FROM daqqi_attendees a WHERE a.tenant_id=r.tenant_id AND a.round_id=r.id) AS clients
         FROM daqqi_rounds r LEFT JOIN courses c ON c.id=r.course_id AND c.tenant_id=r.tenant_id
        WHERE r.tenant_id=? AND r.branch='DAQQI' ORDER BY r.start_date DESC, r.code DESC`, [req.tenantId]);
    res.json({ rounds: rounds.map(row => ({ id: row.id, code: row.code, status: row.status, startDate: row.start_date, courseTitle: row.course_title || '', clients: Number(row.clients) })) });
  } catch (error) { refuse(res, error, '[dokki-round-certs/rounds]'); }
});

router.get('/api/admin/dokki-rounds/:roundId/certificates', ...readers, async (req, res) => {
  try { res.json({ ...await roundCertificates(pool, { tenantId: req.tenantId, roundId: req.params.roundId }), canRequest: Boolean(req.isSuperAdmin || isBranchStaff(req)) }); } catch (error) { refuse(res, error, '[dokki-round-certs/list]'); }
});

// One document, one certificate per page, the same design as a single certificate's page; only certificates that exist are in it.
router.get('/api/admin/dokki-rounds/:roundId/certificates/print', ...readers, async (req, res) => {
  try {
    const { round, rows } = await issuedCertificateRows(pool, { tenantId: req.tenantId, roundId: req.params.roundId });
    const brand = await getBrandSettings(req.tenantId);
    const nonce = crypto.randomBytes(16).toString('base64');
    const clientBase = publicSiteUrl('CLIENT_URL');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`);
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(batchCertificatesPage({ rows, clientBase, nonce, title: `شهادات روند ${round.code}`, primaryColor: brand.primaryColor }));
  } catch (error) { refuse(res, error, '[dokki-round-certs/print]'); }
});

module.exports = router;
