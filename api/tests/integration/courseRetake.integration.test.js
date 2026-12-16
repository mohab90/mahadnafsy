'use strict';
/**
 * «إعادة» on a real MariaDB (14 Oct 2026): a course taken before, taken again at 50% off — the
 * price from the catalogue, added to what the client agreed, refused for a course not taken,
 * one still owing, or an amount above the retake price.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-retake-it';
let pool; let planRetake;

const clean = async () => {
  for (const table of ['payments', 'client_item_money', 'daqqi_attendees', 'daqqi_rounds', 'enrollments', 'subscribers', 'bundle_courses', 'bundles', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
};
const pay = (id, amount, expected, status = 'paid') => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, course_expected, is_installment)
   VALUES (?, ?, 'sub-rt-1', 'c-rt-1', NOW(), ?, ?, 'EGP', ?, 'COURSE', 'كاش', ?, ?, 0)`, [id, TENANT, 770000 + Math.floor(Math.random() * 9000), amount, amount, status, expected]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ planRetake } = require('../../lib/courseRetake'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar, price_usd,
                          orig_price_egp, orig_price_sar, orig_price_usd, rating, students, duration, level, sort_order)
     VALUES ('c-rt-1', ?, 'دبلومة', 'd', 's', 'x', 't', 'GENERAL', 'RECORDED', 3000, 0, 0, 0, 0, 0, 0, 0, '', '', 0)`, [TENANT]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('sub-rt-1', ?, 'عميل إعادة', '1017000001')", [TENANT]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

const plan = amount => planRetake(pool, { tenantId: TENANT, subscriberId: 'sub-rt-1', courseId: 'c-rt-1', currency: 'EGP', amount });

test('a course the client never took is not retaken', { skip }, async () => {
  const answer = await plan(1500);
  assert.equal(answer.ok, false);
  assert.equal(answer.code, 'RETAKE_NOT_TAKEN');
});

test('a course still owing is not retaken until it is paid up', { skip }, async () => {
  await pay('pay-rt-1', 1000, 3000);
  const answer = await plan(1500);
  assert.equal(answer.code, 'RETAKE_PREVIOUS_UNPAID');
  assert.match(answer.error, /2,000/);
});

test('paid up, the retake is half the catalogue price, added to what the client agreed', { skip }, async () => {
  await pay('pay-rt-2', 2000, 3000);
  const answer = await plan(1500);
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.half, 1500);
  assert.equal(answer.expected, 4500, 'the 3,000 agreed, and the 1,500 retake on top');
  assert.match(answer.note, /إعادة كورس بخصم 50%/);
});

test('an amount above the retake price is taken at the retake price (13 Dec 2026); a course with no price is refused', { skip }, async () => {
  const over = await plan(1600);
  assert.equal(over.ok, true, JSON.stringify(over));
  assert.equal(over.half, 1500, 'the price stays the retake\'s: what is over it is balance or leftover');
  assert.equal((await planRetake(pool, { tenantId: TENANT, subscriberId: 'sub-rt-1', courseId: 'c-rt-1', currency: 'SAR', amount: 10 })).code, 'RETAKE_NO_PRICE');
});

test('no client or no course is asked for, not guessed', { skip }, async () => {
  assert.equal((await planRetake(pool, { tenantId: TENANT, subscriberId: '', courseId: 'c-rt-1', amount: 1 })).code, 'RETAKE_NEEDS_COURSE');
});

// 29 Nov 2026 («زر الاعاده مش بيفتح كل الكورسات والمسارات»): a track is retaken too, and a course held only through a track.
const payTrack = (id, amount, expected) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, bundle_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, course_expected, is_installment)
   VALUES (?, ?, 'sub-rt-2', 'b-rt-1', NOW(), ?, ?, 'EGP', ?, 'COURSE', 'كاش', 'paid', ?, 0)`, [id, TENANT, 780000 + Math.floor(Math.random() * 9000), amount, amount, expected]);
const planFor = item => planRetake(pool, { tenantId: TENANT, subscriberId: 'sub-rt-2', currency: 'EGP', amount: 1, ...item });

test('a track and a course inside it: refused while the track owes, then half price each once it is paid up', { skip }, async () => {
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar, price_usd,
                          orig_price_egp, orig_price_sar, orig_price_usd, rating, students, duration, level, sort_order)
     VALUES ('c-rt-2', ?, 'كورس في مسار', 'd', 's', 'x', 't', 'GENERAL', 'RECORDED', 2000, 0, 0, 0, 0, 0, 0, 0, '', '', 0)`, [TENANT]);
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('b-rt-1', ?, 'مسار', 'd', 5000)", [TENANT]);
  await pool.query("INSERT INTO bundle_courses (bundle_id, course_id, tenant_id) VALUES ('b-rt-1', 'c-rt-2', ?)", [TENANT]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('sub-rt-2', ?, 'عميل مسار', '1017000002')", [TENANT]);

  assert.equal((await planFor({ bundleId: 'b-rt-1' })).code, 'RETAKE_NOT_TAKEN');
  await payTrack('pay-rt-t1', 3000, 5000);
  assert.equal((await planFor({ bundleId: 'b-rt-1' })).code, 'RETAKE_PREVIOUS_UNPAID');
  assert.equal((await planFor({ courseId: 'c-rt-2' })).code, 'RETAKE_PREVIOUS_UNPAID', 'the course inside carries the remainder of the track');
  await payTrack('pay-rt-t2', 2000, 5000);

  const track = await planFor({ bundleId: 'b-rt-1' });
  assert.equal(track.ok, true, JSON.stringify(track));
  assert.equal(track.half, 2500);
  assert.equal(track.expected, 7500, 'the 5,000 agreed on the track, and the 2,500 retake on top');
  assert.match(track.note, /إعادة مسار/);

  const inside = await planFor({ courseId: 'c-rt-2' });
  assert.equal(inside.ok, true, JSON.stringify(inside));
  assert.equal(inside.half, 1000);
  assert.equal(inside.expected, 1000, 'the course had no money of its own: only the retake is owed on it');
});

// 29 Nov 2026 (Hind Samy: «ماخدش ده قبل كده» about a diploma that is on her file): what the dialog offers is what the server takes — the one rule of what a client
// holds (lib/clientMoney.js), however it came to be hers.
const person = async (id, phone) => pool.query('INSERT INTO subscribers (id, tenant_id, name, phone) VALUES (?, ?, ?, ?)', [id, TENANT, id, phone]);
const ask = (subscriberId, item) => planRetake(pool, { tenantId: TENANT, subscriberId, currency: 'EGP', amount: 1, ...item });

test('a course paid before the system, nothing left of it, is retaken', { skip }, async () => {
  await person('sub-rt-prior', '1017000003');
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price, prior_paid) VALUES (?, 'sub-rt-prior', 'c-rt-1', 3000, 3000)", [TENANT]);
  const plan = await ask('sub-rt-prior', { courseId: 'c-rt-1' });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.equal(plan.expected, 4500);
});

test('a course inside a track paid before the system is retaken, and so is the track', { skip }, async () => {
  await person('sub-rt-track', '1017000004');
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price, prior_paid) VALUES (?, 'sub-rt-track', 'bundle:b-rt-1', 5000, 5000)", [TENANT]);
  assert.equal((await ask('sub-rt-track', { courseId: 'c-rt-2' })).ok, true);
  assert.equal((await ask('sub-rt-track', { bundleId: 'b-rt-1' })).ok, true);
});

test('a client seated in the course\'s round, and one whose enrolment has run out, took the course', { skip }, async () => {
  await person('sub-rt-seat', '1017000005'); await person('sub-rt-old', '1017000006');
  await pool.query("INSERT INTO daqqi_rounds (id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, tenant_id) VALUES ('dr-rt', '9901', 'c-rt-1', 'م', '', 'الأحد', NOW(), 'EVENING', 'FINISHED', ?)", [TENANT]);
  await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at) VALUES ('dr-rt', 'sub-rt-seat', ?, 'x', '1', NOW())", [TENANT]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, enrolled_at) VALUES (UUID(), ?, 'sub-rt-old', 'c-rt-1', 'expired', NOW())", [TENANT]);
  assert.equal((await ask('sub-rt-seat', { courseId: 'c-rt-1' })).ok, true);
  assert.equal((await ask('sub-rt-old', { courseId: 'c-rt-1' })).ok, true);
});

test('a course still owing under a price of the client\'s own is refused whatever way it is held', { skip }, async () => {
  await person('sub-rt-owes', '1017000007');
  await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price, prior_paid) VALUES (?, 'sub-rt-owes', 'c-rt-1', 3000, 1000)", [TENANT]);
  assert.equal((await ask('sub-rt-owes', { courseId: 'c-rt-1' })).code, 'RETAKE_PREVIOUS_UNPAID');
});
