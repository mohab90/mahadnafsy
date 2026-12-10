'use strict';
/**
 * 10 Dec 2026, the owner: «مازال عمود الاقساط مش مفعل لكل العملاء ,, واحنا طلبنا يبقي مفعل اتوماتك لكل العملاء». The automatic plan was made at a booking only, so the clients
 * booked before it (all of live: one plan for 14,000 clients) had none and their instalments column read «—». lib/installmentAuto.js planOwingItems (and the tool
 * tools/backfill-auto-instalment-plans.cjs that runs it on every client) gives each of them the plan a booking would have made. Real MariaDB, over HTTP.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-autoplan-all-it';
let pool; let app; let admin; let seq = 0;
const today = () => require('../../lib/dates').cairoToday();
const book = (sub, payment) => app.call('POST', '/api/admin/subscriber-payments', {
  session: admin, body: { subscriber_id: sub, payment: { currency: 'EGP', paymentMethod: 'كاش', status: 'paid', date: today(), transactionId: `AA${++seq}`, paymentType: 'course', bookingType: 'new_booking', ...payment } } });
const plansOf = async (sub) => (await pool.query('SELECT * FROM installment_plans WHERE tenant_id=? AND subscriber_id=? ORDER BY created_at', [T, sub]))[0];
const list = value => (Array.isArray(value) ? value : JSON.parse(value));
const planAll = async (sub, options = {}) => {
  const { planOwingItems } = require('../../lib/installmentAuto');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const made = await planOwingItems(conn, { tenantId: T, subscriberId: sub, today: today(), ...options });
    await conn.commit();
    return made;
  } finally { conn.release(); }
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-aa-admin', role: 'ADMIN', name: 'المدير' });
  for (const [id, price] of [['co-aa-6k', 6000], ['co-aa-2k', 2000], ['co-aa-3k', 3000]]) {
    await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', ?)", [id, T, id, price]);
  }
  for (const n of [1, 2, 3]) {
    await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES (?, ?, ?, ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`,
      [`sub-aa-${n}`, T, `عميل ${n}`, `0105552${String(n).padStart(4, '0')}`, `aa${n}@example.test`]);
  }
  // The clients of before 9 Dec: booked while there was no automatic plan.
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('installment_auto', { enabled: false }, { tenantId: T });
  assert.equal((await book('sub-aa-1', { courseId: 'co-aa-6k', amount: 1500, courseExpected: 6000 })).status, 200);
  assert.equal((await book('sub-aa-1', { courseId: 'co-aa-2k', amount: 2000, courseExpected: 2000 })).status, 200);
  assert.equal((await book('sub-aa-2', { courseId: 'co-aa-3k', amount: 1000, courseExpected: 3000 })).status, 200);
  await setTenantSetting('installment_auto', { enabled: true }, { tenantId: T });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a client booked before the automatic plan has none; the backfill gives each owing item the plan a booking makes, from today', { skip }, async () => {
  assert.equal((await plansOf('sub-aa-1')).length, 0, 'booked with no automatic plan');
  const dry = await planAll('sub-aa-1', { dryRun: true });
  assert.deepEqual(dry.map(plan => [plan.item, plan.total, plan.planId]), [['co-aa-6k', 4500, null]], 'the dry run lists it and writes nothing');
  assert.equal((await plansOf('sub-aa-1')).length, 0);

  const made = await planAll('sub-aa-1');
  assert.deepEqual(made.map(plan => [plan.item, plan.total, plan.monthly]), [['co-aa-6k', 4500, 1000]], 'only the item with money left; the paid one has none');
  const [plan] = await plansOf('sub-aa-1');
  assert.deepEqual(list(plan.installment_amounts).map(Number), [1000, 1000, 1000, 1000, 500]);
  assert.ok(list(plan.due_dates)[0] > today(), 'the first instalment is a month away: nobody is late the day the plans are made');
});

test('the client\'s row now carries the plan, so the instalments column shows the next instalment instead of «—»', { skip }, async () => {
  assert.equal((await planAll('sub-aa-2')).length, 1);
  const res = await app.call('GET', '/api/admin/subscribers?limit=50', { session: admin });
  assert.equal(res.status, 200, res.text);
  const rows = res.body.subscribers || res.body.items || res.body.rows || res.body;
  const row = rows.find(r => r.id === 'sub-aa-2');
  assert.ok(row, 'the client is listed');
  const entries = (row.installmentPlans || []).flatMap(p => p.entries || []).filter(e => !e.paidAt);
  assert.equal(entries.length, 2, 'two open instalments: 1,000 and 1,000');
});

test('running it again makes nothing: an item that has a plan is left alone', { skip }, async () => {
  assert.deepEqual(await planAll('sub-aa-1'), []);
  assert.equal((await plansOf('sub-aa-1')).length, 1);
});

test('a client with nothing paid gets no plan (a course held is not a booking)', { skip }, async () => {
  assert.deepEqual(await planAll('sub-aa-3'), []);
});
