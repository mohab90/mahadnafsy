'use strict';
// 23 Nov 2026, the owner: a round's «الشهادات» section lists every client with the state of his certificate, «عرض» and «طباعة» for an issued one, a print of the whole round, and the
// request for those who may ask; and the tab «من غير سداد» is gone from the certificates screen. The view is drawn for real (esbuild + react-dom/server, see _renderAdmin.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderAdmin } = require('./_renderAdmin');

const ROOT = path.join(__dirname, '..', '..');
const skip = renderAdmin('admin/pages/dashboard/tabs/daqqi/roundCertificatesModel.ts') ? false : 'admin dependencies are not installed';
const client = (id, name, state, extra = {}) => ({
  subscriberId: id, name, phone: '01000000000', clientCode: `CLT-${id}`, attendedLectures: 3, paid: 900, price: 1000, left: 100, share: 0.9, currency: 'EGP',
  state, reason: '', requestStatus: null, requestStatusAr: null, certificate: null, ...extra,
});
const DATA = {
  round: { id: 'r-1', code: '3001', courseId: 'c-1', courseTitle: 'دبلومة' },
  summary: { total: 5, issued: 2, ready: 1, requested: 1, eligible: 1, notEligible: 1 },
  canRequest: true,
  clients: [
    client('1', 'منى', 'ISSUED', { certificate: { code: 'CERT-OK-1', issuedAt: '2026-11-01', ready: true, missing: [] } }),
    client('2', 'هدى', 'ISSUED', { reason: 'ناقص في بيانات الشهادة: الاسم بالإنجليزي للعميل', certificate: { code: 'CERT-NO-2', issuedAt: '2026-11-01', ready: false, missing: ['الاسم بالإنجليزي للعميل'] } }),
    client('3', 'سلمى', 'REQUESTED', { requestStatus: 'RECEIVED', requestStatusAr: 'اتستلمت', reason: 'اتطلبت وخدمة العملاء بتجهزها' }),
    client('4', 'ليلى', 'ELIGIBLE', { reason: 'دفع 90% من 1,000 ج.م — يقدر يطلب الشهادة' }),
    client('5', 'نهى', 'NOT_ELIGIBLE', { reason: 'لسه عليه 500 ج.م — لازم يدفع 80% (1,000 ج.م) على الأقل' }),
  ],
};

test('every client of the round is drawn with his state and reason; an issued one has «عرض» and «طباعة» to its own page', { skip }, () => {
  const view = renderAdmin('admin/pages/dashboard/tabs/daqqi/DokkiRoundCertificates.tsx');
  const model = renderAdmin('admin/pages/dashboard/tabs/daqqi/roundCertificatesModel.ts');
  const draw = (data = DATA, props = {}) => view.markup(view.React.createElement(view.module.DokkiRoundCertificatesView, {
    data, filter: 'all', onFilter() {}, query: '', onQuery() {}, picked: new Set(), onToggle() {}, onTogglePage() {}, onRequest() {}, busy: false, onOpenClient() {}, ...props,
  }));
  const html = draw();
  for (const name of ['منى', 'هدى', 'سلمى', 'ليلى', 'نهى']) assert.ok(html.includes(name), name);
  for (const label of ['اتصدرت', 'اتطلبت', 'يقدر يطلبها', 'لسه مش مستحق']) assert.ok(html.includes(label), label);
  assert.ok(html.includes('لسه عليه 500 ج.م'), 'the reason is on the row');
  assert.ok(html.includes(model.module.certificatePageUrl('CERT-OK-1')) && html.includes(model.module.certificatePageUrl('CERT-OK-1', true).replace(/&/g, '&amp;')));
  assert.ok(!html.includes('CERT-NO-2'), 'a certificate with missing data has no open or print link');
  assert.match(html, /طباعة شهادات الروند \(1\)/);
  assert.ok(html.includes(model.module.roundPrintUrl('r-1')), 'the print of the whole round');
  assert.match(html, /1 شهادة بياناتها ناقصة/);
  assert.match(html, /طلب الشهادات لخدمة العملاء \(0\)/, 'the branch can ask');
  assert.equal((html.match(/type="checkbox"/g) || []).length, 6, 'a box per client plus «all»');
  assert.equal((html.match(/<input[^>]*type="checkbox"[^>]*disabled=""/g) || []).length, 4, 'only the eligible client can be ticked');
  assert.ok(!draw({ ...DATA, canRequest: false }).includes('طلب الشهادات لخدمة العملاء'), 'customer service reads and prints; it does not ask');
  assert.ok(!draw({ ...DATA, summary: { ...DATA.summary, issued: 0, ready: 0 } }).includes(`href="${model.module.roundPrintUrl('r-1')}"`), 'nothing to print: the button has no link');
});

test('the filters and the search leave the right clients; no English text on the screen', { skip }, () => {
  const model = renderAdmin('admin/pages/dashboard/tabs/daqqi/roundCertificatesModel.ts').module;
  assert.deepEqual(model.visibleClients(DATA.clients, 'ISSUED', '').map(c => c.name), ['منى', 'هدى']);
  assert.deepEqual(model.visibleClients(DATA.clients, 'all', 'CLT-4').map(c => c.name), ['ليلى']);
  assert.deepEqual(model.visibleClients(DATA.clients, 'ELIGIBLE', 'منى'), []);
  assert.deepEqual(model.requestable(DATA.clients).map(c => c.name), ['ليلى']);
  for (const label of Object.values(model.STATE_LABEL)) assert.doesNotMatch(label, /[A-Za-z]/);
});

test('the tab «من غير سداد» is gone: not in the tabs, not in the screen, not in the API; an old link opens the first tab', { skip }, () => {
  const screen = fs.readFileSync(path.join(ROOT, 'admin/pages/dashboard/tabs/CertRequestsTab.tsx'), 'utf8');
  assert.ok(!screen.includes('من غير سداد') && !screen.includes('UnpaidCertificatesPanel'));
  assert.ok(!fs.existsSync(path.join(ROOT, 'admin/pages/dashboard/tabs/UnpaidCertificatesPanel.tsx')));
  assert.ok(!fs.readFileSync(path.join(ROOT, 'api/routes/instituteCertificates.js'), 'utf8').includes('certificates/unpaid'), 'nothing else used its route');
  const desk = renderAdmin('admin/pages/dashboard/tabs/CertRequestsTab.tsx').module;
  // 29 Nov 2026: the tabs are «الشهادات الخارجية», «شهادات المعهد», «طلبات إضافية», «الأسعار»; an old key opens the tab that holds it now.
  assert.equal(desk.startingTab('unpaid', true), 'external');
  assert.equal(desk.startingTab(undefined, false), 'external');
  assert.equal(desk.startingTab('requests', false), 'external');
  assert.equal(desk.startingTab('pricing', false), 'external');
  assert.equal(desk.startingTab('pricing', true), 'pricing');
  assert.equal(desk.startingTab('dokki', false), 'institute');
  assert.equal(desk.startingTab('shipping', false), 'shipping', '3 Dec 2026: «الشحن» is a tab of its own beside the prices');
});
