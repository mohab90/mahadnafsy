'use strict';
/**
 * Column widths of the staff panel's tables, fixed by the management for everybody.
 *
 * Reading is open to any signed-in staff, because every screen draws its tables with these widths. Saving and
 * resetting are the management's (the owner, and the admin and manager roles — requireSuperAdmin, the same people
 * the panel calls isAdmin): a width that changes under a colleague's hands is a decision, not a preference.
 * The rules for what may be stored are in lib/tableLayouts.js. The audit row is written by the admin middleware
 * (lib/activityDescribe.js names it).
 */
const express = require('express');
const router = express.Router();

const { requireAuth, requireSuperAdmin, requireAdminOrStaff } = require('../middleware/auth');
const { getTenantSetting, setTenantSetting } = require('../lib/tenantSettings');
const { cached, cacheInvalidate } = require('../lib/db');
const { sendRouteError } = require('../lib/helpers');
const { SECTION, MAX_TABLES, validKey, parseColumns, sanitizeLayouts } = require('../lib/tableLayouts');

const cacheKey = tenantId => `table-layouts:${tenantId}`;
const readStored = tenantId => getTenantSetting(SECTION, { tenantId, fallback: {} }).then(sanitizeLayouts);
async function write(req, layouts) {
  await setTenantSetting(SECTION, layouts, { tenantId: req.tenantId, actorId: req.user?.uid });
  cacheInvalidate(cacheKey(req.tenantId));
}

router.get('/api/admin/table-layouts', requireAuth, requireAdminOrStaff, async (req, res) => {
  try {
    res.json(await cached(cacheKey(req.tenantId), 60 * 1000, () => readStored(req.tenantId)));
  } catch (error) { sendRouteError(res, error); }
});

router.put('/api/admin/table-layouts/:tableId', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { tableId } = req.params;
    const columns = parseColumns(req.body?.columns);
    if (!validKey(tableId) || !columns) {
      return res.status(400).json({ error: 'مقاسات غير صالحة: اسم الجدول أو الأعمدة أو العرض (من 40 إلى 800)' });
    }
    // Read past the cache: two saves a second apart must both be in the map.
    const layouts = await readStored(req.tenantId);
    if (!layouts[tableId] && Object.keys(layouts).length >= MAX_TABLES) {
      return res.status(400).json({ error: 'عدد الجداول المعتمدة وصل الحد الأقصى' });
    }
    layouts[tableId] = columns;
    await write(req, layouts);
    res.json({ [tableId]: columns });
  } catch (error) { sendRouteError(res, error); }
});

router.delete('/api/admin/table-layouts/:tableId', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { tableId } = req.params;
    if (!validKey(tableId)) return res.status(400).json({ error: 'اسم جدول غير صالح' });
    const layouts = await readStored(req.tenantId);
    delete layouts[tableId];
    await write(req, layouts);
    res.json({ ok: true });
  } catch (error) { sendRouteError(res, error); }
});

module.exports = router;
