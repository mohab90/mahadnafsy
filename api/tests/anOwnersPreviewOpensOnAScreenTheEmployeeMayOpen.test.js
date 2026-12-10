'use strict';
/**
 * 10 Dec 2026, the owner: «اول ما بفتح حساب موظف معاينه بيظهر الرساله دي في الاول غير مصرح بالوصول — ليس لديك صلاحية الوصول لهذا القسم».
 * The preview link was the owner's own address plus «#/dashboard». The admin runs on BrowserRouter, which never reads the hash: opened from «الموارد البشرية»
 * (/dashboard/hr) the preview opened /dashboard/hr as the employee, a screen they may not open. The link now opens /dashboard, where the employee's landing
 * screen opens, and a landing screen the employee's grid does not grant falls back to their own page.
 * Run on the compiled modules (admin/lib/previewMode.ts, admin/pages/dashboard/shell/landingTab.ts, admin/lib/access.ts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const preview = bundle('admin/lib/previewMode.ts');
const landing = bundle('admin/pages/dashboard/shell/landingTab.ts');
const access = bundle('admin/lib/access.ts');
const skip = (!preview || !landing || !access) && 'esbuild is not installed';

test('the preview link opens /dashboard itself, whatever screen the owner opened it from', { skip }, () => {
  global.window = { location: { origin: 'https://admin.example.test', pathname: '/dashboard/hr', search: '' } };
  try {
    const url = new URL(preview.previewUrl({ id: 'st-9', name: 'منى' }));
    assert.equal(url.pathname, '/dashboard', 'not the HR screen the button was on');
    assert.equal(url.hash, '', 'no hash route: the router reads the path');
    assert.equal(url.searchParams.get('preview'), 'st-9');
    assert.equal(url.searchParams.get('pname'), 'منى');
  } finally { delete global.window; }
});

test('a sales employee previewed lands on a screen they may open, never on the denied page', { skip }, () => {
  const viewer = access.viewerOf({ isAdmin: false, role: 'sales', serverPermissions: ['view_leads', 'view_subscribers'] });
  const canOpen = tab => access.canOpenTab(viewer, tab);
  assert.equal(canOpen('hr'), false, 'the screen the old link opened is denied to them');
  const tab = landing.landingTabFor('sales', canOpen);
  assert.equal(tab, 'staff_home');
  assert.equal(canOpen(tab), true);
});

test('a job whose landing screen its grid does not grant opens on the employee\'s own page', { skip }, () => {
  const withoutDokki = access.viewerOf({ isAdmin: false, role: 'reception_daqqi', serverPermissions: ['view_leads'] });
  assert.equal(landing.landingTabFor('reception_daqqi', tab => access.canOpenTab(withoutDokki, tab)), 'staff_home');
  const withDokki = access.viewerOf({ isAdmin: false, role: 'reception_daqqi', serverPermissions: ['manage_daqqi'] });
  assert.equal(landing.landingTabFor('reception_daqqi', tab => access.canOpenTab(withDokki, tab)), 'daqqi_schedule', 'a granted landing screen is kept');
  for (const role of ['sales', 'collection', 'accountant', 'hr', 'online_manager', 'sales_collection_manager', 'daqqi_manager', 'support']) {
    const viewer = access.viewerOf({ isAdmin: false, role, serverPermissions: [] });
    const tab = landing.landingTabFor(role, t => access.canOpenTab(viewer, t));
    assert.equal(access.canOpenTab(viewer, tab), true, `${role} with no permission at all still lands on a screen it may open (${tab})`);
  }
});
