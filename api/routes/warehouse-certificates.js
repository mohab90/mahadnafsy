'use strict';
/**
 * The warehouse sheet's certificates («دولي 26»، «محلي 26»; tools/import-warehouse-certificates.cjs fills them), on the certificates desk.
 *
 * 28 Nov 2026: each tied to the client it belongs to, or flagged. 29 Nov 2026, the owner: they move through the external certificates' tabs like the rest — a sheet
 * certificate starts in the warehouse, and the same buttons take it to في الجهة / في الشحن / العميل استلم / مرتجع, each press kept with who and when
 * (certificate_status_changes) — the client on the system is the name shown, and one not yet tied to a client gets «ربط بعميل».
 *
 *   GET   /api/admin/warehouse-certificates?statuses=&sheet=&match=&q=&page=   the list (statuses: the tab's)
 *   PATCH /api/admin/warehouse-certificates/:id/status   { status, shipping }   a button
 *   PATCH /api/admin/warehouse-certificates/:id/address  { address, governorate }  kept before it is shipped
 *   PATCH /api/admin/warehouse-certificates/:id/link     { subscriberId|null }  «ربط بعميل» (null unties)
 *   GET   /api/admin/warehouse-certificates/client-search?q=                    the clients a link can pick
 */
const express = require('express');
const logger = require('../lib/logger');
const { pool } = require('../lib/db');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { checkAddress, checkShipping } = require('../lib/certificateShipping');
const { dateOnlyInTimeZone } = require('../lib/dates');
const { matchingSpellings } = require('../lib/phoneNumber');
const { actorName } = require('../lib/clientHistory');
const { recordStatusChange, lastChanges, lastContacts } = require('../lib/certificateStatusChanges');

const router = express.Router();
const desk = [requireAuth, requireAdminOrStaff, requirePermission('manage_certificates')];
const SHEETS = ['INTERNATIONAL', 'LOCAL'];
const MATCHES = ['MATCHED', 'AMBIGUOUS', 'LEAD_ONLY', 'UNMATCHED'];
const STATUSES = ['IN_PROGRESS', 'IN_WAREHOUSE', 'SHIPPED', 'DELIVERED', 'RETURNED'];
const PAGE_SIZE = 50;
const dayOf = value => (value ? dateOnlyInTimeZone(new Date(value)) : null);
const parseIds = text => { try { const ids = JSON.parse(text || '[]'); return Array.isArray(ids) ? ids : []; } catch { return []; } };

router.get('/api/admin/warehouse-certificates', requireAuth, requireAdminOrStaff, requirePermission('manage_warehouse_certificates'), async (req, res) => {
  try {
    const sheet = SHEETS.includes(String(req.query.sheet || '').toUpperCase()) ? String(req.query.sheet).toUpperCase() : 'all';
    const match = MATCHES.includes(String(req.query.match || '').toUpperCase()) ? String(req.query.match).toUpperCase() : 'all';
    const statuses = String(req.query.statuses || '').toUpperCase().split(',').filter(item => STATUSES.includes(item));
    const base = ['w.tenant_id = ?'];
    const baseParams = [req.tenantId];
    if (sheet !== 'all') { base.push('w.sheet = ?'); baseParams.push(sheet); }
    if (statuses.length) { base.push(`w.status IN (${statuses.map(() => '?').join(',')})`); baseParams.push(...statuses); }
    if (req.query.wanted === '1') base.push('w.wanted_at IS NOT NULL');
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
      base.push('(w.client_name LIKE ? OR w.phone LIKE ? OR w.course LIKE ? OR s.name LIKE ? OR s.client_code LIKE ? OR s.phone LIKE ?)');
      baseParams.push(like, like, like, like, like, like);
    }
    const where = [...base];
    const params = [...baseParams];
    if (match !== 'all') { where.push('w.match_status = ?'); params.push(match); }
    const from = `FROM warehouse_sheet_certificates w
      LEFT JOIN subscribers s ON s.id = w.subscriber_id AND s.tenant_id = w.tenant_id AND s.deleted_at IS NULL
      LEFT JOIN leads l ON l.id = w.lead_id`;

    const [[total]] = await pool.query(`SELECT COUNT(*) AS n ${from} WHERE ${where.join(' AND ')}`, params);
    const everything = req.query.all === '1';
    const limit = everything ? 5000 : PAGE_SIZE;
    const pages = Math.max(1, Math.ceil(Number(total.n) / limit));
    const page = everything ? 1 : Math.min(Math.max(1, Number.parseInt(req.query.page, 10) || 1), pages);
    const [rows] = await pool.query(
      `SELECT w.*, s.name AS client_record_name, s.client_code, s.phone AS client_phone, s.branch AS client_branch, l.name AS lead_name
         ${from} WHERE ${where.join(' AND ')}
        ORDER BY FIELD(w.sheet, 'INTERNATIONAL', 'LOCAL'), MIN(w.sheet_row) OVER (PARTITION BY w.sheet, COALESCE(w.subscriber_id, w.id)), COALESCE(w.subscriber_id, w.id), w.sheet_row LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
    // The chips count over the search, the sheet and the tab, not over the chosen result, so every chip says what clicking it would show.
    const [byMatch] = await pool.query(`SELECT w.match_status, COUNT(*) AS n ${from} WHERE ${base.join(' AND ')} GROUP BY w.match_status`, baseParams);
    const [bySheet] = await pool.query('SELECT sheet, COUNT(*) AS n, MAX(imported_at) AS imported_at FROM warehouse_sheet_certificates WHERE tenant_id = ? GROUP BY sheet', [req.tenantId]);

    // The candidates of an AMBIGUOUS row, named, so «ربط بعميل» can offer them first.
    const candidateIds = [...new Set(rows.flatMap(row => parseIds(row.candidate_ids)))];
    const candidates = new Map();
    if (candidateIds.length) {
      const [found] = await pool.query(`SELECT id, name, client_code, phone FROM subscribers WHERE tenant_id = ? AND id IN (${candidateIds.map(() => '?').join(',')})`, [req.tenantId, ...candidateIds]);
      for (const row of found) candidates.set(row.id, { id: row.id, name: row.name, clientCode: row.client_code || '', phone: row.phone || '' });
    }
    const changes = await lastChanges(pool, { tenantId: req.tenantId, kind: 'sheet', ids: rows.map(row => row.id) });
    const contacts = await lastContacts(pool, { tenantId: req.tenantId, subscriberIds: rows.map(row => row.subscriber_id) });

    res.json({
      rows: rows.map(row => ({
        id: row.id, sheet: row.sheet, sheetRow: row.sheet_row, entryDate: dayOf(row.entry_date),
        clientName: row.client_name, course: row.course || '', certificateType: row.certificate_type || '', phone: row.phone || '', address: row.address || '', notes: row.notes || '',
        status: String(row.status || 'IN_WAREHOUSE').toLowerCase(),
        shippingAddress: row.shipping_address || '', governorate: row.shipping_governorate || '', shippedAt: dayOf(row.shipped_at), deliveredAt: row.delivered_at || null,
        wanted: Boolean(row.wanted_at), wantedBy: row.wanted_by || null, wantedAt: row.wanted_at || null,
        match: row.match_status, matchBy: row.match_by || null, linkedBy: row.linked_by || null,
        client: row.subscriber_id && row.client_record_name != null
          ? { id: row.subscriber_id, name: row.client_record_name || '', clientCode: row.client_code || '', phone: row.client_phone || '', branch: row.client_branch || '' } : null,
        lead: row.lead_id ? { id: row.lead_id, name: row.lead_name || '' } : null,
        candidates: parseIds(row.candidate_ids).map(id => candidates.get(id) || { id, name: '', clientCode: '', phone: '' }),
        lastChange: changes.get(String(row.id)) || null,
        lastContact: row.subscriber_id ? contacts.get(String(row.subscriber_id)) || null : null,
      })),
      total: Number(total.n), page, pages, pageSize: limit,
      counts: Object.fromEntries(MATCHES.map(key => [key, Number((byMatch.find(row => row.match_status === key) || {}).n || 0)])),
      sheets: Object.fromEntries(SHEETS.map(key => [key, Number((bySheet.find(row => row.sheet === key) || {}).n || 0)])),
      importedAt: bySheet.reduce((latest, row) => (!latest || (row.imported_at && row.imported_at > latest) ? row.imported_at : latest), null),
    });
  } catch (e) { logger.error('[warehouse-certificates]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// A button: في الجهة / في المخزن / في الشحن (with the address, the governorate and the day, checked as the requests' are) / العميل استلم / مرتجع.
router.patch('/api/admin/warehouse-certificates/:id/status', requireAuth, requireAdminOrStaff, requirePermission('manage_warehouse_certificates'), async (req, res) => {
  let conn;
  try {
    const status = String(req.body?.status || '').toUpperCase();
    if (!STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of: ${STATUSES.join(', ')}`, code: 'STATUS_INVALID' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[row]] = await conn.query('SELECT * FROM warehouse_sheet_certificates WHERE id = ? AND tenant_id = ? FOR UPDATE', [req.params.id, req.tenantId]);
    if (!row) { await conn.rollback(); return res.status(404).json({ error: 'Not found' }); }
    const sets = ['status = ?'];
    const params = [status];
    if (status !== row.status) sets.push('wanted_at = NULL', 'wanted_by = NULL');
    if (status === 'SHIPPED') {
      const shipping = req.body?.shipping && typeof req.body.shipping === 'object' ? req.body.shipping : {};
      const checked = checkShipping(shipping, { address: row.shipping_address || row.address, governorate: row.shipping_governorate, day: dayOf(row.shipped_at) }, dateOnlyInTimeZone());
      if (!checked.ok) { await conn.rollback(); return res.status(400).json({ error: checked.error, code: checked.code }); }
      sets.push('shipping_address = ?', 'shipping_governorate = ?', 'shipped_at = ?');
      params.push(checked.address, checked.governorate, checked.sentOn);
    }
    if (status === 'DELIVERED' && row.status !== 'DELIVERED') sets.push('delivered_at = NOW()');
    await conn.query(`UPDATE warehouse_sheet_certificates SET ${sets.join(', ')} WHERE id = ? AND tenant_id = ?`, [...params, row.id, req.tenantId]);
    await recordStatusChange(conn, { tenantId: req.tenantId, kind: 'sheet', id: row.id, from: row.status, to: status, req });
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    if (conn) await conn.rollback().catch(() => {});
    logger.error('[warehouse-certificates/status]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { if (conn) conn.release(); }
});

// «مطلوبة للشحن» on and off: only a certificate that is in the warehouse.
router.patch('/api/admin/warehouse-certificates/:id/wanted', requireAuth, requireAdminOrStaff, requirePermission('manage_warehouse_certificates'), async (req, res) => {
  try {
    const on = req.body?.wanted === true;
    const [result] = await pool.query(
      `UPDATE warehouse_sheet_certificates SET wanted_at = ${on ? 'NOW()' : 'NULL'}, wanted_by = ? WHERE id = ? AND tenant_id = ?${on ? " AND status = 'IN_WAREHOUSE'" : ''}`,
      [on ? (actorName(req) || '').slice(0, 160) : null, req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(409).json({ error: 'الشهادة دي مش في المخزن', code: 'NOT_IN_WAREHOUSE' });
    res.json({ ok: true, wanted: on });
  } catch (e) { logger.error('[warehouse-certificates/wanted]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «العنوان والمحافظة», kept before it is shipped: «في الشحن» then asks for nothing.
router.patch('/api/admin/warehouse-certificates/:id/address', requireAuth, requireAdminOrStaff, requirePermission('manage_warehouse_certificates'), async (req, res) => {
  try {
    const checked = checkAddress(req.body, dateOnlyInTimeZone());
    if (!checked.ok) return res.status(400).json({ error: checked.error, code: checked.code });
    const [result] = await pool.query('UPDATE warehouse_sheet_certificates SET shipping_address = ?, shipping_governorate = ? WHERE id = ? AND tenant_id = ?',
      [checked.address, checked.governorate, req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (e) { logger.error('[warehouse-certificates/address]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «ربط بعميل»: tie a sheet certificate to a client by hand (a re-import of the sheet keeps it), or untie it with null.
router.patch('/api/admin/warehouse-certificates/:id/link', requireAuth, requireAdminOrStaff, requirePermission('manage_warehouse_certificates'), async (req, res) => {
  try {
    const subscriberId = req.body?.subscriberId == null || req.body.subscriberId === '' ? null : String(req.body.subscriberId).slice(0, 36);
    const [[row]] = await pool.query('SELECT id FROM warehouse_sheet_certificates WHERE id = ? AND tenant_id = ?', [req.params.id, req.tenantId]);
    if (!row) return res.status(404).json({ error: 'Not found' });
    if (subscriberId) {
      const [[client]] = await pool.query('SELECT id FROM subscribers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL', [subscriberId, req.tenantId]);
      if (!client) return res.status(404).json({ error: 'العميل مش موجود', code: 'CLIENT_NOT_FOUND' });
      await pool.query(
        `UPDATE warehouse_sheet_certificates SET subscriber_id = ?, match_status = 'MATCHED', match_by = NULL, candidate_ids = NULL, linked_by = ?
          WHERE id = ? AND tenant_id = ?`, [subscriberId, (actorName(req) || 'موظف').slice(0, 160), row.id, req.tenantId]);
    } else {
      await pool.query(
        `UPDATE warehouse_sheet_certificates SET subscriber_id = NULL, match_status = 'UNMATCHED', match_by = NULL, linked_by = ? WHERE id = ? AND tenant_id = ?`,
        [(actorName(req) || 'موظف').slice(0, 160), row.id, req.tenantId]);
    }
    res.json({ ok: true });
  } catch (e) { logger.error('[warehouse-certificates/link]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// The clients «ربط بعميل» can pick: by the number (every spelling of it), the name or the client code. Ten at most.
router.get('/api/admin/warehouse-certificates/client-search', requireAuth, requireAdminOrStaff, requirePermission('manage_warehouse_certificates'), async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q.length < 2) return res.json({ clients: [] });
    const spellings = matchingSpellings(q);
    const like = `%${q.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
    const [rows] = await pool.query(
      `SELECT id, name, client_code, phone FROM subscribers
        WHERE tenant_id = ? AND deleted_at IS NULL
          AND (name LIKE ? OR client_code = ?${spellings.length ? ` OR phone_digits IN (${spellings.map(() => '?').join(',')})` : ''})
        ORDER BY name LIMIT 10`, [req.tenantId, like, q, ...spellings]);
    res.json({ clients: rows.map(row => ({ id: row.id, name: row.name, clientCode: row.client_code || '', phone: row.phone || '' })) });
  } catch (e) { logger.error('[warehouse-certificates/client-search]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = router;
