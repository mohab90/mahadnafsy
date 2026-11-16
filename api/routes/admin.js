'use strict';
// Admin module — decomposed into domain sub-routers (weakness #7/#14).
// Each route declares its own absolute /api path, so sub-routers mount at root.
const { Router } = require('express');
const router = Router();
router.use(require('./admin/catalog'));
router.use(require('./admin/stafflists'));
router.use(require('./admin/dokkiclients'));
router.use(require('./admin/clientFigures'));
router.use(require('./admin/analyticssummary'));
router.use(require('./admin/analyticsscreens'));
router.use(require('./admin/subscribers'));
router.use(require('./admin/leads'));
router.use(require('./admin/offers'));
router.use(require('./admin/presence'));
module.exports = router;
