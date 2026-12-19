'use strict';

// 18 Dec 2026 live test (C160884): a 100 EGP «قسط» was written on the plan as a part of its first instalment (lib/planFollowsMoney.js), but the client's
// side card read «0/4 قسط · قادم 2027-01-18 - 1,000» and the plans panel «0 من 3,700», while the certificate screen said 200 of 3,800. Every screen that
// shows a plan now reads it through admin/lib/installmentProgress.ts, and the API's due lists take the part off (lib/installmentMath.js entryOutstandingOf).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { entryOutstandingOf } = require('../lib/installmentMath');
const { followMoney, shapeOf } = require('../lib/planFollowsMoney');

const ROOT = path.join(__dirname, '..', '..');

function loadProgress() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin/lib/installmentProgress.ts')], bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

const plan = {
  totalAmount: 3700,
  entries: [
    { id: '0', amount: 1000, currency: 'EGP', dueDate: '2027-01-18', paidAmount: 100 },
    { id: '1', amount: 1000, currency: 'EGP', dueDate: '2027-02-18' },
    { id: '2', amount: 1000, currency: 'EGP', dueDate: '2027-03-18' },
    { id: '3', amount: 700, currency: 'EGP', dueDate: '2027-04-18' },
  ],
};

test('a 100 paid on the first instalment reads 100 of 3,700 and the next one asks for 900', t => {
  const lib = loadProgress();
  if (!lib) return t.skip('admin dependencies not installed');
  const progress = lib.planProgress(plan);
  assert.equal(progress.paid, 100);
  assert.equal(progress.total, 3700);
  assert.equal(progress.remaining, 3600);
  assert.equal(progress.paidCount, 0);
  assert.deepEqual(progress.next, { dueDate: '2027-01-18', outstanding: 900, partial: 100 });
  assert.equal(lib.overdueOutstanding([plan], '2027-02-01'), 900, 'the late amount is what is still asked, not the whole 1,000');
});

test('the API shape (partialPaid) reads the same as the client page shape (paidAmount)', t => {
  const lib = loadProgress();
  if (!lib) return t.skip('admin dependencies not installed');
  const apiShape = { ...plan, entries: plan.entries.map(({ paidAmount, ...entry }) => (paidAmount ? { ...entry, partialPaid: paidAmount } : entry)) };
  assert.deepEqual(lib.planProgress(apiShape), lib.planProgress(plan));
  assert.equal(lib.entryPaid({ amount: 1000, paidAt: '2027-01-10' }), 1000, 'a paid instalment counts whole');
  assert.equal(lib.entryOutstanding({ amount: 1000, paidAt: '2027-01-10' }), 0);
});

test('the server writes the 100 as a part of the first instalment, and its due lists ask for what is left', () => {
  const shape = shapeOf({
    id: 'p1', installments_count: 4, total_amount: 3700, installment_amounts: '[1000,1000,1000,700]',
    due_dates: '["2027-01-18","2027-02-18","2027-03-18","2027-04-18"]', paid_dates: '[]', paid_amounts: '[]', payment_ids: '[]',
  });
  followMoney([shape], { remaining: 3600, before: 3700, payment: { id: 'pay1', amount: 100, day: '2026-12-18' }, today: '2026-12-18' });
  assert.equal(shape.paidAmounts[0], 10000, 'piastres');
  assert.equal(shape.paidDates[0], null, 'still open');
  assert.equal(entryOutstandingOf(1000, 0, '[100]'), 900);
  assert.equal(entryOutstandingOf(1000, 1, '[100]'), 1000);
  assert.equal(entryOutstandingOf(1000, 0, null), 1000);
});

test('the client side card, the plans panel, the plans modal and the clients table read the plan through installmentProgress', () => {
  for (const file of [
    'admin/pages/unified-client/UnifiedClientSidebarCards.tsx',
    'admin/pages/unified-client/UnifiedClientInstallmentsPanel.tsx',
    'admin/pages/unified-client/UnifiedClientOverviewTab.tsx',
    'admin/pages/dashboard/tabs/online-clients-sections/InstallmentPlansModal.tsx',
    'admin/pages/dashboard/tabs/online-clients-sections/ClientsTable.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(src, /lib\/installmentProgress/, file);
  }
  const card = fs.readFileSync(path.join(ROOT, 'admin/pages/unified-client/UnifiedClientSidebarCards.tsx'), 'utf8');
  assert.doesNotMatch(card, /plan\.entries\.filter\(e => e\.paidAt\)/, 'the card no longer counts only instalments marked paid');
});
