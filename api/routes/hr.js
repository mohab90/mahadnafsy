'use strict';
// HR module — decomposed into domain sub-routers (weakness #7/#14).
// Every route declares its own absolute /api path, so each sub-router is mounted
// at the router root; shared deps + _resolveStaffByUser live in ./hr/_shared.js.
const { Router } = require('express');
const router = Router();
router.use(require('./hr/employees'));
router.use(require('./hr/attendance'));
router.use(require('./hr/payroll'));
router.use(require('./hr/recruiting'));
router.use(require('./hr/reports'));
router.use(require('./hr/records'));
router.use(require('./hr/compensation'));
router.use(require('./hr/offboarding'));
router.use(require('./hr/staffprofile'));
router.use(require('./hr/talent').router); // website join-us → recruiting bridge
router.use(require('./hr/recruitment-workflow')); // contact -> evaluate -> grade, and HR notes
router.use(require('./hr/staff-file')); // document checklist + pay basis
router.use(require('./hr/bonuses')); // «نظام المكافآت»: the plan and a month's bonuses
router.use(require('./hr/payouts')); // «صرف»: a salary or lecturer fees paid out of a cash box
router.use(require('./hr/leave-encashment')); // «بدل رصيد الإجازات»: the year's unused leave days paid at the salary
module.exports = router;
