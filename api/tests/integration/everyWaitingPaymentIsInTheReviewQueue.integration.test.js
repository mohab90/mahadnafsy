'use strict';
// Seed rows stand for data already in the database: they go in as they are, with the table links unchecked (migration 492 keys new writes only).
/**
 * 14 Nov 2026, «في الطلبات والمدفوعات دفعات كتير بتظهر إنها منتظرة التأكيد وللأسف مش ظاهرة أصلًا في قيد المراجعة»: whatever route created a payment that is waiting,
 * every screen that counts it as waiting lists it, for every role that reviews: the Orders & payments «قيد المراجعة» tab, the payment review list, and — for a
 * collection officer's new client — the queue of requests. A matrix of the ways a waiting payment is born × the roles that look. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-waiting-it';
const COURSE = 'co-wq-1';
let pool; let app; const who = {}; const born = {};
let n = 0;

const one = async (sql, params) => (await pool.query(sql, params))[0][0];
const book = (session, subscriber, payment) => app.call('POST', '/api/admin/subscriber-payments', {
  session,
  body: { subscriber_id: subscriber, payment: { amount: 700 + (++n), currency: 'EGP', paymentType: 'COURSE', courseId: COURSE, note: `n${n}`, status: 'paid', paymentMethod: 'انستا باي', transactionId: `TX-WQ-${n}`, ...payment } },
});
const reviewTab = async session => {
  const rows = [];
  for (let page = 0; page < 10; page += 1) {
    const res = await app.call('GET', `/api/admin/orders/page?tab=review&pageSize=100&page=${page}`, { session });
    assert.equal(res.status, 200, res.text);
    rows.push(...res.body.rows);
    if (res.body.rows.length < 100) break;
  }
  return rows.map(row => String(row.id));
};
const reviewList = async session => {
  const res = await app.call('GET', '/api/admin/payments/review?status=pending&limit=200', { session });
  assert.equal(res.status, 200, res.text);
  return res.body.rows.map(row => String(row.id));
};

const ROLES = [['accountant', 'ACCOUNTANT', null], ['support', 'SUPPORT', null], ['admin', 'ADMIN', null], ['manager', 'MANAGER', null],
  ['dokki', 'DAQQI_MANAGER', 'branch-daqqi'], ['rep', 'SALES', null], ['collection', 'COLLECTION', null]];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  // Every certificate has its price (13 Dec 2026, the owner: «كل الشهادات مسعره»): a payment on one with none is refused.
  await pool.query("REPLACE INTO tenant_settings (id, tenant_id, section, config_json) VALUES (UUID(), ?, 'content', ?)", [T, JSON.stringify({ extra_cert_pricing: JSON.stringify({ AIN_SHAMS: { egyptianEGP: 1000 } }) })]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 30000)`, [COURSE, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at, assigned_sales_id, assigned_cs_id) VALUES
       ('sub-wq-dokki', ?, 'عميلة الدقي', '01055500001', 'wq1@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP(), 'st-wq-rep', 'st-wq-collection'),
       ('sub-wq-online', ?, 'عميلة أونلاين', '01055500002', 'wq2@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP(), 'st-wq-rep', 'st-wq-collection'),
       ('sub-wq-gone', ?, 'عميلة اتشالت', '01055500003', 'wq3@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP(), NULL, NULL)`, [T, T, T]);
  app = await startApp(pool);
  for (const [key, role, branchId] of ROLES) who[key] = await signInStaff(pool, app, { tenantId: T, id: `st-wq-${key}`, role, name: key, branchId });

  // The ways a waiting payment is born.
  born.dokkiManual = (await book(who.dokki, 'sub-wq-dokki', { branch: 'DAQQI' })).body.id;
  born.accountantManual = (await book(who.accountant, 'sub-wq-online', {})).body.id;
  // The admin's own transfer is confirmed as recorded (the owner's powers act alone, 17 Dec 2026): it waits for nobody, checked below.
  const adminOwn = (await book(who.admin, 'sub-wq-online', { paymentMethod: 'تحويل بنكي' })).body.id;
  assert.equal((await one('SELECT status FROM payments WHERE id=?', [adminOwn])).status, 'paid', 'the admin\'s transfer is confirmed as entered');
  born.repManual = (await book(who.rep, 'sub-wq-online', { paymentMethod: 'فودافون كاش 2020' })).body.id;
  const instalment = await book(who.dokki, 'sub-wq-dokki', { isInstallment: true, courseExpected: 30000, branch: 'DAQQI' });
  assert.equal(instalment.status, 200, instalment.text);
  born.instalment = instalment.body.id;
  born.certificate = (await book(who.dokki, 'sub-wq-dokki', { paymentType: 'CERTIFICATE', courseId: COURSE, nameEn: 'Dina Samir Adel', courseStartDate: '2026-08-01', courseEndDate: '2026-10-01', certType: 'AIN_SHAMS', branch: 'DAQQI' })).body.id;
  born.cashByRep = (await book(who.rep, 'sub-wq-online', { paymentMethod: 'كاش' })).body.id;
  born.noMethodPending = (await book(who.admin, 'sub-wq-online', { status: 'pending', paymentMethod: undefined })).body.id;
  // A desk order (the orders table), and a payment with a subscriber who was later removed from the client list.
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, course_id, branch_id, created_at)
     VALUES ('ord-wq-1', ?, 'COURSE', ?, 'كورس', 1500, 'EGP', 'instapay', 'عميلة', 'PENDING', 'sub-wq-online', ?, 'branch-online-egypt', UTC_TIMESTAMP())`, [T, COURSE, COURSE]);
  // A site order is waiting for review once the client sent something for it — here its receipt (lib/waitingReview.js, 17 Dec 2026); one that only
  // opened the payment page (ord-wq-2: a card declined, a page closed) is on no desk.
  await pool.query(`INSERT INTO payment_proofs (id, tenant_id, order_id, subscriber_id, item_type, amount, currency, payment_method, status, submitted_at)
                    VALUES ('pp-wq-0', ?, 'ord-wq-1', 'sub-wq-online', 'course', 1500, 'EGP', 'instapay', 'PENDING', NOW())`, [T]);
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, course_id, branch_id, created_at)
     VALUES ('ord-wq-2', ?, 'COURSE', ?, 'كورس', 900, 'EGP', 'paymob', 'عميلة', 'PENDING', 'sub-wq-online', ?, 'branch-online-egypt', UTC_TIMESTAMP())`, [T, COURSE, COURSE]);
  born.deskOrder = 'ord-wq-1';
  // An order an employee made on the dashboard, no receipt yet: it waits for review on its own.
  await pool.query(
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, course_id, branch_id, staff_id, staff_name, created_at)
     VALUES ('ord-wq-3', ?, 'COURSE', ?, 'كورس', 700, 'EGP', 'MANUAL', 'عميلة', 'PENDING', 'sub-wq-online', ?, 'branch-online-egypt', 'st-wq-rep', 'rep', UTC_TIMESTAMP())`, [T, COURSE, COURSE]);
  born.staffOrder = 'ord-wq-3';
  born.removedClient = (await book(who.accountant, 'sub-wq-gone', { paymentMethod: 'انستا باي' })).body.id;
  await pool.query("UPDATE subscribers SET deleted_at=NOW() WHERE id='sub-wq-gone'");
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('every way a waiting payment is born leaves it waiting, with money booked nowhere', { skip }, async () => {
  for (const [way, id] of Object.entries(born)) {
    assert.ok(id, `${way} was created`);
    if (way === 'deskOrder' || way === 'staffOrder') { assert.equal(String((await one('SELECT status FROM orders WHERE id=?', [id])).status).toLowerCase(), 'pending'); continue; }
    const row = await one('SELECT status FROM payments WHERE id=?', [id]);
    assert.equal(row.status, 'pending', way);
  }
});

test('the accountant, customer service, the admin and the manager each see every waiting payment in «قيد المراجعة» and in the review list', { skip }, async () => {
  for (const key of ['accountant', 'support', 'admin', 'manager']) {
    const tab = await reviewTab(who[key]);
    const list = await reviewList(who[key]);
    for (const [way, id] of Object.entries(born)) {
      assert.ok(tab.includes(id), `${key}: ${way} is in the Orders & payments review tab`);
      if (way !== 'deskOrder' && way !== 'staffOrder') assert.ok(list.includes(id), `${key}: ${way} is in the payment review list`);
    }
  }
});

test('the Dokki manager is not given the waiting queue (22 Nov 2026): the list holds only the desk boxes, none of them waiting here', { skip }, async () => {
  const list = await reviewList(who.dokki);
  for (const way of ['dokkiManual', 'instalment', 'certificate']) assert.equal(list.includes(born[way]), false, `${way} is not in his list`);
});

test('a collection officer sees the waiting payments of the clients they hold, as the same rows in both lists', { skip }, async () => {
  for (const key of ['collection']) {
    const tab = await reviewTab(who[key]);
    const list = await reviewList(who[key]);
    for (const way of ['dokkiManual', 'instalment', 'certificate', 'repManual', 'cashByRep', 'noMethodPending']) {
      assert.ok(tab.includes(born[way]), `${key}: ${way} is in the tab`);
      assert.ok(list.includes(born[way]), `${key}: ${way} is in the list`);
    }
  }
});

test('the counters that say «waiting» agree with what the review tab lists', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/orders/page?tab=review&pageSize=100', { session: who.accountant });
  const listed = res.body.counts.review;
  assert.equal(res.body.stats.pending, listed, 'the head figure and the tab are one number');
  const cockpit = await app.call('GET', '/api/admin/finance/cockpit', { session: who.accountant });
  if (cockpit.status === 200 && cockpit.body?.alerts) {
    assert.equal(cockpit.body.alerts.pendingReviews, Number((await one(`SELECT (SELECT COUNT(*) FROM payments WHERE tenant_id=? AND status='pending' AND deleted_at IS NULL AND amount > 0) + (SELECT COUNT(*) FROM subscriber_requests WHERE tenant_id=? AND status='pending') + (SELECT COUNT(*) FROM orders o WHERE o.tenant_id=? AND ${require('../../lib/waitingReview').WAITING_ORDER_SQL('o')}) AS c`, [T, T, T])).c),
      'the finance alert counts what can be reviewed — the new clients waiting too (R4)');
  }
});

test('customer service sees and decides a collection officer\'s new client', { skip }, async () => {
  const draft = await app.call('POST', '/api/admin/subscriber-payments', {
    session: who.collection,
    body: { subscriber: { name: 'عميلة جديدة من التحصيل', phone: '01055500777', branch: 'ONLINE_EGYPT' }, payment: { amount: 1234, currency: 'EGP', paymentType: 'COURSE', courseId: COURSE, paymentMethod: 'انستا باي', transactionId: 'TX-WQ-DRAFT', status: 'paid' } },
  });
  assert.equal(draft.status, 202, draft.text);
  for (const key of ['support', 'accountant', 'admin']) {
    const queue = await app.call('GET', '/api/admin/subscriber-requests?status=pending', { session: who[key] });
    assert.equal(queue.status, 200, `${key}: ${queue.text}`);
    assert.ok(queue.body.some(request => request.id === draft.body.requestId || request.requestId === draft.body.requestId), `${key} sees the request`);
  }
  // 6 Dec 2026, R4: the booking waiting was in no «مستنية مراجعة» but the tab's own rows. Every count of it now holds it.
  const { waitingReview } = require('../../lib/waitingReview');
  const total = (await waitingReview(pool, { tenantId: T })).total;
  const cockpit = await app.call('GET', '/api/admin/finance/cockpit', { session: who.accountant });
  assert.equal(cockpit.body.alerts.pendingReviews, total, 'the accounts summary says the board number');
  const finance = await require('../../lib/managementHub').buildSection('finance', { tenantId: T, query: {} });
  assert.equal(finance.waiting.requests, 1, 'the management money section names the new client waiting');
  // L15: the ledger's cash (1100) is beside the boxes' total, from the same entries the chart of accounts reads.
  const [[cash]] = await pool.query("SELECT COALESCE(SUM(l.debit - l.credit), 0) AS egp FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id AND l.account_code = '1100' WHERE e.tenant_id = ?", [T]);
  assert.equal(finance.boxes.ledgerCashEgp, Math.round(Number(cash.egp)), 'the board names the cash of the ledger beside the boxes');
  const team = await require('../../lib/teamReports').buildOnlineTeamReport({ tenantId: T, from: '2026-01-01', to: '2099-12-31', today: '2026-12-06' }, pool);
  assert.equal(team.rows.find(row => row.id === 'st-wq-collection')?.pendingReview >= 1, true, 'the officer row counts the client they sent');
});

test('the audit tool finds what waits in no review list, by cause, and never writes', { skip }, async () => {
  const { queries, summarize } = require('../../tools/pending-not-in-review-audit.cjs');
  const { assertReadOnly } = require('../../tools/orphan-row-audit.cjs');
  await pool.query(
    `INSERT INTO payments (id, subscriber_id, amount, currency, payment_type, payment_method, date, status, tenant_id, branch_id, source)
     VALUES ('pay-wq-stub', 'sub-wq-gone', 0, 'EGP', 'OTHER', 'historical', UTC_TIMESTAMP(), 'pending', ?, 'branch-other', 'reconciliation_stub')`, [T]);
  await pool.query(
    `SET STATEMENT foreign_key_checks=0 FOR INSERT INTO payment_proofs (id, tenant_id, order_id, subscriber_id, item_type, amount, currency, payment_method, status, branch_id)
     VALUES ('pp-wq-1', ?, 'ord-wq-gone', 'sub-wq-dokki', 'course', 100, 'EGP', 'instapay', 'PENDING', 'branch-daqqi')`, [T]);
  const found = {};
  for (const [cause, { sql, params }] of Object.entries(queries(T, 50))) found[cause] = (await pool.query(assertReadOnly(sql), params))[0];
  assert.deepEqual(found.zero_amount.map(row => row.payment_id), ['pay-wq-stub'], 'a stub is waiting and listed nowhere');
  assert.deepEqual(found.proof_order_not_pending.map(row => row.proof_id), ['pp-wq-1'], 'a receipt whose order is gone');
  assert.equal(found.client_removed.some(row => row.payment_id === born.removedClient), true, 'a client who was removed');
  assert.equal(found.no_method.some(row => row.payment_id === born.noMethodPending), true, 'a payment with no box');
  assert.equal(summarize(found).zero_amount, 1);
  const cockpit = await app.call('GET', '/api/admin/finance/cockpit', { session: who.accountant });
  assert.equal(cockpit.status, 200, cockpit.text);
  assert.equal(cockpit.body.alerts.pendingReviews, Number((await one(`SELECT (SELECT COUNT(*) FROM payments WHERE tenant_id=? AND status='pending' AND deleted_at IS NULL AND amount > 0) + (SELECT COUNT(*) FROM subscriber_requests WHERE tenant_id=? AND status='pending') + (SELECT COUNT(*) FROM orders o WHERE o.tenant_id=? AND ${require('../../lib/waitingReview').WAITING_ORDER_SQL('o')}) AS c`, [T, T, T])).c),
    'the alert counts what can be reviewed, not the stubs');
});
