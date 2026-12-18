'use strict';
/**
 * Repairs for what the daily integrity check raises («تنبيه سلامة البيانات المالية»), from the admin screen («المالية ← المطابقة»):
 *   paid_course_no_access_at_all        lib/paidWithoutAccess.js       clients who paid and can open nothing
 *   converted_leads_without_subscriber  lib/convertedLeadsWithoutClient.js  converted leads with no live client
 *
 * Each has a preview (GET: every case, what would be done and why, nothing written) and an apply (POST: only the ids the admin ticked, with confirm:true,
 * after a backup file under the backups folder's repairs/). Admins only. The same logic the command-line tools run, so the screen and the shell agree.
 */
const express = require('express');
const path = require('path');
const { pool } = require('../lib/db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { writeAuditEvent } = require('../lib/auditTrail');
const paidWithoutAccess = require('../lib/paidWithoutAccess');
const convertedLeads = require('../lib/convertedLeadsWithoutClient');
const logger = require('../lib/logger').child({ route: 'integrity-repair' });

const router = express.Router();
const REPAIRS = {
  'paid-without-access': { lib: paidWithoutAccess, entity: 'payment', action: 'integrity.paid_without_access.apply' },
  'converted-leads': { lib: convertedLeads, entity: 'lead', action: 'integrity.converted_leads.apply' },
};

const backupDir = () => path.join(require('../lib/dbBackup').DIR, 'repairs');
const idList = value => (Array.isArray(value) ? value : []).map(item => String(item || '').trim()).filter(Boolean).slice(0, 200);

router.get('/api/admin/integrity/:repair', requireAuth, requireAdmin, async (req, res) => {
  const repair = REPAIRS[req.params.repair];
  if (!repair) return res.status(404).json({ error: 'Unknown repair' });
  try {
    const rows = repair.lib.describe(await repair.lib.plan(pool, req.tenantId || 'tenant-default'));
    res.json({ rows, toFix: rows.filter(row => row.action !== 'skip').length, checkedAt: new Date().toISOString() });
  } catch (error) {
    logger.error('[integrity-preview]', error.message);
    res.status(500).json({ error: 'تعذر تجهيز المعاينة' });
  }
});

router.post('/api/admin/integrity/:repair/apply', requireAuth, requireAdmin, async (req, res) => {
  const repair = REPAIRS[req.params.repair];
  if (!repair) return res.status(404).json({ error: 'Unknown repair' });
  const ids = idList(req.body?.ids);
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'لازم تأكيد التنفيذ' });
  if (!ids.length) return res.status(400).json({ error: 'اختار الحالات اللي هتتصلح' });
  try {
    const actor = req.user?.email || 'admin';
    const result = await repair.lib.apply(pool, req.tenantId || 'tenant-default', ids, { backupDir: backupDir(), actor, log: line => logger.info(line) });
    await writeAuditEvent({
      req, action: repair.action, entityType: repair.entity, severity: 'warning',
      metadata: { requested: ids.length, done: result.done, skipped: result.skipped, backup: result.backup },
    }).catch(error => logger.warn('[integrity-audit]', error.message));
    res.json(result);
  } catch (error) {
    logger.error('[integrity-apply]', error.message);
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'تعذر التنفيذ — ولا حاجة اتغيرت في الحالات اللي فشلت' });
  }
});

module.exports = router;
