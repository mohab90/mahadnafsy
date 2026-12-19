'use strict';
/**
 * «طلبات إضافية» beside the certificates: a carnet, a book, or an extra attestation (توثيق) a client paid for (9 Oct 2026), and since 30 Nov 2026 where each one is
 * (extra_request_tracking, migration 460) and what is left of each book at the Dokki branch (dokki_book_stock).
 *
 *   GET   /api/admin/extra-requests                      the list
 *   PATCH /api/admin/extra-requests/:id/stage            { stage, shipping?, itemLabel? }   a button
 *   GET   /api/admin/extra-requests/book-stock           each book: counted, handed over since, left
 *   PUT   /api/admin/extra-requests/book-stock/:itemId   { counted }                          «جرد الدقي»
 */
const express = require('express');
const router = express.Router();
const { pool } = require('../lib/db');
const logger = require('../lib/logger');
const { parseLimit } = require('../lib/helpers');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { checkShipping } = require('../lib/certificateShipping');
const { dateOnlyInTimeZone } = require('../lib/dates');
const { getTenantSetting } = require('../lib/tenantSettings');
const { actorName, logClientEvent } = require('../lib/clientHistory');
const { lastChanges, recordStatusChange } = require('../lib/certificateStatusChanges');

const { titleOfNote } = require('../lib/extraRequestTitle');
const desk = [requireAuth, requireAdminOrStaff, requirePermission('manage_certificates')];
const IS_EXTRA = `(p.payment_type IN ('CARNEH','BOOK') OR (p.payment_type='OTHER' AND (p.item_title LIKE '%توثيق%' OR p.note LIKE '%توثيق%')))`;
const kindOf = row => (row.payment_type === 'CARNEH' ? 'carnet' : row.payment_type === 'BOOK' ? 'book' : 'attestation');
const isDokki = row => String(row.branch || row.client_branch || '').toUpperCase() === 'DAQQI';
/** The stages one request goes through: a Dokki book is handed over at the branch and never shipped; a carnet has the press and the office, and may go to Dokki. */
function stagesOf(row) {
  const kind = kindOf(row);
  if (kind === 'carnet') return ['PRINTING', 'OFFICE', 'SHIPPED', 'AT_BRANCH', 'DELIVERED', 'RETURNED'];
  if (kind === 'book' && isDokki(row)) return ['AT_BRANCH', 'DELIVERED'];
  return ['SHIPPED', 'DELIVERED', 'RETURNED'];
}
const STAGE_AR = { PRINTING: 'في المطبعة', OFFICE: 'في الإداري', AT_BRANCH: 'في الدقي', SHIPPED: 'في الشحن', DELIVERED: 'العميل استلم', RETURNED: 'مرتجع' };
const dayOf = value => (value ? dateOnlyInTimeZone(new Date(value)) : null);
const COLUMNS = `p.id, p.subscriber_id, p.payment_type, p.amount, p.currency, p.status, p.date, p.item_title, p.note, p.payment_method, p.staff_name, p.branch,
  s.name AS subscriber_name, s.phone AS subscriber_phone, s.client_code, s.branch AS client_branch, s.personal_photo_url,
  t.stage, t.item_label, t.shipping_address, t.shipping_governorate, t.shipped_at, t.delivered_at`;
const FROM = `FROM payments p
  LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
  LEFT JOIN extra_request_tracking t ON t.tenant_id = p.tenant_id AND t.payment_id = p.id`;

router.get('/api/admin/extra-requests', requireAuth, requireAdminOrStaff, requirePermission('manage_extra_requests'), async (req, res) => {
  try {
    const limit = parseLimit(req.query.limit, 2000, 5000);
    const [rows] = await pool.query(
      `SELECT ${COLUMNS} ${FROM} WHERE p.tenant_id=? AND p.deleted_at IS NULL AND p.status IN ('paid','pending') AND ${IS_EXTRA}
        ORDER BY p.date DESC, p.created_at DESC LIMIT ?`, [req.tenantId, limit]);
    const changes = await lastChanges(pool, { tenantId: req.tenantId, kind: 'extra', ids: rows.map(row => row.id) });
    res.json(rows.map(row => ({
      id: row.id, subscriberId: row.subscriber_id, subscriberName: row.subscriber_name || '', subscriberPhone: row.subscriber_phone || '', clientCode: row.client_code || null,
      kind: kindOf(row), title: row.item_label || row.item_title || titleOfNote(row.note), amount: Number(row.amount) || 0, currency: row.currency || 'EGP', status: row.status, date: row.date,
      method: row.payment_method || null, takenBy: row.staff_name || null, branch: row.branch || row.client_branch || null, note: row.note || null,
      dokki: isDokki(row), stages: stagesOf(row).map(stage => stage.toLowerCase()),
      // A Dokki book is at the branch from the start.
      stage: row.stage ? row.stage.toLowerCase() : kindOf(row) === 'book' && isDokki(row) ? 'at_branch' : 'new',
      shippingAddress: row.shipping_address || null, governorate: row.shipping_governorate || null, shippedAt: dayOf(row.shipped_at), deliveredAt: row.delivered_at || null,
      photo: Boolean(row.personal_photo_url), lastChange: changes.get(String(row.id)) || null,
    })));
  } catch (e) { logger.error('[extra-requests]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.patch('/api/admin/extra-requests/:id/stage', requireAuth, requireAdminOrStaff, requirePermission('manage_extra_requests'), async (req, res) => {
  const stage = String(req.body?.stage || '').toUpperCase();
  const conn = await pool.getConnection();
  const refuse = async (status, error, code) => { await conn.rollback(); return res.status(status).json({ error, code }); };
  try {
    await conn.beginTransaction();
    const [[row]] = await conn.query(`SELECT ${COLUMNS} ${FROM} WHERE p.id=? AND p.tenant_id=? AND p.deleted_at IS NULL AND ${IS_EXTRA} FOR UPDATE`, [req.params.id, req.tenantId]);
    if (!row) return await refuse(404, 'الطلب مش موجود', 'NOT_FOUND');
    if (!stagesOf(row).includes(stage)) return await refuse(400, 'الحالة دي مش لنوع الطلب ده', 'STAGE_INVALID');
    if (row.status !== 'paid') return await refuse(409, `طلب «${row.subscriber_name || ''}» لسه مستني موافقة الحسابات`, 'NOT_PAID');
    // «الكارنيه لازم تكون صورة العميل لازم نتاكد انها مرفوعه»
    if (kindOf(row) === 'carnet' && !row.personal_photo_url) return await refuse(409, `العميل «${row.subscriber_name || ''}» ناقص الصورة الشخصية — ارفعها الأول علشان الكارنيه`, 'PHOTO_MISSING');
    const typed = String(req.body?.itemLabel || '').trim().slice(0, 255);
    // A book handed over from the Dokki stock is one of the books on the list, so it is taken off the right one.
    let label = row.item_label || (typed || row.item_title);
    if (typed) label = typed;
    if (kindOf(row) === 'book' && isDokki(row) && stage === 'DELIVERED') {
      const books = await booksOf(req.tenantId);
      if (!books.some(book => same(book.label, label))) return await refuse(409, 'اختار الكتاب من القايمة — علشان يتخصم من جرد الدقي', 'BOOK_REQUIRED');
    }
    let sent = null;
    if (stage === 'SHIPPED') {
      sent = checkShipping(req.body?.shipping || {}, { address: row.shipping_address, governorate: row.shipping_governorate, day: dayOf(row.shipped_at) }, dateOnlyInTimeZone());
      if (!sent.ok) return await refuse(400, sent.error, sent.code);
    }
    const by = (actorName(req) || '').slice(0, 160);
    await conn.query(
      `INSERT INTO extra_request_tracking (tenant_id, payment_id, stage, item_label, shipping_address, shipping_governorate, shipped_at, delivered_at, updated_by)
       VALUES (?,?,?,?,?,?,?,${stage === 'DELIVERED' ? 'NOW()' : 'NULL'},?)
       ON DUPLICATE KEY UPDATE stage=VALUES(stage), item_label=COALESCE(VALUES(item_label), item_label), shipping_address=COALESCE(VALUES(shipping_address), shipping_address),
         shipping_governorate=COALESCE(VALUES(shipping_governorate), shipping_governorate), shipped_at=COALESCE(VALUES(shipped_at), shipped_at),
         delivered_at=${stage === 'DELIVERED' ? 'COALESCE(delivered_at, NOW())' : 'NULL'}, updated_by=VALUES(updated_by)`,
      [req.tenantId, row.id, stage, label || null, sent?.address || null, sent?.governorate || null, sent?.sentOn || null, by]);
    await recordStatusChange(conn, { tenantId: req.tenantId, kind: 'extra', id: row.id, from: row.stage, to: stage, req });
    if (row.subscriber_id) {
      await logClientEvent(conn, { tenantId: req.tenantId, subscriberId: row.subscriber_id, action: 'extra_request', actor: by, label: `${label || 'طلب إضافي'}: ${STAGE_AR[stage]}` });
    }
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[extra-requests/stage]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

const same = (a, b) => String(a || '').trim() === String(b || '').trim();
async function booksOf(tenantId) {
  const content = await getTenantSetting('content', { tenantId, fallback: {} });
  try { return (JSON.parse(content.extra_item_pricing || '{}').books || []).map(book => ({ id: String(book.id || book.label), label: String(book.label || '').trim() })).filter(book => book.label); } catch { return []; }
}

router.get('/api/admin/extra-requests/book-stock', requireAuth, requireAdminOrStaff, requirePermission('manage_extra_requests'), async (req, res) => {
  try {
    const books = await booksOf(req.tenantId);
    const [counts] = await pool.query('SELECT * FROM dokki_book_stock WHERE tenant_id=?', [req.tenantId]);
    // Handed over since the count, at Dokki: derived, so a delivery undone gives the copy back.
    const [given] = await pool.query(
      `SELECT TRIM(COALESCE(t.item_label, p.item_title)) AS label, t.delivered_at FROM extra_request_tracking t
         JOIN payments p ON p.id=t.payment_id AND p.tenant_id=t.tenant_id AND p.deleted_at IS NULL
         LEFT JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
        WHERE t.tenant_id=? AND t.stage='DELIVERED' AND p.payment_type='BOOK' AND COALESCE(NULLIF(p.branch, ''), s.branch)='DAQQI'`, [req.tenantId]);
    res.json({ books: books.map(book => {
      const stock = counts.find(item => item.item_id === book.id);
      const out = stock ? given.filter(item => same(item.label, book.label) && new Date(item.delivered_at) > new Date(stock.counted_at)).length : 0;
      return { ...book, counted: stock ? Number(stock.counted) : null, countedAt: stock?.counted_at || null, countedBy: stock?.counted_by || null, out, left: stock ? Number(stock.counted) - out : null };
    }) });
  } catch (e) { logger.error('[extra-requests/book-stock]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.put('/api/admin/extra-requests/book-stock/:itemId', requireAuth, requireAdminOrStaff, requirePermission('manage_extra_requests'), async (req, res) => {
  try {
    const counted = Number(req.body?.counted);
    if (!Number.isInteger(counted) || counted < 0 || counted > 100000) return res.status(400).json({ error: 'اكتب العدد رقم صحيح' });
    if (!(await booksOf(req.tenantId)).some(book => book.id === req.params.itemId)) return res.status(404).json({ error: 'الكتاب مش في قايمة الأسعار — احفظ الأسعار الأول' });
    await pool.query(
      `INSERT INTO dokki_book_stock (tenant_id, item_id, counted, counted_at, counted_by) VALUES (?,?,?,NOW(),?)
       ON DUPLICATE KEY UPDATE counted=VALUES(counted), counted_at=VALUES(counted_at), counted_by=VALUES(counted_by)`,
      [req.tenantId, req.params.itemId, counted, (actorName(req) || '').slice(0, 160)]);
    res.json({ ok: true });
  } catch (e) { logger.error('[extra-requests/book-stock:put]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = router;
