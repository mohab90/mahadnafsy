'use strict';
/**
 * 6 Dec 2026 review (L14): the bell said 196 unread and «إدارة صندوق الإشعارات» 54 — the page counted the unread among the hundred it loads, the bell the server's count
 * of all of them. Drawn in the screen driver: the page shows the server's unread, each kind's unread from the server, and says the list is the latest it loaded.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mountScreen, makeBrowser } = require('./support/screenDriver');

const STUBS = { 'context/SiteDataContext': 'stubs/siteDataContext.js', 'context/siteDataSlices': 'stubs/siteDataSlices.js', 'shared/ui/confirmDialog': 'stubs/confirmDialog.js' };
const ROWS = [
  { id: 'n1', type: 'payment', title: 'دفعة', message: 'دفعة جديدة', created_at: '2026-12-06T09:00:00.000Z', read_at: null },
  { id: 'n2', type: 'followup', title: 'متابعة', message: 'متابعة', created_at: '2026-12-06T08:00:00.000Z', read_at: '2026-12-06T08:30:00.000Z' },
];

test('the unread are the server\'s count, as on the bell, and each kind says its own unread', async t => {
  const browser = makeBrowser({ answer: request => (request.path === '/admin/notifications' ? { rows: ROWS, unread: 196, digest: [{ type: 'payment', unread: 150 }, { type: 'followup', unread: 46 }] } : {}) });
  globalThis.__SITE_DATA__ = { isAdmin: true, authUser: { permissions: '*' }, currentStaff: { id: 'st-1', role: 'admin' } };
  const screen = await mountScreen({ file: 'admin/pages/dashboard/tabs/NotifInboxMgmtTab.tsx', stubs: STUBS, browser, props: { notify: () => {} } });
  if (!screen) return t.skip('admin dependencies are not installed here');
  try {
    await screen.settle();
    const text = screen.text();
    assert.match(text, /196غير مقروء \(كلهم\)/);
    assert.match(text, /آخر 2 إشعار متحمّلين هنا/);
    assert.match(text, /\(150 غير مقروء\)/);
    assert.doesNotMatch(text, /كل الأنواع \(\d+\)/, 'no count that is only the list\'s length');
  } finally { await screen.unmount(); }
});
