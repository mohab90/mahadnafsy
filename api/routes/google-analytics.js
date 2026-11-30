'use strict';
// «جوجل أناليتكس» in the marketing hub (30 Nov 2026): lib/googleAnalytics.js reads it.
const express = require('express');
const router = express.Router();
const logger = require('../lib/logger').child({ module: 'google-analytics' });
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { cairoToday, addDaysToDateOnly } = require('../lib/dates');
const { isConfigured, readReport } = require('../lib/googleAnalytics');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
router.get('/api/admin/google-analytics', requireAuth, requireAdminOrStaff, requirePermission('manage_channel_settings'), async (req, res) => {
  if (!isConfigured()) return res.json({ configured: false });
  const to = DAY.test(String(req.query.to || '')) ? String(req.query.to) : cairoToday();
  const from = DAY.test(String(req.query.from || '')) ? String(req.query.from) : addDaysToDateOnly(to, -6);
  if (from > to) return res.status(400).json({ error: 'تاريخ البداية بعد النهاية' });
  try { return res.json({ configured: true, from, to, ...await readReport({ from, to }) }); }
  catch (error) {
    logger.warn('[google-analytics]', error.message);
    return res.status(502).json({ error: error.code === 'GA_AUTH' ? 'جوجل رفض الربط — محتاج يتجدد' : 'تعذر قراءة أرقام جوجل أناليتكس', code: error.code || 'GA_FAILED' });
  }
});

module.exports = router;
