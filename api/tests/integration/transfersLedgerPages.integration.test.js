'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * 18 Nov 2026 (audit fixes): «التحويلات» held the newest 3,000 transfers and counted those in the browser; the «ربط» dialogs offered the
 * same 3,000. The ledger is a page from the server with its search, account and state filters and the counts over every transfer; the
 * dialogs get the free transfers, the likeliest for the payment first. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-transfer-pages-it';
let pool, router;

const get = async query => {
  const layer = router.stack.find(l => l.route?.path === '/api/admin/incoming-transfers' && l.route.methods.get);
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await layer.route.stack.at(-1).handle({ params: {}, query, body: {}, headers: {}, tenantId: T, user: { uid: 'admin' }, staffRecord: null, isSuperAdmin: true, ip: '1', get: () => undefined }, res);
  return res;
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  router = require('../../routes/core/financepay');
  await pool.query('DELETE FROM incoming_transfers WHERE tenant_id=?', [T]);
  // 3,100 transfers (past the 3,000 the screen held), the oldest 100 linked; one of 777 EGP numbered «REF-777» on Instapay, 300 USD.
  const rows = [];
  for (let i = 0; i < 3100; i += 1) {
    const day = new Date(Date.UTC(2026, 0, 1) + i * 3600 * 1000).toISOString().slice(0, 10);
    rows.push([`tr-${i}`, T, i === 50 ? 777 : 100, i === 60 ? 'USD' : 'EGP', i % 2 ? 'فودافون كاش' : 'انستا باي', i === 50 ? 'REF-777' : `R${i}`,
      i === 50 ? 'محمود المحوّل' : `محوّل ${i}`, day, i >= 3000 ? `pay-${i}` : null]);
  }
  await pool.query('SET STATEMENT foreign_key_checks=0 FOR INSERT INTO incoming_transfers (id, tenant_id, amount, currency, method, reference, sender_name, received_on, payment_id) VALUES ?', [rows]);
});
after(async () => { if (ENABLED) { await pool.query('DELETE FROM incoming_transfers WHERE tenant_id=?', [T]); await pool.end(); } });

test('the ledger is a page from the server with the counts of every transfer', { skip }, async () => {
  const { body } = await get({ limit: '50', offset: '0' });
  assert.equal(body.rows.length, 50);
  assert.equal(body.total, 3100);
  assert.equal(body.figures.count, 3100, 'past the 3,000 the screen held');
  assert.equal(body.figures.linked, 100);
  assert.equal(body.figures.free, 3000);
  assert.equal(body.figures.byCurrency.EGP, 3099 * 100 + 677);
  assert.equal(body.figures.byCurrency.USD, 100);
  assert.deepEqual(body.boxes.sort(), ['انستا باي', 'فودافون كاش'].sort());
  const last = await get({ limit: '50', offset: '3050' });
  assert.equal(last.body.rows.length, 50);
  const free = await get({ state: 'free', box: 'انستا باي', limit: '10' });
  assert.equal(free.body.total, 1500);
  const found = await get({ q: 'محمود' });
  assert.equal(found.body.total, 1);
  assert.equal(found.body.rows[0].reference, 'REF-777');
  const odd = await get({ q: "100%' OR 1=1 --" });
  assert.equal(odd.body.total, 0, 'the search is a value, not SQL');
});

test('the «ربط» dialogs get the free transfers, the likeliest for the payment first', { skip }, async () => {
  const byNumber = await get({ unlinked: '1', amount: '100', reference: 'REF-777', method: 'فودافون كاش', date: '2026-03-01' });
  assert.equal(byNumber.body.total, 3000);
  assert.equal(byNumber.body.rows.length, 150);
  assert.equal(byNumber.body.rows[0].reference, 'REF-777', 'its own operation number first, though it is the oldest');
  const byAmount = await get({ unlinked: '1', amount: '777' });
  assert.equal(byAmount.body.rows[0].amount, 777);
  assert.ok(byAmount.body.rows.every(row => !row.paymentId));
});

test('one filter bar (25 Nov 2026): the day it arrived, by a from–to range or a quick period of Cairo days worked out by the server, beside the box, state and search', { skip }, async () => {
  const day = await get({ from: '2026-01-01', to: '2026-01-01', state: 'all' });
  assert.equal(day.body.total, 24, 'the 24 transfers of 1 January');
  assert.deepEqual(day.body.range, { from: '2026-01-01', to: '2026-01-01' });
  const twoDaysInsta = await get({ from: '2026-01-01', to: '2026-01-02', box: 'انستا باي', state: 'all' });
  assert.equal(twoDaysInsta.body.total, 24);
  const today = await get({ period: 'today', state: 'all' });
  assert.equal(today.body.total, 0, 'nothing arrived today');
  assert.equal(today.body.range.from, today.body.range.to);
  const week = await get({ period: 'week' });
  assert.equal(week.body.range.from < week.body.range.to, true);
  assert.equal((await get({ period: 'year' })).statusCode, 400);
});
