'use strict';
const logger = require('../lib/logger');
const express = require('express');
const router = express.Router();

const { pool } = require('../lib/db');
const { ensureNotificationsTable } = require('../lib/notification');
const { requireAuth, requireAdminOrStaff, requirePermission, requirePermissionOrOwnRows } = require('../middleware/auth');
const { visibleBroadcastTypes, TYPE_AUDIENCE, ADMINISTRATION_TYPES, isAdministration } = require('../lib/notificationAudience');
const { PHYSICAL_BRANCH_KEYS, boundBranch } = require('../lib/physicalBranches');

const viewerKey = req => req.staffRecord?.id
  ? `staff:${req.staffRecord.id}`
  : `admin:${req.user?.uid || String(req.user?.email || '').toLowerCase()}`;

// What the bell holds: the last 30 days. Older broadcasts are not news, and a
// new employee opened a bell reading thousands unread.
const WINDOW_SQL = ' AND n.created_at >= NOW() - INTERVAL 30 DAY';

/**
 * The bell used to be gated on manage_notifications / manage_inbox, so an
 * employee without either got a 403 and an empty bell — including for
 * notifications raised about their own tickets and their own leave requests.
 * Visibility belongs in the query, not on the door: everyone may open the bell,
 * and what it holds is decided per row.
 */
const visibilitySql = req => {
  const staffId = req.staffRecord?.id || '';
  // The owner and the admin: only what needs a decision or a repair, whoever it was addressed to — not every rep's follow-ups and messages (lib/notificationAudience.js).
  if (req.isSuperAdmin || isAdministration(req.staffRecord)) {
    return {
      sql: ` AND n.type IN (${ADMINISTRATION_TYPES.map(() => '?').join(',')}) AND (n.recipient_staff_id IS NULL OR n.recipient_staff_id=?)`,
      params: [...ADMINISTRATION_TYPES, staffId],
    };
  }
  const allowedTypes = visibleBroadcastTypes(req.staffRecord);
  const restricted = Object.keys(TYPE_AUDIENCE);

  // Mine, or a broadcast whose type I am cleared for, or a general broadcast.
  const typeClause = allowedTypes.length
    ? `n.type IN (${allowedTypes.map(() => '?').join(',')}) OR `
    : '';
  // A branch's own staff are not told of another branch's broadcasts — its late clients (lib/dokkiLateAlert.js carries the branch in data_json): the
  // Tagamoa desk holds manage_daqqi too, and its bell read «عملاء الدقي المتأخرين» (25 Nov 2026, logic sweep).
  const bound = boundBranch(req);
  const others = bound ? PHYSICAL_BRANCH_KEYS.filter(key => key !== bound) : [];
  const otherBranches = others.map(() => ` AND (n.recipient_staff_id=? OR COALESCE(n.data_json, '') NOT LIKE ?)`).join('');
  return {
    sql: ` AND (n.recipient_staff_id=? OR ((n.recipient_staff_id IS NULL) AND (${typeClause}n.type NOT IN (${restricted.map(() => '?').join(',')}))))${otherBranches}`,
    params: [staffId, ...allowedTypes, ...restricted, ...others.flatMap(key => [staffId, `%"branch":"${key}"%`])],
  };
};

// GET /api/admin/notifications
router.get('/api/admin/notifications', requireAuth, requireAdminOrStaff, requirePermissionOrOwnRows('view_dashboard'), async (req, res) => {
  try {
    await ensureNotificationsTable();
    const visibility = visibilitySql(req);
    const [rows] = await pool.query(
      `SELECT n.id, n.type, n.title, n.message, n.data_json,
              COALESCE(r.read_at, n.read_at) AS read_at, n.created_at
         FROM notifications n
         LEFT JOIN notification_reads r
           ON r.notification_id=n.id AND r.tenant_id=n.tenant_id AND r.viewer_key=?
        WHERE n.tenant_id=?${WINDOW_SQL}${visibility.sql}
        ORDER BY n.created_at DESC LIMIT 100`,
      [viewerKey(req), req.tenantId, ...visibility.params]
    );
    // Counted over everything the viewer can see, not the 100 rows sent: the
    // badge read «99» for anyone with more unread than fit on the list.
    const [[{ unread }]] = await pool.query(
      `SELECT COUNT(*) AS unread
         FROM notifications n
         LEFT JOIN notification_reads r
           ON r.notification_id=n.id AND r.tenant_id=n.tenant_id AND r.viewer_key=?
        WHERE n.tenant_id=?${WINDOW_SQL}${visibility.sql} AND r.read_at IS NULL AND n.read_at IS NULL`,
      [viewerKey(req), req.tenantId, ...visibility.params]
    );
    res.json({ rows, unread: Number(unread) || 0 });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PERF-04: PUT /api/admin/notifications used to live here — a bulk upsert (up to
// 200 items, each doing a SELECT-then-INSERT-or-UPDATE, so up to 400 sequential
// queries per call) for admin broadcast notifications. Its own comment claimed the
// frontend's saveNotifications()/persistNotificationsToConfig() called it, but that
// helper actually PUTs to /api/admin/notification-settings (routes/config.js — a
// single JSON-blob tenant setting, not this table) — this route had zero callers.
// Removed rather than optimized.

// PATCH /api/admin/notifications/read-all
router.patch('/api/admin/notifications/read-all', requireAuth, requireAdminOrStaff, requirePermissionOrOwnRows('view_dashboard'), async (req, res) => {
  try {
    await ensureNotificationsTable();
    const visibility = visibilitySql(req);
    await pool.query(
      `INSERT INTO notification_reads (notification_id, tenant_id, viewer_key, read_at)
       SELECT n.id, n.tenant_id, ?, NOW()
         FROM notifications n
        WHERE n.tenant_id=?${WINDOW_SQL}${visibility.sql}
       ON DUPLICATE KEY UPDATE read_at=VALUES(read_at)`,
      [viewerKey(req), req.tenantId, ...visibility.params]);
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /api/admin/notifications/:id/read
router.patch('/api/admin/notifications/:id/read', requireAuth, requireAdminOrStaff, requirePermissionOrOwnRows('view_dashboard'), async (req, res) => {
  try {
    await ensureNotificationsTable();
    const visibility = visibilitySql(req);
    const [result] = await pool.query(
      `INSERT INTO notification_reads (notification_id, tenant_id, viewer_key, read_at)
       SELECT n.id, n.tenant_id, ?, NOW()
         FROM notifications n
        WHERE n.id=? AND n.tenant_id=?${visibility.sql}
       ON DUPLICATE KEY UPDATE read_at=VALUES(read_at)`,
      [viewerKey(req), req.params.id, req.tenantId, ...visibility.params]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Notification not found' });
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// DELETE /api/admin/notifications/:id — NotifInboxMgmtTab.tsx's delete button (NOT-01/02).
router.delete('/api/admin/notifications/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_notifications'), async (req, res) => {
  try {
    await ensureNotificationsTable();
    const [result] = await pool.query('DELETE FROM notifications WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Notification not found' });
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
