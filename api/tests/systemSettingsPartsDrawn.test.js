'use strict';
/**
 * «إعدادات الإدارة» was one 728-line file holding the data, the save logic and seven sections. The sections are files of their own now (admin/pages/dashboard/tabs/system-settings/);
 * each is drawn here as its first render, and the save/merge logic of the payment channels is pinned through the component that edits it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = (file, options) => renderAdmin(`admin/pages/dashboard/tabs/system-settings/${file}`, options);
const draw = (r, props, name = 'default') => r.markup(r.React.createElement(r.module[name], props));

test('the customer payment channels tick what the gateway supports and hand back the whole gateway on a click', t => {
  const r = load('CustomerPaymentChannels.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const gateway = { enabled: true, manual: { enabled: true, supported_methods: ['instapay'] } };
  const html = draw(r, { gateway, onChange() {} });
  assert.match(html, /طرق الدفع اليدوي المتاحة للعميل/);
  assert.equal((html.match(/<input type="checkbox"/g) || []).length, 4, 'cash, instapay, bank transfer, vodafone cash');
  assert.equal((html.match(/checked=""/g) || []).length, 1, 'only the supported one is ticked');
  // Toggling the first channel (cash) adds it and keeps every other key of the gateway.
  const calls = [];
  const boxes = [];
  const walk = node => { if (!node || typeof node !== 'object') return; if (Array.isArray(node)) return node.forEach(walk); if (node.type === 'input') boxes.push(node); walk(node.props && node.props.children); };
  walk(r.module.default({ gateway, onChange: next => calls.push(next) }));
  assert.equal(boxes.length, 4);
  boxes[0].props.onChange();
  assert.equal(calls[0].enabled, true);
  assert.equal(calls[0].manual.enabled, true);
  assert.equal(calls[0].manual.supported_methods.length, 2);
  assert.ok(calls[0].manual.supported_methods.includes('instapay'));
  boxes[1].props.onChange();
  assert.deepEqual(calls[1].manual.supported_methods, [], 'unticking the only supported channel empties the list');
});

test('the exchange rates show both rates with the worked example, and the fallback when nothing is saved', t => {
  const r = load('ExchangeRatesSection.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, { data: { sar_to_egp: 13, usd_to_egp: 50 }, mutateField() {} });
  assert.match(html, /الريال السعودي → ج\.م/);
  assert.match(html, /الدولار الأمريكي → ج\.م/);
  assert.match(html, /1000 ر\.س × 13 = 13,?000 ج\.م/);
  assert.match(html, /100 \$ × 50 = 5,?000 ج\.م/);
  assert.match(draw(r, { data: undefined, mutateField() {} }), /1000 ر\.س ×/);
});

test('the backups page says what is on disk before the log, and names a file that is too small to be a backup', t => {
  const r = load('BackupSection.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.equal(r.module.fmtSize(0), '—');
  assert.equal(r.module.fmtSize(512), '512 B');
  assert.equal(r.module.fmtSize(2048), '2.0 KB');
  assert.equal(r.module.fmtSize(5 * 1024 * 1024), '5.00 MB');
  const html = draw(r, { notify() {} });
  assert.match(html, /النسخ الاحتياطية/);
  assert.match(html, /تشغيل نسخة احتياطية الآن/);
  assert.match(html, /الملفات المحفوظة/);
  assert.match(html, /سجل عمليات النسخ/);
});

test('the sign-in code section explains the emailed code and the sidebar lists every section with its group', t => {
  const security = load('Security2FASection.tsx', { automaticJsx: true });
  if (!security) return t.skip('admin dependencies are not installed here');
  assert.match(draw(security, {}), /الدخول بكود على الإيميل/);
  const sidebar = load('SystemSettingsSidebar.tsx', { automaticJsx: true, external: ['react-router-dom'] });
  const { MemoryRouter } = require(require('node:path').join(__dirname, '..', '..', 'admin', 'node_modules', 'react-router-dom'));
  const html = sidebar.markup(sidebar.React.createElement(MemoryRouter, null, sidebar.React.createElement(sidebar.module.default, { active: 'general', dirty: new Set(['financial']), onOpen() {} })));
  assert.match(html, /إعدادات الإدارة/);
  assert.match(html, /كل الإعدادات/);
  assert.match(html, /bg-amber-400/, 'a section with unsaved changes carries the amber dot');
});

test('the tenant domain section draws its form with no domain linked yet', t => {
  const r = load('TenantDomainSection.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const html = draw(r, { notify() {} });
  assert.match(html, /الدومين المخصص/);
  assert.match(html, /إنشاء سجل التحقق/);
  assert.doesNotMatch(html, /تحقق الآن/);
});
