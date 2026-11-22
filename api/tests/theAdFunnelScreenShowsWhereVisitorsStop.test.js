'use strict';
// «مسار زوار الإعلانات» (22 Nov 2026): the admin screen draws the server's counts per step with what was lost between steps, per campaign, per day and per browser,
// all in Arabic; it is a section of التكاملات that only the admin sees; and the settings hub points to it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT, read } = require('./support/repo');

const ADMIN_MODULES = path.join(ROOT, 'admin', 'node_modules');

function render() {
  let esbuild;
  try { esbuild = require(path.join(ADMIN_MODULES, 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    stdin: {
      contents: `
        import { createElement } from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { AdFunnelView } from './pages/dashboard/tabs/AdFunnelTab';
        export const view = props => renderToStaticMarkup(createElement(AdFunnelView, { days: 14, loading: false, error: '', onDays() {}, onCampaign() {}, onReload() {}, ...props }));`,
      resolveDir: path.join(ROOT, 'admin'), loader: 'tsx',
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', jsx: 'automatic',
    nodePaths: [ADMIN_MODULES], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports.view;
}
const view = render();
const skip = !view && 'admin dependencies not installed';

const KEYS = ['landed', 'buy_click', 'login_wall', 'signup_start', 'signup_done', 'checkout', 'method', 'pay_start', 'paid', 'lead'];
const LABELS = ['دخل الصفحة', 'ضغط اشتري', 'شاف طلب تسجيل الدخول', 'بدأ إنشاء حساب', 'أنهى إنشاء الحساب', 'وصل صفحة الدفع بالمنتج', 'اختار طريقة الدفع', 'رفع الإيصال أو بدأ الدفع بالكارت', 'دفع بالكارت', 'سجّل بياناته في النموذج'];
const steps = KEYS.map((key, i) => ({ key, label: LABELS[i] }));
const counts = values => Object.fromEntries(KEYS.map((key, i) => [key, values[i] || 0]));
const report = {
  steps,
  total: counts([1000, 400, 380, 20, 2, 3, 1, 1, 0, 15]),
  byCampaign: [{ campaign: 'integrated-track', counts: counts([900, 380, 370, 15, 1, 2]) }, { campaign: '', counts: counts([100, 20, 10, 5, 1, 1]) }],
  byDay: [{ day: '2026-11-21', counts: counts([600, 250]) }, { day: '2026-11-22', counts: counts([400, 150]) }],
  byApp: [{ inApp: 'fb', counts: counts([700, 300, 0, 0, 0]) }, { inApp: 'none', counts: counts([300, 100, 0, 0, 2]) }],
  campaign: null,
};

test('the screen shows each step with its count, its share of the visitors and where they stopped', { skip }, () => {
  const html = view({ report });
  assert.match(html, /مسار زوار الإعلانات/);
  for (const label of LABELS.slice(0, 9)) assert.ok(html.includes(label), label);
  assert.match(html, /1,000 <span[^>]*>\(100%\)/);
  assert.match(html, /400 <span[^>]*>\(40%\)/);
  assert.match(html, /وقفوا هنا: 360/, 'what the sign-in wall and the sign-up form lost is said');
  assert.match(html, /«سجّل بياناتك في النموذج»: 15/);
});

test('the screen shows each campaign, each day and each browser; a visit with no campaign is named', { skip }, () => {
  const html = view({ report });
  assert.match(html, /integrated-track/);
  assert.match(html, /بدون حملة \(زيارات عادية\)/);
  assert.match(html, /2026-11-21/);
  assert.match(html, /متصفح فيسبوك/);
  assert.match(html, /متصفح عادي/);
});

test('a chosen campaign is the one the steps are drawn for; no visits and a failure are said in Arabic', { skip }, () => {
  const chosen = view({ report: { ...report, campaign: 'integrated-track' } });
  assert.match(chosen, /الخطوات — integrated-track/);
  assert.match(chosen, />900</);
  assert.match(view({ report: { ...report, total: counts([]), byCampaign: [], byDay: [], byApp: [] } }), /مفيش زيارات في المدة دي/);
  assert.match(view({ report: null, error: 'تعذّر تحميل المسار' }), /تعذّر تحميل المسار/);
  assert.match(view({ report: null }), /جارٍ التحميل/);
});

test('it is an admin-only section of التكاملات, reachable from the settings hub', { skip }, () => {
  const sections = read('admin/pages/dashboard/tabs/IntegrationsTab.tsx');
  assert.match(sections, /id: 'ad_funnel'[^\n]*adminOnly: true/);
  assert.match(read('admin/pages/dashboard/tabs/settingsHubConfig.ts'), /href: '\/dashboard\/integrations\/ad_funnel'[^\n]*adminOnly: true/);
  assert.match(read('api/routes/funnel.js'), /router\.get\('\/api\/admin\/ad-funnel', requireAuth, requireAdmin,/);
});
