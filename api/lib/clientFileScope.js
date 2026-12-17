'use strict';

// Whose client file a member of staff may open: the one rule (review, 17 Dec 2026).
//
// The client's file (GET /api/staff/client/:code) opens for the administration, the managers, customer service and the Dokki desk
// (every client), a branch's reception (its branch's clients) and anyone else for the clients assigned to them, directly or through
// the lead they came from. Six screens of the same file (its payments, privacy export, course access, progress, QR card and devices)
// checked only the permission, so a rep who typed another rep's client id read that client's payments. Every such screen asks here.

const { pool } = require('./db');
const { resolveDataScope } = require('../constants/permissions');
const { canBookAnyClient } = require('./bookingAccess');

const seesEveryClient = req => Boolean(req.isSuperAdmin)
  || resolveDataScope(req.staffRecord, { isSuperAdmin: req.isSuperAdmin }) === 'all' || canBookAnyClient(req);

const MANAGERS = ['admin', 'manager', 'online_manager', 'daqqi_manager', 'tagamoa_manager'];

/** The rule as an SQL condition on `subscribers <alias>`: '' when every client is open. */
function clientFileScope(req, alias = 's') {
  const role = String(req.staffRecord?.role || '').toLowerCase();
  if (seesEveryClient(req) || MANAGERS.includes(role)) return { sql: '', params: [] };
  // A branch's reception sees its branch's clients (Dokki, or Tagamoa beside it).
  if (role === 'reception_daqqi') return { sql: ` AND ${alias}.branch='DAQQI'`, params: [] };
  if (role === 'reception_tagamoa') return { sql: ` AND ${alias}.branch='TAGAMOA'`, params: [] };
  return {
    sql: ` AND (${alias}.assigned_sales_id=? OR ${alias}.assigned_cs_id=? OR EXISTS (
      SELECT 1 FROM leads l WHERE l.id=${alias}.lead_id AND l.tenant_id=${alias}.tenant_id
        AND (l.assigned_sales_id=? OR l.assigned_cs_id=?)
    ))`,
    params: Array(4).fill(req.staffRecord?.id || ''),
  };
}

/** Route guard for /…/subscribers/:id/…: on to the handler when the client is in the caller's scope, else 404 (a client outside it is not shown to exist). */
async function requireClientInScope(req, res, next) {
  try {
    const scope = clientFileScope(req);
    // Whoever sees every client goes straight on: the screen itself says whether the client exists (an archived one included).
    if (!scope.sql) return next();
    const [[row]] = await pool.query(
      `SELECT s.id FROM subscribers s WHERE s.id=? AND s.tenant_id=?${scope.sql} LIMIT 1`,
      [req.params.id, req.tenantId, ...scope.params]);
    if (!row) return res.status(404).json({ error: 'العميل مش موجود أو خارج نطاقك', code: 'CLIENT_NOT_IN_SCOPE' });
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { clientFileScope, requireClientInScope, seesEveryClient };
