'use strict';
/**
 * Plan item 2.11 (14 Dec 2026): the client's national ID is kept in its own field (subscribers.national_id) and nowhere else. The payment dialog
 * used to add «ر.ق: <number>» to the payment's note, so the number printed on the receipt and went out in every export of payments. A note that
 * carries it now gives it up: the note is saved without it, the number fills the client's empty ID field, a number another client holds is refused
 * like everywhere else, and an ID already on the client is never overwritten by a payment. A receipt of an older payment hides it too.
 * Over HTTP, real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-nid-note-it';
let pool; let app; let desk;
const day = () => new Date(Date.now() - 3 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const pay = (subscriberId, note, extra = {}) => app.call('POST', '/api/admin/subscriber-payments', { session: desk, body: {
  subscriber_id: subscriberId,
  payment: { paymentType: 'course', courseId: 'co-nid', amount: 100, currency: 'EGP', paymentMethod: 'خزنة الدقي', status: 'pending', date: day(), note, sameDayTwinConfirmed: true, ...extra },
} });
const idOf = async id => (await pool.query('SELECT national_id FROM subscribers WHERE id=?', [id]))[0][0].national_id;
const notesOf = async id => (await pool.query('SELECT note FROM payments WHERE subscriber_id=? AND tenant_id=? ORDER BY created_at', [id, T]))[0].map(r => r.note);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-nid', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-nid-admin', role: 'ADMIN', dataScope: 'all', permissions: ['view_subscribers', 'manage_subscribers', 'manage_payments', 'view_financial'] });
  for (const [id, phone, nid] of [['sub-nid-a', '1099977001', null], ['sub-nid-b', '1099977002', '29001011234560'], ['sub-nid-c', '1099977003', null]]) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, national_id, branch, branch_id, is_active, created_at) VALUES (?, ?, 'عميل', ?, ?, 'DAQQI', 'branch-daqqi', 1, NOW())", [id, T, phone, nid]);
  }
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('a note carrying the ID is saved without it, and the ID fills the client\'s empty field', { skip }, async () => {
  const res = await pay('sub-nid-a', 'دفع كاش | ر.ق: 29901011234567');
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(await notesOf('sub-nid-a'), ['دفع كاش']);
  assert.equal(await idOf('sub-nid-a'), '29901011234567');
});

test('the ID sent as its own field goes to the client\'s field too, never into the note', { skip }, async () => {
  const res = await pay('sub-nid-c', 'قسط', { nationalId: '29901011234568' });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(await notesOf('sub-nid-c'), ['قسط']);
  assert.equal(await idOf('sub-nid-c'), '29901011234568');
});

test('an ID already on the client is not overwritten by a payment, and the note is still clean', { skip }, async () => {
  const res = await pay('sub-nid-b', 'ر.ق: 29901011234569');
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(await notesOf('sub-nid-b'), [null]);
  assert.equal(await idOf('sub-nid-b'), '29001011234560');
});

test('a number another client holds is refused, as everywhere else', { skip }, async () => {
  const res = await pay('sub-nid-c', 'تاني | ر.ق: 29001011234560');
  assert.equal(res.status, 409, res.text);
  assert.equal(res.body.code, 'NATIONAL_ID_TAKEN');
  assert.deepEqual(await notesOf('sub-nid-c'), ['قسط']);
});

test('the receipt of an older payment whose note carries the ID does not print it', { skip }, async () => {
  const [[row]] = await pool.query('SELECT id FROM payments WHERE subscriber_id=? AND tenant_id=? LIMIT 1', ['sub-nid-a', T]);
  await pool.query("UPDATE payments SET note='دفع كاش | ر.ق: 29901011234567 | فرع: الدقي' WHERE id=?", [row.id]);
  for (const path of [`/api/admin/payments/${row.id}/receipt`, `/api/admin/invoice/${row.id}`]) {
    const res = await app.call('GET', path, { session: desk });
    assert.equal(res.status, 200, `${path} ${res.text}`);
    assert.ok(!res.text.includes('29901011234567'), `${path} prints the ID`);
    if (path.endsWith('/receipt')) assert.ok(res.text.includes('دفع كاش'), 'the receipt keeps the rest of the note');
  }
});
