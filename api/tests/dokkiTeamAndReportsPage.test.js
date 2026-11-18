'use strict';
// «فريق وتقارير الدقي / التجمع»: the addresses it asks, and the three parts drawn from a known report.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const rules = renderAdmin('admin/pages/dashboard/tabs/daqqi/team-reports/dokkiTeamRules.ts');
const kpis = renderAdmin('admin/pages/dashboard/tabs/daqqi/team-reports/DokkiKpiStrip.tsx', { automaticJsx: true });
const lateView = renderAdmin('admin/pages/dashboard/tabs/daqqi/team-reports/DokkiLateClients.tsx', { automaticJsx: true });
const rotation = renderAdmin('admin/pages/dashboard/tabs/daqqi/team-reports/DokkiRotationAndCertificates.tsx', { automaticJsx: true });
const skip = !rules && 'admin dependencies are not installed';

const report = () => ({
  from: '2026-11-01', to: '2026-11-18', expectedCollection: { amount: 20000, instalments: 8 }, actualCollection: { amount: 15000, payments: 6 },
  lateCollection: { clients: 3, amountDue: 4500, overdueInstalments: 3, overdueInstalmentsAmount: 4500 },
  rotation: { clients: 10, rotated: 4, ratePercent: 40 }, certificates: { count: 5, amount: 750 },
});
const late = () => ({ count: 2, amountDue: 3000, clients: [
  { subscriberId: 's1', name: 'منى', phone: '01011112222', roundCode: 'R-7', course: 'الإرشاد', lecturesSinceLastPayment: 3, amountDue: 1000, lastPaymentDate: null },
  { subscriberId: 's1', name: 'منى', phone: '01011112222', roundCode: 'R-9', course: 'الأسرة', lecturesSinceLastPayment: 4, amountDue: 2000, lastPaymentDate: '2026-10-01' },
] });

test('the three addresses carry the branch and the period, the branch encoded', { skip }, () => {
  const { reportUrl, lateUrl, teamUrl } = rules.module;
  assert.equal(reportUrl('DAQQI', '2026-11-01', '2026-11-18'), '/admin/dokki/reports?branch=DAQQI&period=custom&from=2026-11-01&to=2026-11-18');
  assert.equal(reportUrl('TAGAMOA city', 'a', 'b'), '/admin/dokki/reports?branch=TAGAMOA%20city&period=custom&from=a&to=b');
  assert.equal(lateUrl('DAQQI'), '/admin/dokki/late-collection?branch=DAQQI');
  assert.equal(teamUrl('daqqi', '2026-11-01', '2026-11-18'), '/admin/reports/teams/daqqi?from=2026-11-01&to=2026-11-18');
});

test('one client late in two rounds is two rows', { skip }, () => {
  const { lateKey } = rules.module;
  const [a, b] = late().clients;
  assert.notEqual(lateKey(a), lateKey(b)); assert.equal(lateKey(a), 's1:R-7');
});

test('the five figures of the period are drawn with their counts', { skip: skip || !kpis }, () => {
  const html = kpis.markup(kpis.React.createElement(kpis.module.DokkiKpiStrip, { report: report() }));
  for (const text of ['التحصيل المتوقع', 'التحصيل الفعلي', 'التحصيل المتأخر', 'معدل التدوير', 'الشهادات', 'dokki-kpis']) assert.match(html, new RegExp(text));
  assert.match(html, /8 قسط مستحق/); assert.match(html, /6 دفعة/); assert.match(html, /3 عميل/); assert.match(html, /40%/); assert.match(html, /5 شهادة/); assert.match(html, /مش داخلة في التحصيل/);
});

test('the late table lists a row per client and round, says when nobody is late, and shows the count while loading', { skip: skip || !lateView }, () => {
  const draw = props => lateView.markup(lateView.React.createElement(lateView.module.DokkiLateClients, { late: late(), loading: false, onOpenClient() {}, ...props }));
  const html = draw({});
  assert.match(html, /العملاء المتأخرين \(2\)/); assert.match(html, /R-7/); assert.match(html, /R-9/); assert.equal((html.match(/منى/g) || []).length, 2);
  assert.match(html, /01011112222/); assert.match(html, /dokki-late/);
  assert.match(draw({ late: { count: 0, amountDue: 0, clients: [] } }), /مفيش متأخرين دلوقتي/);
  assert.match(draw({ late: null, loading: true }), /العملاء المتأخرين \(…\)/);
});

test('the rotation and certificates cards show the rate, the counts and the value of the certificates', { skip: skip || !rotation }, () => {
  const html = rotation.markup(rotation.React.createElement(rotation.module.DokkiRotationAndCertificates, { report: report(), onOpenCertificates() {} }));
  assert.match(html, /التدوير/); assert.match(html, /40%/); assert.match(html, /عملاء حجزوا في الفترة/); assert.match(html, /منهم دوّروا/);
  assert.match(html, /شهادات اتباعت/); assert.match(html, /750/); assert.match(html, /شهادات المعهد للدق/);
});
