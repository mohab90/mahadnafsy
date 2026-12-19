'use strict';
/**
 * 10 Dec 2026, the owner: «محتاجك تعيد تيست وتجريبه الترابط في الدفعات والحسابات وحساب تارجيت الموظفين». One chain, over HTTP on real MariaDB:
 *   payment → client → seller → box → revenue → the seller's «مدفوعاتي» and target → the KPI board → the month's bonus (payroll),
 * with the four kinds of money that reach it: a seller's booking, an instalment the collection desk takes on that client, a refund of part of the booking, and a payment
 * still waiting for the accounts desk. Every screen's figure is read and they must agree.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-money-chain-it';
const BOX = 'كاش';
let pool; let app; let admin; let seller; let collector; let today; let month;
let bookingId; let instalmentId; let pendingId;

const record = (session, sub, payment) => app.call('POST', '/api/admin/subscriber-payments', {
  session, body: { subscriber_id: sub, payment: { currency: 'EGP', paymentMethod: BOX, date: today, paymentType: 'course', ...payment } } });
const idOf = async transactionId => (await pool.query('SELECT id, status FROM payments WHERE tenant_id=? AND transaction_id=?', [T, transactionId]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ cairoToday: today } = { cairoToday: require('../../lib/dates').cairoToday() });
  month = today.slice(0, 7);
  await ensureTenant(pool, T);
  app = await startApp(pool);
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('content', { 'finance.payment_methods': BOX }, { tenantId: T, db: pool });
  await setTenantSetting('bonus_plan', { salesPeriod: 'MONTH', bookingLadder: [{ bookings: 1, amount: 100 }] }, { tenantId: T });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-mc-admin', role: 'ADMIN', name: 'الإدارة' });
  seller = await signInStaff(pool, app, { tenantId: T, id: 'st-mc-sales', role: 'SALES', name: 'سيلز السلسلة' });
  collector = await signInStaff(pool, app, { tenantId: T, id: 'st-mc-coll', role: 'COLLECTION', name: 'تحصيل السلسلة' });
  await pool.query("UPDATE staff SET bonus_scheme='SALES_BOOKINGS', booking_first_target=1 WHERE tenant_id=? AND id='st-mc-sales'", [T]);
  await pool.query("UPDATE staff SET bonus_scheme='COLLECTION', collection_levels_json=? WHERE tenant_id=? AND id='st-mc-coll'", [JSON.stringify([{ from: 500, kind: 'fixed', value: 50 }]), T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-mc-6k', ?, 'دبلومة السلسلة', '', '', '', '', 'GENERAL', 'RECORDED', 6000)", [T]);
  for (const [id, phone] of [['sub-mc-a', '01055590001'], ['sub-mc-b', '01055590002']]) {
    await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, assigned_sales_id, assigned_cs_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, 'st-mc-sales', 'st-mc-coll', UTC_TIMESTAMP())`, [id, T, `عميل ${id}`, phone, `${id}@example.test`]);
  }

  // 1. The seller books client A: 1,500 of a 6,000 course. Whatever the desk makes of a seller's payment, the accounts desk confirms it.
  const booked = await record(seller, 'sub-mc-a', { courseId: 'co-mc-6k', amount: 1500, courseExpected: 6000, status: 'paid', bookingType: 'new_booking', transactionId: 'MC-BOOK' });
  assert.equal(booked.status, 200, booked.text);
  ({ id: bookingId } = await idOf('MC-BOOK'));
  const state = await idOf('MC-BOOK');
  if (state.status !== 'paid') {
    const confirmed = await app.call('PATCH', `/api/admin/payments/${bookingId}/status`, { session: admin, body: { status: 'paid' } });
    assert.equal(confirmed.status, 200, confirmed.text);
  }
  // 2. The collection desk takes an instalment of 1,000 on the same client.
  const instalment = await record(collector, 'sub-mc-a', { courseId: 'co-mc-6k', amount: 1000, status: 'paid', bookingType: 'installment', isInstallment: true, transactionId: 'MC-INST' });
  assert.equal(instalment.status, 200, instalment.text);
  ({ id: instalmentId } = await idOf('MC-INST'));
  // Recorded in the same second as the booking, the two tied on (date, created_at) and the random id picked the client's first payment: a minute later, as it is in life.
  await pool.query('UPDATE payments SET created_at = created_at + INTERVAL 1 MINUTE WHERE id=?', [instalmentId]);
  if ((await idOf('MC-INST')).status !== 'paid') {
    const confirmed = await app.call('PATCH', `/api/admin/payments/${instalmentId}/status`, { session: admin, body: { status: 'paid' } });
    assert.equal(confirmed.status, 200, confirmed.text);
  }
  // 3. The seller records 2,000 for client B, still waiting for the accounts desk.
  const waiting = await record(seller, 'sub-mc-b', { courseId: 'co-mc-6k', amount: 2000, courseExpected: 6000, status: 'pending', bookingType: 'new_booking', transactionId: 'MC-WAIT' });
  assert.equal(waiting.status, 200, waiting.text);
  ({ id: pendingId } = await idOf('MC-WAIT'));
  // 4. 500 of the booking is refunded, out of the same box.
  await pool.query(`INSERT INTO refund_requests (id, tenant_id, subscriber_id, payment_id, amount, currency, status, branch_id) VALUES ('rr-mc-1', ?, 'sub-mc-a', ?, 500, 'EGP', 'PENDING', 'branch-online-egypt')`, [T, bookingId]);
  const refunded = await app.call('PUT', '/api/admin/finance/refunds/rr-mc-1', { session: admin, body: { status: 'APPROVED', box: BOX, force: true, forceReason: 'اختبار السلسلة' } });
  assert.equal(refunded.status, 200, refunded.text);
  // The refund row is a payment row of the same client and course: dated before the booking it must still never be the client's first payment, nor a booking.
  await pool.query('UPDATE payments SET created_at = created_at - INTERVAL 1 MINUTE WHERE tenant_id=? AND refund_of_payment_id=?', [T, bookingId]);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const monthRange = () => `from=${month}-01&to=${today}`;

test('the four payments are where they belong: two confirmed, one waiting, one refund row on the seller', { skip }, async () => {
  const [rows] = await pool.query('SELECT id, amount, status, staff_id, subscriber_id FROM payments WHERE tenant_id=? AND deleted_at IS NULL ORDER BY amount', [T]);
  const byId = new Map(rows.map(row => [row.id, row]));
  assert.equal(byId.get(bookingId).status, 'paid');
  assert.equal(byId.get(bookingId).staff_id, 'st-mc-sales');
  assert.equal(byId.get(instalmentId).status, 'paid');
  assert.equal(byId.get(instalmentId).staff_id, 'st-mc-coll');
  assert.equal(byId.get(pendingId).status, 'pending');
  const refund = rows.find(row => Number(row.amount) < 0);
  assert.equal(Number(refund.amount), -500);
  assert.equal(refund.staff_id, 'st-mc-sales', 'the refund comes off the rep who booked it');
});

test('the box, the revenue reading and the cockpit agree: 1,500 + 1,000 − 500 = 2,000; the waiting 2,000 is in none of them', { skip }, async () => {
  const { currentBalances } = require('../../lib/boxBalances');
  // The institute's one cash box (the catalogue names «كاش» by its listed name): every payment and the refund went through it.
  const boxes = [...(await currentBalances(pool, { tenantId: T }))];
  assert.equal(boxes.length, 1, JSON.stringify(boxes));
  const box = boxes[0][1].balance;
  assert.equal(Number(box), 2000);
  const { collectedMoney } = require('../../lib/collectedMoney');
  const { cairoDayStartUtc, addDaysToDateOnly } = require('../../lib/dates');
  const money = await collectedMoney(pool, { tenantId: T, start: cairoDayStartUtc(`${month}-01`), end: cairoDayStartUtc(addDaysToDateOnly(today, 1)) });
  assert.deepEqual([money.collected, money.refunds, money.net], [2500, 500, 2000]);
  assert.equal(money.net, Number(box), 'what came in this month is what the box holds');
});

test('the seller\'s «مدفوعاتي»: his booking, his waiting payment and the refund on him — never the instalment collection took', { skip }, async () => {
  const page = await app.call('GET', `/api/staff/payments?${monthRange()}&weights=1&summary=1&limit=100`, { session: seller });
  assert.equal(page.status, 200, page.text);
  const ids = page.body.rows.map(row => row.id);
  assert.ok(ids.includes(bookingId) && ids.includes(pendingId));
  assert.ok(!ids.includes(instalmentId), 'the instalment is the collection desk\'s');
  assert.equal(page.body.totals.collectedEgp, 1000, '1,500 booked − 500 refunded');
  assert.equal(page.body.totals.pending, 1);
  assert.equal(page.body.totals.pendingEgp, 2000);
  assert.equal(page.body.totals.bookings, 1);
  assert.equal(page.body.summary.month, 1000, 'the month card says the same');
  assert.equal(page.body.summary.pendingSum, 2000);
});

test('the seller\'s target card, the KPI board and the month\'s bonus count the same one booking; the waiting one is «not counted yet»', { skip }, async () => {
  const target = await app.call('GET', '/api/staff/my-target', { session: seller });
  assert.equal(target.status, 200, target.text);
  assert.equal(target.body.unit, 'bookings');
  assert.equal(target.body.current.achieved, 1);
  assert.equal(target.body.notCounted.waiting, 1, 'the 2,000 still with the accounts desk');
  const { computeMonthlyBonuses } = require('../../lib/monthlyBonuses');
  const bonus = await computeMonthlyBonuses(pool, { tenantId: T, year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) });
  const rep = bonus.employees.find(row => row.staffId === 'st-mc-sales');
  assert.equal(rep.ladder.bookings, 1, 'the bonus counts the one booking the target shows');
  assert.deepEqual(rep.bookings.map(row => row.paymentId), [bookingId], 'the instalment is no booking');
  const { buildStaffTargetBoard } = require('../../lib/staffTargetBoard');
  const board = await buildStaffTargetBoard(T, { month, onlyStaffId: 'st-mc-sales' }, pool);
  assert.equal(board.rows?.[0]?.extras?.revenue, 1000, 'the KPI board\'s revenue is his «مدفوعاتي» money');
  // 19 Dec 2026: the HR board measures him as his bonus does — the same bookings, the plan's first target each round, and what the plan pays.
  const row = board.rows[0];
  assert.equal(row.metric.key, 'plan_bookings');
  assert.equal(row.actual, rep.ladder.bookings);
  assert.equal(row.target, rep.ladder.firstTarget * rep.ladder.rounds.length);
  assert.equal(row.bonus, Math.round(rep.total));
});

test('the collection desk: the instalment is on its page, its KPI revenue, its target and its bonus', { skip }, async () => {
  const page = await app.call('GET', `/api/staff/payments?${monthRange()}&weights=1&summary=1&limit=100`, { session: collector });
  assert.equal(page.status, 200, page.text);
  assert.ok(page.body.rows.some(row => row.id === instalmentId));
  const target = await app.call('GET', '/api/staff/my-target', { session: collector });
  assert.equal(target.status, 200, target.text);
  assert.equal(target.body.unit, 'egp');
  assert.equal(target.body.current.achieved, 1000);
  const { computeMonthlyBonuses } = require('../../lib/monthlyBonuses');
  const bonus = await computeMonthlyBonuses(pool, { tenantId: T, year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) });
  const desk = bonus.employees.find(row => row.staffId === 'st-mc-coll');
  assert.equal(desk.collection.collected, 1000);
  assert.equal(desk.collection.amount, 50, 'its first level is reached');
  const { buildStaffTargetBoard } = require('../../lib/staffTargetBoard');
  const board = await buildStaffTargetBoard(T, { month, onlyStaffId: 'st-mc-coll' }, pool);
  assert.equal(board.rows?.[0]?.extras?.revenue, 1000);
  // The HR board reads the money it recorded against its first level, and pays what the bonus pays (19 Dec 2026).
  assert.deepEqual([board.rows[0].metric.key, board.rows[0].actual, board.rows[0].target, board.rows[0].bonus], ['plan_collected', 1000, 500, Math.round(desk.total)]);
});

test('the client\'s money and the instalment plan agree: 6,000 − 1,500 − 1,000 + 500 refunded = 4,000 left, all of it on the plan', { skip }, async () => {
  const { clientMoney } = require('../../lib/clientMoney');
  const money = await clientMoney(pool, { tenantId: T, subscriberId: 'sub-mc-a' });
  const line = money.items.find(item => item.item === 'co-mc-6k');
  assert.equal(line.remaining, 4000);
  const [plans] = await pool.query("SELECT installment_amounts, paid_amounts FROM installment_plans WHERE tenant_id=? AND subscriber_id='sub-mc-a' AND status='active'", [T]);
  assert.equal(plans.length, 1, 'the booking made the plan');
  const list = value => (Array.isArray(value) ? value : JSON.parse(value || '[]'));
  const open = list(plans[0].installment_amounts).reduce((sum, amount, index) => sum + Number(amount) - Number(list(plans[0].paid_amounts)[index] || 0), 0);
  assert.equal(Math.round(open), 4000);
});

// The owner, 10 Dec 2026 (second ruling): «اي حجز جديد يترفع باسم السيلز بتاعه حتي لو اللي رفعه فرع الدقي» — a new booking is the client's rep's whoever typed it.
test('a new booking the administration records on the seller\'s client is his: on his target and in his month\'s bonus, never the collection officer\'s', { skip }, async () => {
  await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, assigned_sales_id, assigned_cs_id, created_at)
     VALUES ('sub-mc-c', ?, 'عميل sub-mc-c', '01055590003', 'sub-mc-c@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, 'st-mc-sales', 'st-mc-coll', UTC_TIMESTAMP())`, [T]);
  const typed = await record(admin, 'sub-mc-c', { courseId: 'co-mc-6k', amount: 2000, courseExpected: 6000, status: 'paid', bookingType: 'new_booking', transactionId: 'MC-ADMIN' });
  assert.equal(typed.status, 200, typed.text);
  const { id, status } = await idOf('MC-ADMIN');
  if (status !== 'paid') assert.equal((await app.call('PATCH', `/api/admin/payments/${id}/status`, { session: admin, body: { status: 'paid' } })).status, 200);
  const { computeMonthlyBonuses } = require('../../lib/monthlyBonuses');
  const bonus = await computeMonthlyBonuses(pool, { tenantId: T, year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) });
  const rep = bonus.employees.find(row => row.staffId === 'st-mc-sales');
  assert.deepEqual(rep.bookings.map(row => row.paymentId).sort(), [bookingId, id].sort(), 'the booking he recorded and the one typed for his client');
  const officer = bonus.employees.find(row => row.staffId === 'st-mc-coll');
  assert.ok(!(officer?.bookings || []).some(row => row.paymentId === id), 'a new booking is never the collection officer\'s');
  const target = await app.call('GET', '/api/staff/my-target', { session: seller });
  assert.equal(target.body.current.achieved, rep.ladder.bookings, 'the target card and the bonus agree');
});
