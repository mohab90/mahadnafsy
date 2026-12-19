'use strict';
/**
 * What the 2 Dec 2026 live test found after the money guards (moneyGuardsOfTheSecondOfDecember), each over HTTP on a real MariaDB.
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

const T = 'tenant-fixall-it';
let pool; let app; let admin; let accountant; let support; let manager;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-fa-1', ?, 'عميل الاسترداد', '01099990011', 'fa1@mahad-it.com', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-admin', role: 'ADMIN', name: 'الأدمن' });
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-acc', role: 'ACCOUNTANT', name: 'المحاسب' });
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-support', role: 'SUPPORT', name: 'خدمة العملاء' });
  manager = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-mgr', role: 'MANAGER', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

// A3 — live: 300 asked on a 300 payment of which 60 had gone back; only the approval refused it.
test('a refund request above what is still refundable on the payment is refused when it is opened', { skip }, async () => {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-fa-300', ?, 'sub-fa-1', 300, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt'),
            ('pay-fa-ref', ?, 'sub-fa-1', -60, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T, T]);
  await pool.query("UPDATE payments SET source='refund', note='استرداد جزئي من دفعة pay-fa-300', refund_of_payment_id='pay-fa-300' WHERE id='pay-fa-ref'");
  const ask = amount => app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: support, body: { subscriber_id: 'sub-fa-1', payment_id: 'pay-fa-300', amount, currency: 'EGP', reason: 'العميل طلب' },
  });
  const tooMuch = await ask(300);
  assert.equal(tooMuch.status, 409, tooMuch.text);
  assert.match(tooMuch.body.error, /\(240\)/);
  assert.match(tooMuch.body.error, /اتسترد 60 من 300/);
  const fits = await ask(240);
  assert.equal(fits.status, 200, fits.text);
});

// A4 — live: the same columns held 1017277668 and 01110436757. One shape from every writer, and an owner tool for the rows before.
test('a number from the website form is kept in the one shape; the tool brings the old rows to it and leaves a clash alone', { skip }, async () => {
  const typed = await app.call('POST', '/api/leads-public', { body: { name: 'زائرة الموقع', phone: '01110436757', branch: 'ONLINE_EGYPT' } });
  assert.equal(typed.status, 200, typed.text);
  const [[kept]] = await pool.query("SELECT phone FROM leads WHERE name='زائرة الموقع' ORDER BY created_at DESC LIMIT 1");
  assert.equal(kept.phone, '1110436757');

  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status) VALUES
       ('ld-ph-zero', ?, 'بصفر', '01017277660', 'x', 'new'), ('ld-ph-plus', ?, 'بكود', '+20 102 727 7661', 'x', 'new'),
       ('ld-ph-clash-a', ?, 'أ', '01027277662', 'x', 'new'), ('ld-ph-clash-b', ?, 'ب', '1027277662', 'x', 'new'),
       ('ld-ph-word', ?, 'كلام', 'مفيش', 'x', 'new')`, [T, T, T, T, T]);
  const { planPhoneFormat, applyPhoneFormat } = require('../../tools/one-phone-format.cjs');
  const { changes, clashes } = await planPhoneFormat(pool, T);
  const byId = Object.fromEntries(changes.map(change => [change.id, change.to]));
  assert.equal(byId['ld-ph-zero'], '1017277660');
  assert.equal(byId['ld-ph-plus'], '1027277661');
  assert.equal(byId['ld-ph-word'], undefined, 'what is not a number is left');
  assert.deepEqual(clashes.map(clash => clash.id), ['ld-ph-clash-a'], 'two leads, one number: shown, not merged');
  assert.equal(await applyPhoneFormat(pool, T, changes), changes.length);
  const [rows] = await pool.query("SELECT id, phone FROM leads WHERE tenant_id=? AND id LIKE 'ld-ph-%' ORDER BY id", [T]);
  assert.deepEqual(Object.fromEntries(rows.map(row => [row.id, row.phone])), {
    'ld-ph-clash-a': '01027277662', 'ld-ph-clash-b': '1027277662', 'ld-ph-plus': '1027277661', 'ld-ph-word': 'مفيش', 'ld-ph-zero': '1017277660',
  });
  assert.deepEqual((await planPhoneFormat(pool, T)).changes, [], 'run again, nothing is left to do');
});

// A5 — live: a lead was added with no name, and one with markup in it.
test('a lead needs a name, a name keeps no markup, and a receipt prints a stored name as text', { skip }, async () => {
  const add = name => app.call('POST', '/api/admin/leads', { session: admin, body: { name, phone: '01012340001', source: 'يدوي', branch: 'ONLINE_EGYPT' } });
  for (const empty of ['', '   ', '<script>alert(1)</script>']) {
    const refused = await add(empty);
    assert.equal(refused.status, 400, `${JSON.stringify(empty)}: ${refused.text}`);
    assert.equal(refused.body.code, 'LEAD_NAME_REQUIRED');
  }
  const kept = await add('<b>سارة</b> <img src=x onerror=alert(1)>أحمد');
  assert.equal(kept.status, 200, kept.text);
  const [[lead]] = await pool.query('SELECT name FROM leads WHERE tenant_id=? AND phone=?', [T, '1012340001']);
  assert.equal(lead.name, 'سارة أحمد');

  // A name that reached the table before is printed as text on the receipt.
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at)
     VALUES ('sub-fa-html', ?, '<img src=x onerror=alert(1)>', '1012340002', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-fa-html', ?, 'sub-fa-html', 100, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  const receipt = await app.call('GET', '/api/admin/payments/pay-fa-html/receipt', { session: admin });
  assert.equal(receipt.status, 200);
  assert.ok(receipt.text.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!receipt.text.includes('<img src=x'));
});

// B1 — live: a client booked on another course, and an online client whose only payment was rejected, were both seated in a Dokki round.
test('a Dokki round seats only a client holding its course, with money behind it, from its branch', { skip }, async () => {
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-fa-r', ?, 'كورس الروند', '', '', '', '', 'GENERAL', 'RECORDED', 3000), ('co-fa-o', ?, 'كورس تاني', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [T, T]);
  await pool.query(
    `INSERT INTO daqqi_rounds (id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, tenant_id, branch, room)
     VALUES ('dr-fa-1', '9401', 'co-fa-r', 'م', '', 'الأحد', '2099-09-06 18:00:00', 'EVENING', 'ACTIVE', ?, 'DAQQI', 'قاعة 1')`, [T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES
       ('sub-fa-other', ?, 'كورس تاني', '1012340101', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP()),
       ('sub-fa-rej', ?, 'دفعة مرفوضة', '1012340102', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP()),
       ('sub-fa-online', ?, 'أونلاين دافع', '1012340103', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP()),
       ('sub-fa-ok', ?, 'دقي دافع', '1012340104', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`, [T, T, T, T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id) VALUES
       ('pay-fa-s1', ?, 'sub-fa-other', 'co-fa-o', 500, 'EGP', 'COURSE', 'كاش', 'paid', CURDATE(), 'DAQQI', 'branch-daqqi'),
       ('pay-fa-s2', ?, 'sub-fa-rej', 'co-fa-r', 500, 'EGP', 'COURSE', 'كاش', 'failed', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-fa-s3', ?, 'sub-fa-online', 'co-fa-r', 500, 'EGP', 'COURSE', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-fa-s4', ?, 'sub-fa-ok', 'co-fa-r', 500, 'EGP', 'COURSE', 'كاش', 'pending', CURDATE(), 'DAQQI', 'branch-daqqi')`, [T, T, T, T]);
  const seat = subscriberId => app.call('POST', '/api/admin/daqqi-rounds/dr-fa-1/attendees', { session: admin, body: { subscriberId } });
  for (const [id, words] of [['sub-fa-other', /مش حاجز كورس الروند «كورس الروند»/], ['sub-fa-rej', /دفعته اترفضت/], ['sub-fa-online', /مش فرع الدقي|مش الدقي/]]) {
    const refused = await seat(id);
    assert.equal(refused.status, 409, `${id}: ${refused.text}`);
    assert.equal(refused.body.code, 'SEAT_REFUSED');
    assert.match(refused.body.error, words);
  }
  const seated = await seat('sub-fa-ok');
  assert.equal(seated.status, 200, seated.text);
  const [rows] = await pool.query("SELECT subscriber_id FROM daqqi_attendees WHERE tenant_id=? AND round_id='dr-fa-1'", [T]);
  assert.deepEqual(rows.map(row => row.subscriber_id), ['sub-fa-ok'], 'a booking waiting for review is a seat; the rest are not');
});

// B2 — live: a payment dated 2019-01-01 was taken.
test('a payment is not dated years back, and more than 30 days back only by the accounts or the administration', { skip }, async () => {
  const { cairoToday, addDaysToDateOnly } = require('../../lib/dates');
  const book = (session, date, n) => app.call('POST', '/api/admin/subscriber-payments', {
    session, body: { subscriber_id: 'sub-fa-1', payment: { amount: 10, currency: 'EGP', paymentType: 'other', note: 'رسوم إدارية', paymentMethod: 'كاش', date, transactionId: `TX-FA-DATE-${n}` } },
  });
  const old = await book(admin, '2019-01-01', 1);
  assert.equal(old.status, 400, old.text);
  assert.equal(old.body.code, 'PAYMENT_DATE_TOO_OLD');
  const sixtyBack = addDaysToDateOnly(cairoToday(), -60);
  const desk = await book(support, sixtyBack, 2);
  assert.equal(desk.status, 400, desk.text);
  assert.equal(desk.body.code, 'PAYMENT_DATE_NEEDS_ACCOUNTS');
  const accounts = await book(accountant, sixtyBack, 3);
  assert.notEqual(accounts.body?.code, 'PAYMENT_DATE_NEEDS_ACCOUNTS', accounts.text);
  const ahead = await book(admin, addDaysToDateOnly(cairoToday(), 1), 4);
  assert.equal(ahead.body.code, 'PAYMENT_DATE_IN_FUTURE');
});

// B3, B4 — live: a 9,000,000 salary structure created and approved by one person in seconds; a 900,000 advance (150 times the salary) approved; an approved
// advance not paid out could never be called off.
test('a salary has a ceiling and a second approver; an advance is held to a month\'s salary, a large one to four eyes, and an approved one can be cancelled', { skip }, async () => {
  const admin2 = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-admin2', role: 'ADMIN', name: 'أدمن تاني' });
  const { cairoToday } = require('../../lib/dates');
  const structure = base => app.call('POST', '/api/admin/hr/salary', { session: admin, body: { staff_id: 'st-fa-support', base_salary: base, effective_from: cairoToday() } });
  const huge = await structure(9000000);
  assert.equal(huge.status, 400, huge.text);
  assert.equal(huge.body.code, 'SALARY_ABOVE_CEILING');
  const fair = await structure(8000);
  assert.equal(fair.status, 200, fair.text);
  const self = await app.call('PUT', `/api/admin/hr/salary/${fair.body.id}/status`, { session: admin, body: { status: 'APPROVED' } });
  assert.equal(self.status, 409, self.text);
  assert.equal(self.body.code, 'SALARY_SOD');
  const other = await app.call('PUT', `/api/admin/hr/salary/${fair.body.id}/status`, { session: admin2, body: { status: 'APPROVED' } });
  assert.equal(other.status, 200, other.text);

  const raise = amount => app.call('POST', '/api/admin/hr/advances', { session: admin, body: { staff_id: 'st-fa-support', amount, currency: 'EGP', reason: 'سلفة', deduct_month: 1, deduct_year: 2027 } });
  const tooMuch = await raise(900000);
  assert.equal(tooMuch.status, 400, tooMuch.text);
  assert.equal(tooMuch.body.code, 'ADVANCE_ABOVE_CEILING');
  const large = await raise(6000);
  assert.equal(large.status, 200, large.text);
  const decide = (session, status) => app.call('PUT', `/api/admin/hr/advances/${large.body.id}/status`, { session, body: { status } });
  // 10 Dec 2026, the owner: «انا الادمن او وليد لازم ميظهرش الخطا دا ابدا» — the owner's powers approve a large advance they raised.
  const own = await decide(admin, 'APPROVED');
  assert.equal(own.status, 200, own.text);
  const cancelled = await decide(admin2, 'CANCELLED');
  assert.equal(cancelled.status, 200, cancelled.text);
  const [[row]] = await pool.query('SELECT status, approved_by FROM salary_advances WHERE id=?', [large.body.id]);
  assert.deepEqual([row.status, row.approved_by], ['CANCELLED', 'st-fa-admin'], 'who approved it is kept');
  assert.equal((await decide(admin2, 'APPROVED')).status, 409, 'a cancelled advance stays cancelled');
});

// B5 — live: one person opened a refund request and approved it.
test('whoever opened a refund request does not approve it; someone else does', { skip }, async () => {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-fa-sod', ?, 'sub-fa-1', 500, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  const opened = await app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: manager, body: { subscriber_id: 'sub-fa-1', payment_id: 'pay-fa-sod', amount: 100, currency: 'EGP', reason: 'طلب' },
  });
  assert.equal(opened.status, 200, opened.text);
  const accountantTries = await app.call('PUT', `/api/admin/finance/refunds/${opened.body.id}`, { session: accountant, body: { status: 'APPROVED', box: 'كاش' } });
  assert.equal(accountantTries.status, 403, accountantTries.text);
  assert.equal(accountantTries.body.code, 'ADMINISTRATION_ONLY', 'only the administration decides');
  const own = await app.call('PUT', `/api/admin/finance/refunds/${opened.body.id}`, { session: manager, body: { status: 'APPROVED', box: 'كاش' } });
  assert.equal(own.status, 403, own.text);
  assert.equal(own.body.code, 'REFUND_SELF_APPROVAL');
  const other = await app.call('PUT', `/api/admin/finance/refunds/${opened.body.id}`, { session: admin, body: { status: 'APPROVED', box: 'كاش' } });
  assert.notEqual(other.body?.code, 'REFUND_SELF_APPROVAL', other.text);
});

// B6 — live: attendance was typed for a day still to come.
test('attendance is not recorded for a day that has not come', { skip }, async () => {
  const ahead = await app.call('POST', '/api/admin/hr/attendance', { session: admin, body: { staff_id: 'st-fa-support', date: '2099-03-01', status: 'PRESENT', check_in: '10:00' } });
  assert.equal(ahead.status, 400, ahead.text);
  assert.equal(ahead.body.code, 'ATTENDANCE_DATE_IN_FUTURE');
});

// B7 + C10 — live: a booking waiting for review showed the person twice in «بحث», and rejecting its only payment left a client with nothing next to the lead.
test('a booking under review is one person in the lookup; rejecting its only payment gives the lead back, and a client with other money stays', { skip }, async () => {
  await pool.query(
    `INSERT INTO leads (id, tenant_id, name, phone, source, status) VALUES
       ('ld-fa-b7', ?, 'ليد مرفوض', '1055500071', 'x', 'interested_booking'), ('ld-fa-b7b', ?, 'ليد بفلوس', '1055500072', 'x', 'interested_booking')`, [T, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, lead_id, created_at) VALUES
       ('sub-fa-b7', ?, 'ليد مرفوض', '1055500071', 'ONLINE_EGYPT', 'branch-online-egypt', 0, 'ld-fa-b7', UTC_TIMESTAMP()),
       ('sub-fa-b7b', ?, 'ليد بفلوس', '1055500072', 'ONLINE_EGYPT', 'branch-online-egypt', 1, 'ld-fa-b7b', UTC_TIMESTAMP())`, [T, T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id) VALUES
       ('pay-fa-b7', ?, 'sub-fa-b7', 500, 'EGP', 'OTHER', 'فودافون كاش', 'pending', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-fa-b7b', ?, 'sub-fa-b7b', 500, 'EGP', 'OTHER', 'فودافون كاش', 'pending', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-fa-b7c', ?, 'sub-fa-b7b', 200, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T, T, T]);
  const lookup = async phone => (await app.call('GET', `/api/admin/client-lookup?q=${phone}`, { session: admin })).body.rows.map(row => `${row.kind}:${row.id}`);
  assert.deepEqual(await lookup('01055500071'), ['subscriber:sub-fa-b7'], 'under review: the client, not the client and its lead');

  const reject = id => app.call('PATCH', `/api/admin/payments/${id}/status`, { session: admin, body: { status: 'failed', reviewNote: 'التحويل موصلش' } });
  const first = await reject('pay-fa-b7');
  assert.equal(first.status, 200, first.text);
  assert.equal(first.body.backToLead?.leadId, 'ld-fa-b7');
  assert.deepEqual(await lookup('01055500071'), ['lead:ld-fa-b7'], 'rejected: the lead is the one record again');
  const [[archived]] = await pool.query("SELECT deleted_at IS NOT NULL AS gone FROM subscribers WHERE id='sub-fa-b7'");
  assert.equal(Number(archived.gone), 1, 'archived, so it can be restored');

  const second = await reject('pay-fa-b7b');
  assert.equal(second.status, 200, second.text);
  assert.equal(second.body.backToLead, undefined, 'a client with other money stays a client');
  assert.deepEqual(await lookup('01055500072'), ['subscriber:sub-fa-b7b']);

  // C157982, 3 Dec: the lead carries its file's code; booking again from the lead brought six 409s (uq_subs_tenant_code). The archived file comes back instead.
  await pool.query("UPDATE subscribers SET client_code='C-FA-B7' WHERE id='sub-fa-b7'");
  await pool.query("UPDATE leads SET client_code='C-FA-B7' WHERE id='ld-fa-b7'");
  const again = await app.call('POST', '/api/admin/subscriber-payments', { session: admin, body: {
    lead_id: 'ld-fa-b7', payment: { amount: 500, currency: 'EGP', paymentType: 'OTHER', note: 'رسوم إدارية', paymentMethod: 'كاش', status: 'paid', date: new Date().toISOString().slice(0, 10), transactionId: 'FA-B7-AGAIN' },
  } });
  assert.equal(again.status, 200, again.text);
  const [files] = await pool.query("SELECT id, deleted_at IS NULL AS live, is_active FROM subscribers WHERE tenant_id=? AND client_code='C-FA-B7'", [T]);
  assert.deepEqual(files.map(row => [row.id, Number(row.live), Number(row.is_active)]), [['sub-fa-b7', 1, 1]], 'the same file, back on the list');
  const [[paid]] = await pool.query("SELECT subscriber_id FROM payments WHERE tenant_id=? AND transaction_id='FA-B7-AGAIN'", [T]);
  assert.equal(paid.subscriber_id, 'sub-fa-b7');
  const [[history]] = await pool.query("SELECT COUNT(*) AS n FROM activity_logs WHERE tenant_id=? AND entity_id='sub-fa-b7' AND action='restored'", [T]);
  assert.equal(Number(history.n), 1, 'its history says it came back');
});

// B8 — live: an approved refund request was soft-deleted.
test('an approved refund request is not deleted; a pending one is', { skip }, async () => {
  await pool.query(
    `INSERT INTO refund_requests (id, tenant_id, subscriber_id, amount, currency, reason, status) VALUES
       ('rf-fa-ok', ?, 'sub-fa-1', 50, 'EGP', 'x', 'APPROVED'), ('rf-fa-wait', ?, 'sub-fa-1', 50, 'EGP', 'x', 'PENDING')`, [T, T]);
  const kept = await app.call('DELETE', '/api/admin/finance/refunds/rf-fa-ok', { session: admin });
  assert.equal(kept.status, 409, kept.text);
  assert.equal(kept.body.code, 'REFUND_APPROVED_KEPT');
  assert.equal((await app.call('DELETE', '/api/admin/finance/refunds/rf-fa-wait', { session: admin })).status, 200);
});

// B10 — live: a pending payment took an income number, and its rejection left a hole in the series.
test('a payment takes its income number when it is confirmed, not while it waits', { skip }, async () => {
  const { stampPaymentNumber } = require('../../lib/receiptNumbers');
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-fa-b10', ?, 'sub-fa-1', 400, 'EGP', 'OTHER', 'كاش', 'pending', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  assert.equal(await stampPaymentNumber(pool, { tenantId: T, paymentId: 'pay-fa-b10', amount: 400 }), null, 'waiting: no number');
  const confirmed = await app.call('PATCH', '/api/admin/payments/pay-fa-b10/status', { session: admin, body: { status: 'paid' } });
  assert.equal(confirmed.status, 200, confirmed.text);
  const [[row]] = await pool.query("SELECT income_no FROM payments WHERE id='pay-fa-b10'");
  assert.ok(row.income_no, 'confirmed: numbered');
  assert.equal(await stampPaymentNumber(pool, { tenantId: T, paymentId: 'pay-fa-b10', amount: 400 }), row.income_no, 'and it keeps that number');
});

// C1 + C2 + D2 — live: the cockpit (the journal) disagreed with the boxes and the statement (the register), and the statement took every refund off twice.
test('the same day reads the same money in the cockpit, the boxes and the statement, each refund taken off once', { skip }, async () => {
  const today = require('../../lib/dates').cairoToday();
  const before = await Promise.all([
    app.call('GET', '/api/admin/finance/cockpit', { session: admin }),
    app.call('GET', '/api/admin/finance/boxes', { session: admin }),
    app.call('GET', `/api/admin/finance/statement?from=${today}&to=${today}`, { session: admin }),
  ]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id, source) VALUES
       ('pay-fa-c1a', ?, 'sub-fa-1', 1000, 'EGP', 'OTHER', 'كاش', 'paid', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt', NULL),
       ('pay-fa-c1r', ?, 'sub-fa-1', -150, 'EGP', 'OTHER', 'كاش', 'paid', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt', 'refund'),
       ('pay-fa-c1v', ?, 'sub-fa-1', -70, 'EGP', 'OTHER', 'كاش', 'paid', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt', 'refund')`, [T, T, T]);
  await pool.query("UPDATE payments SET deleted_at=UTC_TIMESTAMP() WHERE id='pay-fa-c1v'");
  await pool.query(
    `INSERT INTO refunds (id, tenant_id, payment_id, subscriber_id, amount, currency, reason, status, resolved_at) VALUES
       ('rfd-fa-c1', ?, 'pay-fa-c1a', 'sub-fa-1', 150, 'EGP', 'x', 'approved', UTC_TIMESTAMP()),
       ('rfd-fa-c1v', ?, 'pay-fa-c1a', 'sub-fa-1', 70, 'EGP', 'x', 'approved', UTC_TIMESTAMP())`, [T, T]);
  const [cockpit, boxes, statement] = await Promise.all([
    app.call('GET', '/api/admin/finance/cockpit', { session: admin }),
    app.call('GET', '/api/admin/finance/boxes', { session: admin }),
    app.call('GET', `/api/admin/finance/statement?from=${today}&to=${today}`, { session: admin }),
  ]);
  for (const read of [cockpit, boxes, statement]) assert.equal(read.status, 200, read.text);
  const boxToday = body => body.boxes.filter(box => box.currency === 'EGP').reduce((sum, box) => sum + box.totals[1], 0);
  const moved = {
    cockpit: cockpit.body.revenue.today - before[0].body.revenue.today,
    boxes: boxToday(boxes.body) - boxToday(before[1].body),
    statement: (statement.body.current.collected - statement.body.current.refunds) - (before[2].body.current.collected - before[2].body.current.refunds),
  };
  assert.deepEqual(moved, { cockpit: 850, boxes: 850, statement: 850 }, '1,000 in, 150 back, the voided refund row not at all');
  assert.equal(statement.body.current.refunds - before[2].body.current.refunds, 150, 'the refund once');
});

// C3 — live: a plan of 1,000 on a course owing 1,010. A refund is money going back: the plan follows it like a void.
test('a refund opens again the instalment its money paid, and the plan asks for what the course still owes', { skip }, async () => {
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-fa-c3', ?, 'كورس الخطة', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-fa-c3', ?, 'sub-fa-1', 'co-fa-c3', 500, 'EGP', 'COURSE', 'كاش', 'paid', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  await pool.query(
    `INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, title, total_amount, currency, installments_count, paid_count,
       installment_amounts, due_dates, paid_dates, payment_ids, paid_amounts, status, created_at)
     VALUES ('plan-fa-c3', ?, 'sub-fa-1', 'co-fa-c3', 'خطة', 1000, 'EGP', 2, 1, '[500,500]', '["2026-11-10","2027-01-10"]', '["2026-11-10",null]', '["pay-fa-c3",null]', '[500,null]', 'active', NOW())`, [T]);
  const { applyRefundReversal } = require('../../lib/refunds');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await applyRefundReversal({ paymentId: 'pay-fa-c3', subscriberId: 'sub-fa-1', refundAmount: 200, refundCurrency: 'EGP', tenantId: T, actor: 'test', box: 'كاش' }, conn);
    await conn.commit();
  } finally { conn.release(); }
  const [[plan]] = await pool.query('SELECT paid_count, paid_amounts, paid_dates, installment_amounts FROM installment_plans WHERE id=?', ['plan-fa-c3']);
  const list = value => (Array.isArray(value) ? value : JSON.parse(value || '[]'));
  const amounts = list(plan.installment_amounts).map(Number);
  const paid = list(plan.paid_amounts).map(value => Number(value) || 0);
  assert.equal(Number(plan.paid_count), 0, JSON.stringify(plan));
  assert.equal(amounts.reduce((a, b) => a + b, 0) - paid.reduce((a, b) => a + b, 0), 700, 'the plan asks for the 700 the course still owes');
});

// C5 + B9 — live: a refund converted from a ticket showed no ticket code, and the ticket closed into it read as solved while the refund waited.
test('a ticket has a code from its first moment, the refund it becomes carries it, and the closed ticket says the refund is still waiting', { skip }, async () => {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-fa-c5', ?, 'sub-fa-1', 600, 'EGP', 'OTHER', 'كاش', 'paid', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  const opened = await app.call('POST', '/api/admin/cs/tickets', { session: admin, body: { subscriber_id: 'sub-fa-1', subject: 'عايز فلوسي', body: 'الكورس مش مناسب', category: 'general' } });
  assert.equal(opened.status, 200, opened.text);
  const [[ticket]] = await pool.query('SELECT ticket_code FROM support_tickets WHERE id=?', [opened.body.id]);
  assert.match(String(ticket.ticket_code), /^T[0-9A-F-]{8}$/);
  const converted = await app.call('POST', `/api/admin/tickets/${opened.body.id}/convert-to-refund`, { session: admin, body: { payment_id: 'pay-fa-c5', amount: 100 } });
  assert.equal(converted.status, 200, converted.text);
  const list = await app.call('GET', '/api/admin/refund-requests', { session: admin });
  assert.equal(list.body.find(row => row.id === converted.body.refundId)?.ticket_code, ticket.ticket_code);
  const inbox = await app.call('GET', '/api/admin/cs/inbox?archive=1', { session: admin });
  const row = inbox.body.tickets.find(item => item.id === opened.body.id);
  assert.equal(row?.refund_status, 'PENDING', 'the closed ticket says where its refund stands');
});

// E1 + E2 — test accounts left active and holding clients; a Tagamoa manager active while the branch is stopped.
test('the owner\'s tool marks the test accounts, switches off the Tagamoa ones, moves what they hold, and can put it all back', { skip }, async () => {
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES
       ('st-fa-qa', ?, 'QA دور TRAINER', 'qa-trainer@mahad-it.com', '1012349001', 'TRAINER', 1, NOW()),
       ('st-fa-tg', ?, 'مدير التجمع', 'tg@mahad-it.com', '1012349002', 'TAGAMOA_MANAGER', 1, NOW()),
       ('st-fa-home', ?, 'المسئول الجديد', 'home@mahad-it.com', '1012349003', 'SALES', 1, NOW())`, [T, T, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, assigned_sales_id, assigned_sales_name, created_at)
     VALUES ('sub-fa-e1', ?, 'عميل حساب الاختبار', '1055500081', 'ONLINE_EGYPT', 'branch-online-egypt', 1, 'st-fa-qa', 'QA دور TRAINER', UTC_TIMESTAMP())`, [T]);
  const tool = require('../../tools/test-accounts.cjs');
  const { accounts } = await tool.planTestAccounts(pool, T);
  const byId = Object.fromEntries(accounts.map(account => [account.id, account]));
  assert.equal(byId['st-fa-qa']?.why, 'test');
  assert.equal(byId['st-fa-qa']?.clients, 1);
  assert.equal(byId['st-fa-tg']?.why, 'tagamoa-stopped');
  assert.equal(byId['st-fa-home'], undefined);
  const mine = accounts.filter(account => ['st-fa-qa', 'st-fa-tg'].includes(account.id));
  await assert.rejects(tool.applyTestAccounts(pool, T, mine, {}), /--to/, 'clients are never left with nobody');
  const backup = await tool.backupOf(pool, T, mine);
  await tool.applyTestAccounts(pool, T, mine, { to: 'st-fa-home' });
  const [rows] = await pool.query("SELECT id, is_active, is_test FROM staff WHERE id IN ('st-fa-qa','st-fa-tg') ORDER BY id");
  assert.deepEqual(rows.map(row => [row.id, Number(row.is_active), Number(row.is_test)]), [['st-fa-qa', 0, 1], ['st-fa-tg', 0, 0]]);
  const [[client]] = await pool.query("SELECT assigned_sales_id FROM subscribers WHERE id='sub-fa-e1'");
  assert.equal(client.assigned_sales_id, 'st-fa-home');
  await tool.undoTestAccounts(pool, T, backup);
  const [[back]] = await pool.query("SELECT s.is_active, c.assigned_sales_id FROM staff s, subscribers c WHERE s.id='st-fa-qa' AND c.id='sub-fa-e1'");
  assert.deepEqual([Number(back.is_active), back.assigned_sales_id], [1, 'st-fa-qa']);
});

// D1 turned round, 3 Dec 2026, the owner: «اي دفعه اكبر من المتبقي خصوصا في مدفوعات قبل السيستم لازم نقبلها لانها مدفوعات غير موكدة»: a pending payment above what is left on the course is confirmed like any other.
test('a pending payment is confirmed though it is above what is left on the course', { skip }, async () => {
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-fa-d1', ?, 'كورس السقف', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id) VALUES
       ('pay-fa-d1a', ?, 'sub-fa-1', 'co-fa-d1', 800, 'EGP', 'COURSE', 'كاش', 'paid', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-fa-d1b', ?, 'sub-fa-1', 'co-fa-d1', 400, 'EGP', 'COURSE', 'كاش', 'pending', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt'),
       ('pay-fa-d1c', ?, 'sub-fa-1', 'co-fa-d1', 200, 'EGP', 'COURSE', 'كاش', 'pending', UTC_TIMESTAMP(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T, T, T]);
  const confirm = id => app.call('PATCH', `/api/admin/payments/${id}/status`, { session: admin, body: { status: 'paid' } });
  const over = await confirm('pay-fa-d1b');
  assert.equal(over.status, 200, over.text);
  const fits = await confirm('pay-fa-d1c');
  assert.equal(fits.status, 200, fits.text);
});

// D8 + E10 — the owner's bell held 1,147 unread of every kind; what needed someone now was under the rest.
test('the bell puts what needs someone now first, counts it apart, and says the unread by kind', { skip }, async () => {
  await pool.query(
    `INSERT INTO notifications (id, tenant_id, type, title, message, created_at) VALUES
       ('nt-fa-1', ?, 'payment', 'دفعة', 'x', NOW()), ('nt-fa-2', ?, 'payment', 'دفعة', 'x', NOW()),
       ('nt-fa-3', ?, 'refund', 'استرداد', 'x', NOW() - INTERVAL 1 HOUR)`, [T, T, T]);
  const bell = await app.call('GET', '/api/admin/notifications', { session: admin });
  assert.equal(bell.status, 200, bell.text);
  assert.equal(bell.body.rows[0].id, 'nt-fa-3', 'the older refund before the newer payments');
  assert.equal(bell.body.rows[0].urgent, true);
  assert.ok(bell.body.urgentUnread >= 1);
  assert.equal(bell.body.digest.find(row => row.type === 'payment')?.unread >= 2, true);
  const urgent = await app.call('GET', '/api/admin/notifications?urgent=1', { session: admin });
  assert.ok(urgent.body.rows.every(row => row.urgent), 'only the urgent');
});

// D10 + E8 — broad rights nobody had looked at; shown on one screen, changed by nobody here.
test('the permissions review lists who can take data out or move money, marks a right set by hand, and leaves test accounts out', { skip }, async () => {
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, is_test, permissions_json, joined_at) VALUES
       ('st-fa-hrx', ?, 'موارد بصلاحيات', 'hrx@mahad-it.com', '1012349011', 'HR', 1, 0, '["view_hr","manage_hr","export_leads"]', NOW()),
       ('st-fa-tst', ?, 'حساب تجربة', 'tst@mahad-it.com', '1012349012', 'SALES', 1, 1, NULL, NOW())`, [T, T]);
  const review = await app.call('GET', '/api/admin/permissions-review', { session: admin });
  assert.equal(review.status, 200, review.text);
  const hr = review.body.rows.find(row => row.id === 'st-fa-hrx');
  assert.ok(hr.held.includes('export_leads'));
  assert.ok(hr.beyondRole.includes('export_leads'), 'an HR account exporting leads is marked');
  assert.equal(review.body.rows.find(row => row.id === 'st-fa-tst'), undefined);
  assert.equal((await app.call('GET', '/api/admin/permissions-review', { session: support })).status, 403);
});

// E4 — live: a problem open 29 days, answered once and then left, never reached the administration.
test('a problem still open after a week reaches the administration once, as urgent', { skip }, async () => {
  const opened = await app.call('POST', '/api/admin/cs/tickets', { session: admin, body: { subscriber_id: 'sub-fa-1', subject: 'الفيديو مش شغال', body: 'من شهر', category: 'general' } });
  assert.equal(opened.status, 200, opened.text);
  const id = opened.body.id;
  await pool.query("UPDATE support_tickets SET created_at = NOW() - INTERVAL 29 DAY, first_response_at = NOW() - INTERVAL 28 DAY, status='in_progress' WHERE id=?", [id]);
  const fresh = await app.call('POST', '/api/admin/cs/tickets', { session: admin, body: { subscriber_id: 'sub-fa-1', subject: 'سؤال جديد', body: 'النهارده', category: 'general' } });
  // Live, 3 Dec: the first-response timer had already marked it on its second day (escalated_at, priority high) — that must not stand in for this one.
  await pool.query("UPDATE support_tickets SET escalated_at = NOW() - INTERVAL 28 DAY, priority='high' WHERE id=?", [id]);
  const { staleSweep } = require('../../routes/support');
  await staleSweep(pool);
  await staleSweep(pool);
  const [[old]] = await pool.query('SELECT escalated_at, priority, escalation_kind FROM support_tickets WHERE id=?', [id]);
  assert.equal(old.escalation_kind, 'critical', 'the month-old problem is escalated, though an earlier timer had marked it');
  assert.equal(old.priority, 'urgent');
  const [[young]] = await pool.query('SELECT escalated_at FROM support_tickets WHERE id=?', [fresh.body.id]);
  assert.equal(young.escalated_at, null, 'a ticket of today is left with its team');
  const [notes] = await pool.query("SELECT title FROM notifications WHERE tenant_id=? AND type='escalation_critical' AND JSON_EXTRACT(data_json,'$.ticketId')=?", [T, id]);
  assert.equal(notes.length, 1, 'told once, not every ten minutes');
  assert.match(notes[0].title, /29 يوم/);
  const bell = await app.call('GET', '/api/admin/notifications?urgent=1', { session: admin });
  assert.ok(bell.body.rows.some(row => row.title === notes[0].title && row.urgent), 'it is on the bell among the urgent');
});

// E5 — live: one client, two pending orders of 150 and 149 SAR two days apart; nothing on the review list said so.
test('a request that looks like a second copy of another of the same client is marked on the review list, and an order beside the payment it became is not', { skip }, async () => {
  await pool.query(
    // The client's transfer requests, each with the reference they sent (a request that claims no money is on no list — lib/waitingReview.js).
    `INSERT INTO orders (id, tenant_id, type, item_id, item_title, amount, currency, payment_method, customer_name, status, subscriber_id, transaction_id, created_at) VALUES
       ('ord-fa-e5a', ?, 'COURSE', 'x', 'كورس', 150, 'SAR', 'تحويل', 'عميل الاسترداد', 'PENDING', 'sub-fa-1', 'TR-e5a', NOW() - INTERVAL 2 DAY),
       ('ord-fa-e5b', ?, 'COURSE', 'x', 'كورس', 149, 'SAR', 'تحويل', 'عميل الاسترداد', 'PENDING', 'sub-fa-1', 'TR-e5b', NOW()),
       ('ord-fa-e5c', ?, 'COURSE', 'x', 'كورس', 400, 'SAR', 'تحويل', 'عميل الاسترداد', 'PENDING', 'sub-fa-1', 'TR-e5c', NOW())`, [T, T, T]);
  const page = await app.call('GET', '/api/admin/orders/page?tab=review&pageSize=200', { session: admin });
  assert.equal(page.status, 200, page.text);
  const byId = new Map(page.body.rows.map(row => [row.id, row]));
  assert.equal(byId.get('ord-fa-e5b')?.possible_duplicate_of?.id, 'ord-fa-e5a');
  assert.equal(byId.get('ord-fa-e5a')?.possible_duplicate_of?.id, 'ord-fa-e5b');
  assert.equal(byId.get('ord-fa-e5c')?.possible_duplicate_of, null, 'a different amount is a different request');
  const { twinsOf } = require('../../lib/duplicateTransfers');
  const at = new Date().toISOString();
  const twins = twinsOf([{ id: 'o1', src: 'order', status: 'pending', subscriber_id: 's', amount: 150, currency: 'SAR', at, transaction_id: null }],
    [{ id: 'p1', src: 'crm', status: 'paid', subscriber_id: 's', amount: 150, currency: 'SAR', at, transaction_id: 'o1' }]);
  assert.equal(twins.size, 0, 'an order and the payment it became are one money');
});
