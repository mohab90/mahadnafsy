'use strict';

// Live test, 17 Dec 2026: the leads page header read «… ليد» for good. Its total is the leads' counts (GET /api/admin/leads/stats, leadStats),
// and nothing ever asked for them: refreshLeadStats was defined and never called. The counts now come with the leads list, and with every whole
// reload of it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the leads counts are asked with the leads list and with every whole reload', () => {
  const runtime = read('admin/context/site-data-hooks/useAdminDataRuntime.ts');
  const leadsCase = runtime.slice(runtime.indexOf("case 'leads': {"), runtime.indexOf("case 'consultations':"));
  assert.match(leadsCase, /refreshLeadStats\?\.\(\)/);
  assert.match(read('admin/context/SiteDataContext.tsx'), /reloadOrders, reloadJoinUsApplications, refreshLeadStats,\n  \}\);/);
  assert.match(read('admin/context/site-data-hooks/useCrmCoreState.ts'), /if \(!only\) \{ void refreshLeadStats\(\); return reloadAllLeads\(\); \}/);
  assert.match(read('admin/pages/dashboard/tabs/leads/LeadsTabHeader.tsx'), /totalLeads == null \? '…'/);
});
