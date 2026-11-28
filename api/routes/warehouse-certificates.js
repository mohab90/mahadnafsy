'use strict';
/**
 * «شهادات المخزن» (28 Nov 2026, the owner): the warehouse sheet's certificates («دولي 26», «محلي 26»; tools/import-warehouse-certificates.cjs fills them), each with the client
 * it is tied to or the flag saying why it is not. The tab's toggle is `sheet` (all | INTERNATIONAL | LOCAL); `match` narrows to one result; `q` searches the name, the number
 * and the course. Read-only, for whoever works the certificates desk (manage_certificates).
 */
const express = require('express');
const logger = require('../lib/logger');
const { pool } = require('../lib/db');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');

const router = express.Router();
const SHEETS = ['INTERNATIONAL', 'LOCAL'];
const MATCHES = ['MATCHED', 'AMBIGUOUS', 'LEAD_ONLY', 'UNMATCHED'];
const PAGE_SIZE = 50;

router.get('/api/admin/warehouse-certificates', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const sheet = SHEETS.includes(String(req.query.sheet || '').toUpperCase()) ? String(req.query.sheet).toUpperCase() : 'all';
    const match = MATCHES.includes(String(req.query.match || '').toUpperCase()) ? String(req.query.match).toUpperCase() : 'all';
    const base = ['w.tenant_id = ?'];
    const baseParams = [req.tenantId];
    if (sheet !== 'all') { base.push('w.sheet = ?'); baseParams.push(sheet); }
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
      base.push('(w.client_name LIKE ? OR w.phone LIKE ? OR w.course LIKE ? OR s.name LIKE ? OR s.client_code LIKE ?)');
      baseParams.push(like, like, like, like, like);
    }
    const where = [...base];
    const params = [...baseParams];
    if (match !== 'all') { where.push('w.match_status = ?'); params.push(match); }
    const from = `FROM warehouse_sheet_certificates w
      LEFT JOIN subscribers s ON s.id = w.subscriber_id AND s.tenant_id = w.tenant_id
      LEFT JOIN leads l ON l.id = w.lead_id`;

    const [[total]] = await pool.query(`SELECT COUNT(*) AS n ${from} WHERE ${where.join(' AND ')}`, params);
    const everything = req.query.all === '1';
    const limit = everything ? 5000 : PAGE_SIZE;
    const pages = Math.max(1, Math.ceil(Number(total.n) / limit));
    const page = everything ? 1 : Math.min(Math.max(1, Number.parseInt(req.query.page, 10) || 1), pages);
    const [rows] = await pool.query(
      `SELECT w.*, s.name AS client_record_name, s.client_code, s.phone AS client_phone, s.branch AS client_branch, l.name AS lead_name
         ${from} WHERE ${where.join(' AND ')}
        ORDER BY FIELD(w.sheet, 'INTERNATIONAL', 'LOCAL'), w.sheet_row LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
    // The toggle and the result chips count over the search and the sheet, not over the chosen result, so every chip says what clicking it would show.
    const [byMatch] = await pool.query(`SELECT w.match_status, COUNT(*) AS n ${from} WHERE ${base.join(' AND ')} GROUP BY w.match_status`, baseParams);
    const [bySheet] = await pool.query('SELECT sheet, COUNT(*) AS n, MAX(imported_at) AS imported_at FROM warehouse_sheet_certificates WHERE tenant_id = ? GROUP BY sheet', [req.tenantId]);

    // The candidates of an AMBIGUOUS row, named, so the desk sees who they are.
    const candidateIds = [...new Set(rows.flatMap(row => { try { return JSON.parse(row.candidate_ids || '[]'); } catch { return []; } }))];
    const candidates = new Map();
    if (candidateIds.length) {
      const [found] = await pool.query(`SELECT id, name, client_code, phone FROM subscribers WHERE tenant_id = ? AND id IN (${candidateIds.map(() => '?').join(',')})`, [req.tenantId, ...candidateIds]);
      for (const row of found) candidates.set(row.id, { id: row.id, name: row.name, clientCode: row.client_code || '', phone: row.phone || '' });
    }

    res.json({
      rows: rows.map(row => ({
        id: row.id, sheet: row.sheet, sheetRow: row.sheet_row, entryDate: row.entry_date ? String(row.entry_date instanceof Date ? row.entry_date.toISOString() : row.entry_date).slice(0, 10) : null,
        clientName: row.client_name, course: row.course || '', certificateType: row.certificate_type || '', phone: row.phone || '', address: row.address || '', notes: row.notes || '',
        match: row.match_status, matchBy: row.match_by || null,
        client: row.subscriber_id ? { id: row.subscriber_id, name: row.client_record_name || '', clientCode: row.client_code || '', phone: row.client_phone || '', branch: row.client_branch || '' } : null,
        lead: row.lead_id ? { id: row.lead_id, name: row.lead_name || '' } : null,
        candidates: (() => { try { return JSON.parse(row.candidate_ids || '[]'); } catch { return []; } })().map(id => candidates.get(id) || { id, name: '', clientCode: '', phone: '' }),
      })),
      total: Number(total.n), page, pages, pageSize: limit,
      counts: Object.fromEntries(MATCHES.map(key => [key, Number((byMatch.find(row => row.match_status === key) || {}).n || 0)])),
      sheets: Object.fromEntries(SHEETS.map(key => [key, Number((bySheet.find(row => row.sheet === key) || {}).n || 0)])),
      importedAt: bySheet.reduce((latest, row) => (!latest || (row.imported_at && row.imported_at > latest) ? row.imported_at : latest), null),
    });
  } catch (e) { logger.error('[warehouse-certificates]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = router;
