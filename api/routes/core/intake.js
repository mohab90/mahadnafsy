'use strict';

const express = require('express');
const router = express.Router();
const logger = require('../../lib/logger');
const { pool } = require('../../lib/db');
const { redisHealth } = require('../../lib/rateLimitStore');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../../middleware/auth');
const { requireClientInScope } = require('../../lib/clientFileScope');

// The parts behind the status are for the server itself — the deploy script
// asks from 127.0.0.1. Anyone else reads the status (NEW-28: the public answer
// named the database and Redis).
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// The newest migration the database has. deploy-release.sh compares it with the
// newest file the release ships, so "the code is live but its schema is not"
// fails the deploy instead of the first request that needs the new column.
async function latestMigration() {
  try {
    const [[row]] = await pool.query('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1');
    return row?.version || null;
  } catch { return null; }
}

function diskReport() {
  try { return require('../../lib/diskUsage').diskHealth(); } catch { return null; }
}

router.get('/api/health', async (req, res) => {
  const local = LOOPBACK.has(req.ip);
  try {
    await pool.query('SELECT 1');
    const redis = await redisHealth();
    const ready = !redis.enabled || redis.ok;
    // A full disk is reported, not failed on: a deploy that rolled back over it
    // would leave the same full disk and the old code.
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ok' : 'degraded',
      ...(local ? { db: 'connected', redis, migration: await latestMigration(), disk: diskReport() } : {}),
      time: new Date().toISOString(),
    });
  } catch (error) {
    res.status(503).json({ status: 'error', ...(local ? { db: 'disconnected' } : {}) });
  }
});

router.get('/api/admin/subscribers/:id/payments', requireAuth, requireAdminOrStaff, requirePermission('view_orders'), requireClientInScope, async (req, res) => {
  try {
    const tenantId = req.tenantId || req.user?.tenant_id || 'tenant-default';
    const [[subscriber]] = await pool.query('SELECT id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [req.params.id, tenantId]);
    if (!subscriber) return res.status(404).json({ error: 'Subscriber not found' });
    const [rows] = await pool.query(
      `SELECT id, subscriber_id, course_id, bundle_id, amount, currency, payment_type,
              payment_method, transaction_id, is_installment, date, note, status, staff_id,
              staff_name, from_account, source, item_title, cert_type,
              certificate_request_id, branch
         FROM payments
        WHERE subscriber_id=? AND tenant_id=? AND deleted_at IS NULL
        ORDER BY date ASC`,
      [req.params.id, tenantId]
    );
    res.json(rows.map(payment => ({
      id: payment.id,
      amount: Number(payment.amount) || 0,
      currency: payment.currency || 'EGP',
      paymentType: String(payment.payment_type || 'other').toLowerCase(),
      paymentMethod: payment.payment_method || null,
      transactionId: payment.transaction_id || null,
      isInstallment: Boolean(payment.is_installment),
      courseId: payment.course_id || null,
      bundleId: payment.bundle_id || null,
      note: payment.note || null,
      at: payment.date instanceof Date ? payment.date.toISOString().slice(0, 10) : String(payment.date || '').slice(0, 10),
      status: payment.status || 'paid',
      staffId: payment.staff_id || null,
      staffName: payment.staff_name || null,
      fromAccountNumber: payment.from_account || null,
      source: payment.source || null,
      itemTitle: payment.item_title || null,
      certType: payment.cert_type || null,
      certId: payment.certificate_request_id || null,
      branch: payment.branch || null,
    })));
  } catch (error) {
    logger.error('[subscriber-payments]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
