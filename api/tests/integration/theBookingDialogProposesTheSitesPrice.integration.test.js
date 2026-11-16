'use strict';
/**
 * 16 Nov 2026 full test: the site said «كاش 4,250 · قسط 4,650» for a course and the staff booking dialog offered 5,000 and left the discount to the employee. The dialog asks
 * the server for the same price the site charges (lib/effectivePrice.js — one function, two doors), for cash and for instalments. Real MariaDB, over HTTP.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-siteprice-it';
let pool; let app; let sales;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, is_published)
     VALUES ('co-sp-1', ?, 'كورس السعر', '', '', '', '', 'GENERAL', 'RECORDED', 5000, 1)`, [T]);
  app = await startApp(pool);
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-sp-sales', role: 'SALES', name: 'سيلز' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the dialog is offered the site\'s cash and instalment prices — the same numbers the site quotes', { skip }, async () => {
  const mine = await app.call('GET', '/api/admin/site-price?itemType=course&itemId=co-sp-1&currency=EGP', { session: sales });
  assert.equal(mine.status, 200, mine.text);
  assert.equal(mine.body.list, 5000);
  assert.equal(mine.body.cash.price, 4250, 'paid in full: 15% off');
  assert.equal(mine.body.installment.price, 4650, 'the instalment plan: 7% off');
  assert.equal(mine.body.installment.firstPayment, 1163, 'a quarter of the plan');
  for (const [mode, key] of [['cash', 'cash'], ['installment', 'installment']]) {
    const site = await app.call('POST', '/api/public/price-quote', { tenantId: T, body: { itemType: 'course', itemId: 'co-sp-1', payMode: mode, currency: 'EGP' }, headers: { 'cf-ipcountry': 'EG' } });
    assert.equal(site.status, 200, site.text);
    const shown = mode === 'cash' ? site.body.dueNow : site.body.planTotal;
    assert.equal(mine.body[key].price, shown, `${mode}: the desk and the site quote one price`);
  }
});

test('an item without a price in that currency has no site price', { skip }, async () => {
  const none = await app.call('GET', '/api/admin/site-price?itemType=course&itemId=co-sp-1&currency=USD', { session: sales });
  assert.equal(none.status, 200, none.text);
  assert.equal(none.body.cash, null);
  assert.equal(none.body.installment, null);
});

test('only staff ask', { skip }, async () => {
  const anon = await app.call('GET', '/api/admin/site-price?itemType=course&itemId=co-sp-1&currency=EGP', { tenantId: T });
  assert.ok([401, 403].includes(anon.status), String(anon.status));
});
