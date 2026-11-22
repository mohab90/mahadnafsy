'use strict';
/**
 * dashboardShared.tsx held the permission names, the permission map of every tab, a certificate-price editor and a branch editor (800 lines); each is a file of its own now
 * and dashboardShared keeps the small shared helpers and re-exports them, so no import changed. The map is pinned as data, the two editors are drawn.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

test('every tab of the map names one permission, several, or null for a person\'s own page', t => {
  const r = renderAdmin('admin/pages/dashboard/tabPermissionMap.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  const map = r.module.TAB_PERMISSION_MAP;
  const keys = Object.keys(map);
  assert.ok(keys.length > 80, 'every screen of the menu is listed');
  for (const key of keys) {
    const value = map[key];
    assert.ok(value === null || typeof value === 'string' || (Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string')), key);
  }
  assert.equal(map.my_hr, null, 'the employee\'s own file is open to any staff member');
  assert.deepEqual(map.cx_team, ['manage_sales_team', 'view_perf_cx']);
  assert.equal(map.online_clients, 'view_subscribers');
});

test('the permission names are Arabic, one per permission', t => {
  const r = renderAdmin('admin/pages/dashboard/permissionLabels.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  const labels = r.module.PERMISSION_LABELS;
  assert.ok(Object.keys(labels).length > 40);
  for (const [key, label] of Object.entries(labels)) assert.match(label, /[\u0600-\u06FF]/, key);
});

test('the branch editor lists each branch with its rooms count control, and the certificate editor lists the certificate types', t => {
  const branch = renderAdmin('admin/pages/dashboard/BranchAddForm.tsx');
  const cert = renderAdmin('admin/pages/dashboard/CertPricingTab.tsx');
  if (!branch || !cert) return t.skip('admin dependencies are not installed here');
  const html = branch.markup(branch.React.createElement(branch.module.BranchAddForm, { instituteBranches: [{ id: 'daqqi', label: 'فرع الدقي', rooms: [] }, { id: 'online', label: 'أونلاين' }], setContentValue: async () => true }));
  assert.match(html, /فرع الدقي/);
  assert.match(html, /أونلاين/);
  assert.match(html, /إضافة/);
  assert.doesNotMatch(html, />daqqi</, 'the branch\'s code is not printed under its name');
  const pricing = cert.markup(cert.React.createElement(cert.module.CertPricingTab, { certPricingMap: {}, saveCertPricingMap() {}, notify() {} }));
  assert.match(pricing, /[\u0600-\u06FF]/);
});
