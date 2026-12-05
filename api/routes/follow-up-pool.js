'use strict';
// «داتا متابعة» — the leads and clients an employee who left handed back, waiting for the sales manager to distribute them (lib/followUpPool.js).

const express = require('express');
const router = express.Router();

const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { pool } = require('../lib/db');
const logger = require('../lib/logger');
const { sendRouteError } = require('../lib/helpers');
const { listPool, distributePool } = require('../lib/followUpPool');
const { writeAuditEvent } = require('../lib/auditTrail');

const MANAGER_ROLES = new Set(['manager', 'online_manager', 'sales_collection_manager', 'admin']);
function requireSalesManager(req, res, next) {
  const role = String(req.staffRecord?.role || '').toLowerCase();
  if (req.isSuperAdmin || MANAGER_ROLES.has(role)) return next();
  return res.status(403).json({ error: 'توزيع داتا المتابعة لمدير المبيعات والإدارة' });
}

router.get('/api/admin/follow-up-pool', requireAuth, requireAdminOrStaff, requirePermission('view_leads'), async (req, res) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const result = await listPool(pool, { tenantId: req.tenantId, kind: String(req.query.kind || 'all'), search: req.query.search, limit, offset });
    // Who held each row before.
    const fromIds = [...new Set(result.rows.map(row => row.followup_pool_from).filter(Boolean))];
    const [people] = fromIds.length ? await pool.query('SELECT id, name FROM staff WHERE tenant_id=? AND id IN (?)', [req.tenantId, fromIds]) : [[]];
    const names = new Map(people.map(person => [person.id, person.name]));
    // Who can take it: the sales side that is still employed.
    const [candidates] = await pool.query(
      "SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND role IN ('SALES','COLLECTION','SALES_COLLECTION','SALES_COLLECTION_MANAGER','ONLINE_MANAGER') ORDER BY name", [req.tenantId]);
    res.json({
      people: candidates,
      counts: result.counts,
      rows: result.rows.map(row => ({ type: row.kind, id: row.id, name: row.name, phone: row.phone, state: row.state, since: row.followup_pool_at, fromName: names.get(row.followup_pool_from) || null })),
    });
  } catch (error) { logger.error('[follow-up-pool]', error.message); sendRouteError(res, error); }
});

// Body: { items: [{ type: 'lead'|'client', id }], staffIds: [..] } — one person, or several taking turns.
router.post('/api/admin/follow-up-pool/distribute', requireAuth, requireAdminOrStaff, requirePermission('manage_leads'), requireSalesManager, async (req, res) => {
  const conn = await pool.getConnection();
  let started = false;
  try {
    const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 2000)
      .filter(item => item && ['lead', 'client'].includes(item.type) && item.id);
    const staffIds = [...new Set((Array.isArray(req.body?.staffIds) ? req.body.staffIds : []).map(String))].slice(0, 100);
    if (!items.length) return res.status(400).json({ error: 'اختار الداتا اللي هتتوزع' });
    if (!staffIds.length) return res.status(400).json({ error: 'اختار موظف أو أكتر للتوزيع' });
    const [people] = await conn.query(
      `SELECT id, name FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND id IN (?) ORDER BY FIELD(id, ?)`, [req.tenantId, staffIds, staffIds]);
    if (people.length !== staffIds.length) return res.status(400).json({ error: 'فيه موظف مش نشط أو مش موجود' });
    await conn.beginTransaction(); started = true;
    const moved = await distributePool(conn, { tenantId: req.tenantId, items, people, actor: req.staffRecord?.name || req.user?.email || 'مدير المبيعات' });
    await writeAuditEvent({ action: 'sales.follow_up_pool.distributed', entityType: 'follow_up_pool', severity: 'info', metadata: { moved, staff_ids: staffIds }, req, db: conn });
    await conn.commit(); started = false;
    res.json({ ok: true, ...moved });
  } catch (error) {
    if (started) await conn.rollback().catch(() => {});
    logger.error('[follow-up-pool/distribute]', error.message);
    sendRouteError(res, error);
  } finally { conn.release(); }
});

module.exports = router;
