'use strict';
/**
 * Live data, 14 Dec 2026: 49 groups of payments with the same client, amount, day and item, differing only in the method, the operation
 * number or the note: typed twice, or a real second payment. The owner: «انها ما تتكرررش تاني». The server now asks (409 SAME_DAY_TWIN,
 * naming the payment already there) and saves when the desk confirms (sameDayTwinConfirmed). A different item, or another day, is not asked
 * about. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-sameday-twin-it';
const COURSE = 'co-sameday-1';
const OTHER_COURSE = 'co-sameday-2';
const CLIENT = 'sub-sameday-1';
let pool; let app; let admin;
const record = payment => app.call('POST', '/api/admin/subscriber-payments', {
  session: admin,
  body: { subscriber_id: CLIENT, payment: { amount: 1000, currency: 'EGP', paymentType: 'COURSE', courseId: COURSE,
    paymentMethod: 'خزنة الدقي - كاش', status: 'pending', at: '2026-12-12', ...payment } },
});
const count = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL", [T, CLIENT]))[0][0].n);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  for (const id of [COURSE, OTHER_COURSE]) {
    await pool.query(
      `INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp)
       VALUES (?, ?, 'دبلومة', 'Diploma', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [id, T]);
  }
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at)
     VALUES (?, ?, 'منى أحمد', '01044420001', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [CLIENT, T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-sameday-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the same client, amount, day and course with another note is asked about, and saved once confirmed', { skip }, async () => {
  const first = await record({ note: 'القسط الأول' });
  assert.equal(first.status, 200, first.text);
  const twin = await record({ note: 'تحويل' });
  assert.equal(twin.status, 409, twin.text);
  assert.equal(twin.body.code, 'SAME_DAY_TWIN');
  assert.equal(twin.body.existing.id, first.body.id, 'the answer names the payment already there');
  assert.match(twin.body.error, /نفس اليوم/);
  assert.equal(await count(), 1, 'nothing saved before the desk answers');

  const confirmed = await record({ note: 'تحويل', sameDayTwinConfirmed: true });
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(await count(), 2);
});

test('another course, or another day, is not asked about', { skip }, async () => {
  const otherCourse = await record({ courseId: OTHER_COURSE, note: 'كورس تاني' });
  assert.equal(otherCourse.status, 200, otherCourse.text);
  const otherDay = await record({ at: '2026-12-13', note: 'يوم تاني' });
  assert.equal(otherDay.status, 200, otherDay.text);
});

test('in a receipt, the line that repeats is named and nothing of the receipt is saved', { skip }, async () => {
  const before = await count();
  const receipt = await app.call('POST', '/api/admin/subscriber-payments/receipt', {
    session: admin,
    body: { subscriber_id: CLIENT, payments: [
      { id: 'pay-sameday-r1', amount: 250, currency: 'EGP', paymentType: 'COURSE', courseId: OTHER_COURSE, paymentMethod: 'خزنة الدقي - كاش', status: 'pending', at: '2026-12-14', note: 'بند جديد' },
      { id: 'pay-sameday-r2', amount: 1000, currency: 'EGP', paymentType: 'COURSE', courseId: COURSE, paymentMethod: 'خزنة الدقي - كاش', status: 'pending', at: '2026-12-12', note: 'إيصال' },
    ] },
  });
  assert.equal(receipt.status, 409, receipt.text);
  assert.equal(receipt.body.code, 'SAME_DAY_TWIN');
  assert.equal(receipt.body.item, 2);
  assert.equal(await count(), before);
});
