'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// «المنفذ» on the orders screen (18 Nov 2026): the link, the hover card and the message are for the administration, the accountants and customer service — and the server says so.
test('the executor card and the order message are refused to anyone outside the administration, accountants and customer service', () => {
  const routes = read('api/routes/hr/staffprofile.js');
  assert.match(routes, /EXECUTOR_VIEWER_ROLES = \['admin', 'manager', 'accountant', 'support'\]/);
  for (const route of ['/api/admin/staff/:id/executor-card', '/api/admin/staff/:id/order-message']) {
    const line = routes.split('\n').find(l => l.startsWith('router.') && l.includes(route));
    assert.ok(line, `${route} exists`);
    assert.match(line, /requireExecutorViewer/, `${route} is gated`);
  }
  const link = read('admin/pages/dashboard/tabs/orders/ExecutorLink.tsx');
  assert.match(link, /VIEWER_ROLES = \['admin', 'manager', 'accountant', 'support'\]/);
  assert.match(link, /if \(!allowed \|\| !staffId\) return <>\{name\}<\/>/, 'others see plain text');
  assert.match(read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx'), /<ExecutorLink staffId=\{row\.staffId\}/);
});
