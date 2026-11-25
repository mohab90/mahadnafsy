'use strict';

// «الاشتراكات المتكررة» is in the accountant's menu (the tab opens on view_financial and so does the summary route) but the screen drew a
// «محتاجة صلاحية عرض العملاء» notice for any account without view_subscribers: it opened empty from its own menu (role sweep, 21 Nov 2026).

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the screen draws for every permission the route and the tab gate accept', () => {
  const route = read('api/routes/admin/clientFigures.js').toString();
  // 25 Nov 2026 (logic sweep): view_financial's alone — the revenue in it is the accounts', not customer service's (which holds view_subscribers).
  assert.match(route, /subscriptions-summary'[^\n]*requirePermission\('view_financial'\)/);
  assert.match(read('admin/pages/dashboard/tabPermissionMap.ts'), /subscriptions:\s*'view_financial'/);
  const screen = read('admin/pages/dashboard/tabs/SubscriptionsTab.tsx');
  assert.match(screen, /mayReadClients = access\.can\('view_subscribers'\) \|\| access\.can\('view_financial'\)/);
});
