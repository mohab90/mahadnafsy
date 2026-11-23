'use strict';

// «صفحة الإدارة» (lib/managementHub.js): the owner's one page, answered a section at a time under the same filters
// (range, from, to, branch, department). The owner and the admin role, and whoever was given «لوحة الإدارة» (view_management) or the settings.

const express = require('express');
const logger = require('../lib/logger').child({ module: 'management-hub-route' });
const { requireAuth, requireAdminOrStaff, requireAnyPermission } = require('../middleware/auth');
const { buildSection, warm, BRANCHES, DEPARTMENTS, RANGES } = require('../lib/managementHub');

const router = express.Router();

router.get('/api/admin/management/hub/options', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_settings', 'view_management'), (req, res) => {
  warm(req.tenantId);
  res.json({ ranges: RANGES, branches: BRANCHES, departments: Object.keys(DEPARTMENTS) });
});

router.get('/api/admin/management/hub/:section', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_settings', 'view_management'), async (req, res) => {
  try {
    const answer = await buildSection(req.params.section, { tenantId: req.tenantId, query: req.query });
    if (!answer) return res.status(404).json({ error: 'Unknown section' });
    res.json(answer);
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ error: error.message });
    logger.error(`[management-hub ${req.params.section}]`, error.message);
    res.status(500).json({ error: 'تعذر تجهيز الصفحة' });
  }
});

module.exports = router;
