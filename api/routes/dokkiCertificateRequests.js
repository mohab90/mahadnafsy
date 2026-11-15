'use strict';
// «شهادات المعهد للدقي» (15 Nov 2026): the Dokki branch requests the institute certificates of a group of its clients; customer service processes them
// (lib/dokkiCertificateRequests.js). The branch's staff (manage_daqqi, the Dokki roles) create and read; the certificates desk (manage_certificates) processes.
const express = require('express');
const router = express.Router();
const logger = require('../lib/logger');
const { pool } = require('../lib/db');
const { requireAuth, requireAdminOrStaff, requireAnyPermission, requirePermission } = require('../middleware/auth');
const { resolveDataScope } = require('../constants/permissions');
const { signerName } = require('../lib/staffNames');
const { advanceRequest, createRequest, listRequests, roundClients, STEPS } = require('../lib/dokkiCertificateRequests');

const BRANCH_ROLES = new Set(['ADMIN', 'MANAGER', 'DAQQI_MANAGER', 'RECEPTION_DAQQI']);
const branchStaff = [requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), (req, res, next) => {
  if (req.isSuperAdmin) return next();
  const scope = resolveDataScope(req.staffRecord, { fallback: 'none' });
  const dokkiScope = scope === 'all' || scope.split(':')[1]?.split(',').includes('DAQQI');
  if (!req.staffRecord || !BRANCH_ROLES.has(String(req.staffRecord.role || '').toUpperCase()) || !dokkiScope) return res.status(403).json({ error: 'طلب شهادات الدقي لموظفي فرع الدقي بس', code: 'DOKKI_ONLY' });
  next();
}];
// Customer service and the administration process the requests; a branch-limited account (the Dokki desk included) only asks and reads.
const desk = [requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), (req, res, next) => {
  if (req.isSuperAdmin || resolveDataScope(req.staffRecord, { fallback: 'none' }) === 'all') return next();
  return res.status(403).json({ error: 'تجهيز الشهادات لخدمة العملاء والإدارة بس', code: 'CUSTOMER_SERVICE_ONLY' });
}];
const either = [requireAuth, requireAdminOrStaff, requireAnyPermission('manage_certificates', 'manage_daqqi')];

const refuse = (res, error, tag) => {
  if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ error: error.message, code: error.code });
  logger.error(tag, error.message);
  return res.status(500).json({ error: 'Internal server error' });
};

// The round's clients with what each paid and whether they can be picked.
router.get('/api/admin/dokki-certificate-requests/round-clients', ...branchStaff, async (req, res) => {
  try { res.json(await roundClients(pool, { tenantId: req.tenantId, roundId: String(req.query.roundId || '') })); } catch (error) { refuse(res, error, '[dokki-cert/clients]'); }
});

router.post('/api/admin/dokki-certificate-requests', ...branchStaff, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const made = await createRequest(conn, {
      tenantId: req.tenantId, roundId: String(req.body?.roundId || ''), subscriberIds: req.body?.subscriberIds,
      actor: { id: req.staffRecord?.id || null, name: signerName(req) },
    });
    await conn.commit();
    res.json({ ok: true, ...made });
  } catch (error) { await conn.rollback().catch(() => {}); refuse(res, error, '[dokki-cert/create]'); } finally { conn.release(); }
});

// Customer service sees them all; the branch sees its own (the same list: this tab holds only the branch's requests).
router.get('/api/admin/dokki-certificate-requests', ...either, async (req, res) => {
  try { res.json(await listRequests(pool, { tenantId: req.tenantId, status: STEPS.includes(req.query.status) ? req.query.status : null })); } catch (error) { refuse(res, error, '[dokki-cert/list]'); }
});

router.patch('/api/admin/dokki-certificate-requests/:id/status', ...desk, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const done = await advanceRequest(conn, { tenantId: req.tenantId, id: req.params.id, to: String(req.body?.status || ''), actor: signerName(req) });
    await conn.commit();
    res.json({ ok: true, ...done });
  } catch (error) { await conn.rollback().catch(() => {}); refuse(res, error, '[dokki-cert/status]'); } finally { conn.release(); }
});

module.exports = router;
