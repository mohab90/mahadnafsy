'use strict';
// 14 Dec 2026, the owner: one WhatsApp a day to each employee with their list — sales with their customers late in follow-up (not the new ones), collections
// with their customers late paying — at 11:20 Cairo, in place of a message per customer. Runs only with DB_* (or TEST_DB_*).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';

const T = 'tenant-staff-daily-wa-it';
const TODAY = '2027-03-10';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  for (const [id, name, phone, role, active] of [
    ['st-dw-sales', 'سارة', '01022000771', 'SALES', 1], ['st-dw-coll', 'رنا', '01022000772', 'COLLECTION', 1],
    ['st-dw-quiet', 'منى', '01022000773', 'SALES', 1], ['st-dw-gone', 'هدى', '01022000774', 'SALES', 0],
  ]) {
    await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, joined_at, is_active) VALUES (?, ?, ?, ?, ?, ?, '2026-01-01', ?)", [id, T, name, `${id}@example.test`, phone, role, active]);
  }
  const lead = (id, name, sales, due, status = 'contacted', hidden = 0) => pool.query(
    `INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, assigned_sales_id, hidden, created_at, next_follow_up_date)
     VALUES (?, ?, ?, '', ?, 'MANUAL', ?, 'ONLINE_EGYPT', ?, ?, NOW(), ?)`, [id, T, name, `10220008${id.slice(-2)}`, status, sales, hidden, due]);
  await lead('ld-dw-01', 'أحمد', 'st-dw-sales', '2027-03-07');
  await lead('ld-dw-02', 'محمود', 'st-dw-sales', '2027-03-09');
  await lead('ld-dw-03', 'النهارده', 'st-dw-sales', '2027-03-10');
  await lead('ld-dw-04', 'جديد من غير ميعاد', 'st-dw-sales', null, 'new');
  await lead('ld-dw-05', 'مقفول', 'st-dw-sales', '2027-03-01', 'converted');
  await lead('ld-dw-06', 'متأرشف', 'st-dw-sales', '2027-03-01', 'contacted', 1);
  await lead('ld-dw-07', 'بتاع اللي مشي', 'st-dw-gone', '2027-03-01');
});

after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

const late = [
  { id: 'c1', name: 'عميل متأخر', phone: '01011112222', officerId: 'st-dw-coll', outstanding: 1500, lastPaid: '2027-01-20', sinceDays: 49 },
  { id: 'c2', name: 'ما دفعش خالص', phone: '01011113333', officerId: 'st-dw-coll', outstanding: 3000, lastPaid: null, sinceDays: 60 },
  { id: 'c3', name: 'من غير مسؤول', phone: '01011114444', officerId: null, outstanding: 900, lastPaid: null, sinceDays: 40 },
];

test('one message per employee: the rep has their late follow-ups only, the officer their late payers, nobody else gets one', { skip }, async () => {
  const queued = [];
  const outbox = { enqueue: async row => { queued.push(row); return 'id'; } };
  const { queueStaffDailyWhatsApp } = require('../../lib/staffDailyWhatsApp');
  const count = await queueStaffDailyWhatsApp(pool, { tenantId: T, today: TODAY, late, outbox });
  assert.equal(count, 2);
  assert.deepEqual(queued.map(row => row.refId).sort(), ['st-dw-coll', 'st-dw-sales']);
  for (const row of queued) {
    assert.equal(row.channel, 'whatsapp');
    assert.equal(row.payload.category, 'staff_alert');
    assert.equal(row.dedupeKey, `staff-daily:${T}:${row.refId}:${TODAY}`, 'one a day per employee');
  }
  const sales = queued.find(row => row.refId === 'st-dw-sales').payload.message;
  assert.match(sales, /عملاء متأخرين في المتابعة \(2\)/);
  assert.match(sales, /1\. أحمد — 1022000801 — متأخر 3 يوم/);
  assert.match(sales, /2\. محمود — 1022000802 — متأخر 1 يوم/);
  for (const absent of ['النهارده', 'جديد من غير ميعاد', 'مقفول', 'متأرشف']) assert.ok(!sales.includes(absent), absent);
  const collections = queued.find(row => row.refId === 'st-dw-coll').payload.message;
  assert.match(collections, /عملاء متأخرين في الدفع \(2\)/);
  assert.match(collections, /1\. ما دفعش خالص — 01011113333 — عليه 3,000 جنيه، مدفعش لسه/);
  assert.match(collections, /2\. عميل متأخر — 01011112222 — عليه 1,500 جنيه، آخر دفعة من 49 يوم/);
});

test('a long list is cut at 25 lines and points to the dashboard for the rest', () => {
  const { composeStaffDigest } = require('../../lib/staffDailyWhatsApp');
  const followUps = Array.from({ length: 30 }, (_, i) => ({ name: `ليد ${i + 1}`, phone: '1', dueOn: '2027-03-01' }));
  const text = composeStaffDigest({ name: 'سارة', followUps }, TODAY);
  assert.match(text, /25\. ليد 25/);
  assert.ok(!text.includes('26. '));
  assert.match(text, /والباقي \(5\) في الداشبورد/);
  assert.equal(composeStaffDigest({ name: 'سارة' }, TODAY), '', 'nothing on them, no message');
});
