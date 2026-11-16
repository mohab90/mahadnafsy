'use strict';
// حسابي › الرئيسية (client/components/student-dashboard/StudentOverviewTab.tsx, split out of UserDashboard): drawn for real with a client who has a collected, a refunded and a pending
// payment — the «إجمالي ما دفعته» card shows the collected one only.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'client', 'node_modules');
let esbuild; let React; let server;
try {
  esbuild = require(path.join(nm, 'esbuild'));
  React = require(path.join(nm, 'react'));
  server = require(path.join(nm, 'react-dom', 'server'));
} catch { /* dependencies not installed */ }

test('the overview adds up collected money only and says so on the card', { skip: !server && 'client dependencies not installed' }, () => {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'client', 'components', 'student-dashboard', 'StudentOverviewTab.tsx')], bundle: true, write: false, format: 'cjs', platform: 'node',
    jsx: 'automatic', logLevel: 'silent', nodePaths: [nm], define: { 'import.meta.env': '{}' }, external: ['react', 'react-dom', 'react/jsx-runtime'],
    loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, id => (id === 'react/jsx-runtime' ? require(path.join(nm, 'react', 'jsx-runtime')) : id === 'react' ? React : require(path.join(nm, id))));
  const { StudentOverviewTab } = module.exports;
  const noop = () => {};
  const html = server.renderToStaticMarkup(React.createElement(require(path.join(nm, 'react-router-dom')).MemoryRouter, null, React.createElement(StudentOverviewTab, {
    subscriber: { id: 's1', name: 'عميل', paymentHistory: [
      { id: 'a', amount: 1000, currency: 'EGP', status: 'paid', at: '2026-11-01' },
      { id: 'b', amount: 700, currency: 'EGP', status: 'refunded', at: '2026-11-02' },
      { id: 'c', amount: 200, currency: 'EGP', status: 'pending', at: '2026-11-03' },
    ], extraCertificateRequests: [], lectureProgress: {} },
    displayName: 'عميل', enrolledCourses: [], consultationsCount: 0, completionsCount: 0, balances: [], getCourseLectures: () => [],
    onPay: noop, onResume: noop, onPlay: noop, onBrowse: noop, onOpenCourses: noop, onOpenConsultations: noop, onOpenCertificates: noop, onOpenPayments: noop, onOpenReferral: noop,
  })));
  const card = html.slice(html.indexOf('إجمالي ما دفعته'));
  assert.match(card, /1,000|١٬٠٠٠|1٬000|1000/, 'the collected 1,000 is the total');
  assert.doesNotMatch(card.slice(0, 400), /1,700|1٬700|١٬٧٠٠|1,900|1٬900|1700|1900/, 'neither the refunded nor the pending payment is in it');
});
