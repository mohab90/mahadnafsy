'use strict';
// «الطباعة بمجرد الزر … نسخة واحدة مش 2 … نقلل حجم الإيصال 1 سم من الشمال لانه مش كل الكلام بيظهر» (the owner, 16 Nov 2026).
//
// Every receipt is one 80 mm slip built by admin/lib/printReceipt.ts and printed from a hidden frame in the page:
//   - the paper is the roll's width with no margin, and the slip as long as its text, so one copy comes out, not a second empty one;
//   - the text is 70 mm wide against the right edge: a centimetre less on the left, where the roll cut it off;
//   - every value is escaped (a client's name is typed by people);
//   - no screen prints by opening a window or by printing the whole page any more.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./support/repo');

function loadReceiptModule() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin/lib/printReceipt.ts')], bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

const slip = {
  institute: 'معهد الدراسات النفسية', title: 'إيصال رقم 57', subtitle: 'الدقي', date: '2026-11-16',
  sections: [[{ label: 'الاسم:', value: '<b>منى</b> & أحمد' }], [], [{ label: 'المدفوع الآن:', value: '1,500 EGP', strong: true }]],
  footer: ['mahadnafsy.com'],
};

test('the slip is the 80 mm roll with no page margin, its text 70 mm wide against the right edge', (t) => {
  const lib = loadReceiptModule();
  if (!lib) return t.skip('admin esbuild not installed');
  const html = lib.receiptHtml(slip);
  assert.match(html, /@page \{ size: 80mm auto; margin: 0; \}/);
  assert.match(html, /body \{ width: 80mm;/);
  assert.match(html, /\.slip \{ width: 70mm; margin: 0 0 0 auto;/, 'the text loses a centimetre on the left, not the right');
  assert.equal((html.match(/class="slip"/g) || []).length, 1, 'one slip, one copy');
});

test('what people typed is escaped and empty sections leave no stray divider', (t) => {
  const lib = loadReceiptModule();
  if (!lib) return t.skip('admin esbuild not installed');
  const html = lib.receiptHtml(slip);
  assert.ok(html.includes('&lt;b&gt;منى&lt;/b&gt; &amp; أحمد'));
  assert.ok(!html.includes('<b>منى</b>'));
  // header cut + one between the two non-empty sections + the footer cut
  assert.equal((html.match(/class="cut"/g) || []).length, 3);
  assert.match(html, /class="row strong"/);
});

test('no receipt is printed by opening a window or by printing the whole page', () => {
  for (const rel of ['admin/components/payment-modal/PrintReceiptModal.tsx', 'admin/pages/dashboard/tabs/financial/registers/RegisterTable.tsx',
    'admin/pages/unified-client/UnifiedClientSubscriberPaymentsPanel.tsx']) {
    const source = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
    assert.ok(source.includes('printReceipt') || source.includes('printPaymentReceipt'), `${rel} does not print through lib/printReceipt.ts`);
    assert.doesNotMatch(source, /window\.print\(\)|window\.open\('', '_blank'/, `${rel} still prints through a window or the whole page`);
  }
});
