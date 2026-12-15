'use strict';

const express = require('express');
const router = express.Router();

const logger = require('../lib/logger').child({ module: 'promo-codes-route' });
const { parsePromoInput } = require('../lib/promoCodeInput');
const { pool } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { toNumbers } = require('../lib/mappers');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { publicLimiter } = require('../middleware/rateLimits');
const { scalarFields } = require('../lib/inputFields');
const { findPromoRow, codeDiscount } = require('../lib/effectivePrice');

function routeError(res, error, message = 'promo codes route failed') {
  logger.error(message, error);
  return res.status(500).json({ error: 'Internal server error' });
}

// Every code is one tenant's (HIGH-09; migration 255): each query names it.
router.post('/api/promo/validate', publicLimiter, scalarFields('code', 'amount', 'currency'), async (req, res) => {
  const { code, amount } = req.body || {};
  if (!code) return res.status(400).json({ error: 'الكود مطلوب' });
  try {
    // Usable by the same rule checkout applies it with (lib/effectivePrice.js),
    // and the discount is checkout's own figure: a percentage was rounded here
    // one way and at checkout another, and a fixed amount larger than the order
    // was promised here and refused there (QA 34).
    const promo = await findPromoRow(pool, { tenantId: req.tenantId, code });
    if (!promo) return res.status(404).json({ error: 'الكود غير صالح أو منتهي الصلاحية' });
    const orderAmount = Number(amount);
    if (!Number.isFinite(orderAmount) || orderAmount <= 0) return res.status(400).json({ error: 'المبلغ مطلوب' });
    const currency = ['EGP', 'SAR', 'USD'].includes(String(req.body?.currency || 'EGP').toUpperCase()) ? String(req.body?.currency || 'EGP').toUpperCase() : 'EGP';
    const { discount, error } = codeDiscount(code, { type: 'course', itemId: null, currency, base: orderAmount, promoRow: promo });
    if (error) return res.status(400).json({ error: error.message, code: error.code });
    res.json({ ok: true, discount: Math.round((orderAmount - discount.price) * 100) / 100, priceAfter: discount.price, discountType: promo.discount_type, discountValue: Number(promo.discount_value), description: promo.description || '' });
  } catch (e) { routeError(res, e); }
});

router.get('/api/admin/promo-codes', requireAuth, requireAdminOrStaff, requirePermission('manage_discounts'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      // A use is a paid order carrying the code; nothing incremented used_count, so it read 0 forever.
      `SELECT pc.id, pc.code, pc.description, pc.discount_type, pc.discount_value, pc.min_order_amount, pc.max_uses,
       GREATEST(pc.used_count, (SELECT COUNT(*) FROM orders o WHERE o.tenant_id=pc.tenant_id AND o.coupon_code=pc.code
                                  AND o.status='paid' AND o.deleted_at IS NULL)) AS used_count,
       pc.expires_at, pc.active, pc.created_by, pc.created_at
       FROM promo_codes pc WHERE pc.tenant_id=? ORDER BY pc.created_at DESC`, [req.tenantId]);
    res.json(rows.map(row => toNumbers(row, ["discount_value","min_order_amount"])));
  } catch (e) { routeError(res, e); }
});

router.post('/api/admin/promo-codes', requireAuth, requireAdminOrStaff, requirePermission('manage_discounts'), async (req, res) => {
  const { description } = req.body || {};
  const parsed = parsePromoInput(req.body);
  if (parsed.error) return res.status(parsed.error.status).json({ error: parsed.error.message, field: parsed.error.field });
  const { code, type, discountValue, min, maxUses, expiresAt } = parsed.value;
  const id = uuidv4();
  try {
    await pool.query(
      `INSERT INTO promo_codes (id, tenant_id, code, description, discount_type, discount_value, min_order_amount, max_uses, expires_at, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id, req.tenantId, code, String(description || '').slice(0, 255) || null, type, discountValue, min, maxUses, expiresAt, req.user.email]
    );
    res.json({ ok: true, id });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'الكود مستخدم بالفعل' });
    routeError(res, e);
  }
});

router.patch('/api/admin/promo-codes/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_discounts'), async (req, res) => {
  const { active, description, max_uses, expires_at } = req.body || {};
  try {
    const updates = []; const vals = [];
    if (active !== undefined) { updates.push('active=?'); vals.push(active ? 1 : 0); }
    if (description !== undefined) { updates.push('description=?'); vals.push(String(description ?? '').slice(0, 255) || null); }
    // The same checks as a new code (lib/promoCodeInput.js): an edit took any
    // number, a negative or a fraction included, and any text as a date (QA 34).
    if (max_uses !== undefined) {
      let maxUses = null;
      if (max_uses != null && max_uses !== '' && Number(max_uses) !== 0) {
        maxUses = Number(max_uses);
        if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000000) return res.status(400).json({ error: 'عدد مرات الاستخدام لازم يكون رقم صحيح موجب', field: 'max_uses' });
      }
      updates.push('max_uses=?'); vals.push(maxUses);
    }
    if (expires_at !== undefined) {
      if (expires_at && Number.isNaN(new Date(expires_at).getTime())) return res.status(400).json({ error: 'تاريخ الانتهاء مش صحيح', field: 'expires_at' });
      updates.push('expires_at=?'); vals.push(expires_at || null);
    }
    if (!updates.length) return res.json({ ok: true });
    vals.push(req.params.id, req.tenantId);
    await pool.query(`UPDATE promo_codes SET ${updates.join(',')} WHERE id=? AND tenant_id=?`, vals);
    res.json({ ok: true });
  } catch (e) { routeError(res, e); }
});

router.delete('/api/admin/promo-codes/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_discounts'), async (req, res) => {
  try {
    await pool.query('DELETE FROM promo_codes WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { routeError(res, e); }
});

module.exports = router;
