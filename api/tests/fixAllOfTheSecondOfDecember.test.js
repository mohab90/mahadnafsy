'use strict';

// What the 2 Dec 2026 live test found, where it can be read without a database (the rest: tests/integration/fixAllOfTheSecondOfDecember.integration.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');

// C4 — a lead with no owner was in no search of the leads table, and «بدون مسؤول» could never list anything.
test('the leads table finds a lead with no owner when it is searched for, or when the leads nobody has are asked for', () => {
  const { leadTableFilter } = require('../lib/leadTableFilter');
  const ownerClause = "(COALESCE(l.assigned_sales_id, '') <> '' OR COALESCE(l.assigned_cs_id, '') <> '')";
  const sql = query => leadTableFilter(query, { today: '2026-12-02', salesOnly: false }).sql;
  assert.ok(sql({}).includes(ownerClause), 'the desk table still lists the distributed leads');
  assert.ok(!sql({ q: 'أحمد' }).includes(ownerClause), 'a search finds everyone');
  assert.ok(!sql({ q: '01012345678' }).includes(ownerClause));
  assert.ok(!sql({ assigned: '__none__' }).includes(ownerClause), '«بدون مسؤول» lists the leads nobody has');
});

// Admin logic, bundled as the screens run it.
const path = require('node:path');
function adminModule(entry) {
  const ADMIN_MODULES = path.join(__dirname, '../../admin/node_modules');
  let esbuild;
  try { esbuild = require(path.join(ADMIN_MODULES, 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    stdin: { contents: entry, resolveDir: path.join(__dirname, '../../admin'), loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [ADMIN_MODULES], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const executors = adminModule("export { takesPayments } from './lib/paymentExecutors';");

// E7 + D5 — lecturers and the test accounts were offered as the employee who brought a payment.
test('a payment is put down to an active employee who takes payments: not a lecturer, not a test account, not someone who left', { skip: !executors }, () => {
  const { takesPayments } = executors;
  assert.equal(takesPayments({ status: 'active', role: 'sales' }), true);
  assert.equal(takesPayments({ status: 'active', role: 'reception_daqqi' }), true);
  for (const role of ['instructor', 'trainer', 'consultant', 'expert']) assert.equal(takesPayments({ status: 'active', role }), false, role);
  assert.equal(takesPayments({ status: 'active', role: 'sales', isTest: true }), false);
  assert.equal(takesPayments({ status: 'inactive', role: 'sales' }), false);
});

// C7 — the booking dialog offered Tagamoa, the Dokki boxes for an online booking, the online and abroad prices at the Dokki desk, and a lead's branch empty.
const choices = adminModule("export * from './components/payment-modal/bookingChoices';");
test('the booking dialog offers what the booking is for: no Tagamoa, no Dokki box online, only Dokki prices at the Dokki desk, the lead\'s branch first', { skip: !choices }, () => {
  const tiers = [{ key: 'egypt', branch: 'ONLINE_EGYPT' }, { key: 'abroad', branch: 'ONLINE_ABROAD' }, { key: 'dokki', branch: 'DAQQI' }, { key: 'tagamoa', branch: 'TAGAMOA' }];
  assert.deepEqual(choices.bookingTiers(tiers, '').map(tier => tier.key), ['egypt', 'abroad', 'dokki']);
  assert.deepEqual(choices.bookingTiers(tiers, choices.deskBranchOf('reception_daqqi')).map(tier => tier.key), ['dokki']);
  assert.deepEqual(choices.bookingBranchOptions([{ id: 'DAQQI' }, { id: 'TAGAMOA' }, { id: 'ONLINE_EGYPT' }]).map(option => option.id), ['DAQQI', 'ONLINE_EGYPT']);
  const boxes = ['خزنة الدقي', 'فيزا الدقي', 'فودافون كاش 2020', 'انستا باي'];
  assert.ok(!choices.bookingBoxes(boxes, 'ONLINE_EGYPT').includes('خزنة الدقي'), 'no Dokki cash box online');
  assert.deepEqual(choices.bookingBoxes(boxes, 'DAQQI'), boxes, 'the Dokki desk has every box');
  assert.equal(choices.startingBranch('', 'DAQQI'), 'DAQQI');
  assert.equal(choices.startingBranch('ONLINE_EGYPT', 'DAQQI'), 'ONLINE_EGYPT', 'a branch already picked stays');
  assert.equal(choices.startingBranch('', 'TAGAMOA'), '');
});

// C8 — the site said 4,800 and the panel 3,800 for one course; a second course of the same name.
test('the price report names an item the site and the panel price differently, and the courses that are there twice', () => {
  const { comparePrices } = require('../tools/price-sources-report.cjs');
  const tiers = (price, discountPrice = null) => ({ tiers: [{ key: 'ONLINE_EGYPT', price, discountPrice }] });
  const { differ, duplicates } = comparePrices({
    items: [
      { type: 'course', id: 'c1', title: 'مدخل علم النفس الايجابيى', price_egp: 4800 },
      { type: 'course', id: 'c2', title: 'علم النفس الإيجابي', price_egp: 2000 },
      { type: 'course', id: 'c3', title: 'علم النفس الايجابي', price_egp: 2000 },
    ],
    catalog: { course: { c1: tiers(4800, 3800), c2: tiers(2000), c3: tiers(2000) } },
    publicPrices: { items: { 'course:c1': { EGP: { price: 4500 } }, 'course:c2': { EGP: { price: 2000 } }, 'course:c3': { EGP: { price: 2000 } } } },
  });
  assert.deepEqual(differ.map(row => [row.id, row.sitePrice, row.tierDiscount]), [['c1', 4500, 3800]]);
  assert.deepEqual(duplicates.map(group => group.map(item => item.id)), [['c2', 'c3']]);
});
