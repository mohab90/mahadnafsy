'use strict';
/**
 * 6 Dec 2026 review (L9): «أقساط مستحقة في الفترة 0 ج» and Dokki's «التحصيل المتوقع 0 ج — 0 قسط» beside millions late — instalment plans are almost unused, so the
 * tiles read «nothing due». With no instalment due in the period they show a dash and say where the collection is followed; with some, the amount and the share paid.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = () => {
  try { return renderAdmin('admin/pages/dashboard/tabs/ManagementHubTab.tsx', { automaticJsx: true, external: ['react-router-dom'] }); } catch (error) { if (!/Cannot find module/.test(String(error))) throw error; return null; }
};

test('no instalment due: a dash and where the collection is followed; some due: the amount and the share paid', t => {
  const r = load();
  if (!r) return t.skip('the admin dependencies are not installed');
  const { dueInstalments } = r.module;
  const none = dueInstalments({ count: 0, egp: 0, rate: null });
  assert.deepEqual([none.value, none.rate], ['—', '—']);
  assert.match(none.hint, /مفيش أقساط بمواعيد في الفترة/);
  const some = dueInstalments({ count: 3, egp: 4500, rate: 40 });
  assert.equal(some.rate, '40%');
  assert.match(some.value, /4,500/);
  assert.equal(some.hint, undefined);
});
