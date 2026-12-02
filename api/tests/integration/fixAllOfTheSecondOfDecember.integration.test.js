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
let pool; let app; let admin; let accountant; let support;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-fa-1', ?, 'عميل الاسترداد', '01099990011', 'fa1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-admin', role: 'ADMIN', name: 'الأدمن' });
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-acc', role: 'ACCOUNTANT', name: 'المحاسب' });
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-fa-support', role: 'SUPPORT', name: 'خدمة العملاء' });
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
  await pool.query("UPDATE payments SET source='refund', note='استرداد جزئي من دفعة pay-fa-300' WHERE id='pay-fa-ref'");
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
    session, body: { subscriber_id: 'sub-fa-1', payment: { amount: 10, currency: 'EGP', paymentType: 'other', paymentMethod: 'كاش', date, transactionId: `TX-FA-DATE-${n}` } },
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
  const own = await decide(admin, 'APPROVED');
  assert.equal(own.status, 409, own.text);
  assert.equal(own.body.code, 'HR_SELF_APPROVAL', 'above half a salary, the one who raised it does not approve it, whatever powers they hold');
  assert.equal((await decide(admin2, 'APPROVED')).status, 200);
  const cancelled = await decide(admin2, 'CANCELLED');
  assert.equal(cancelled.status, 200, cancelled.text);
  const [[row]] = await pool.query('SELECT status, approved_by FROM salary_advances WHERE id=?', [large.body.id]);
  assert.deepEqual([row.status, row.approved_by], ['CANCELLED', 'st-fa-admin2'], 'who approved it is kept');
  assert.equal((await decide(admin2, 'APPROVED')).status, 409, 'a cancelled advance stays cancelled');
});

// B5 — live: one person opened a refund request and approved it.
test('whoever opened a refund request does not approve it; someone else does', { skip }, async () => {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, currency, payment_type, payment_method, status, date, branch, branch_id)
     VALUES ('pay-fa-sod', ?, 'sub-fa-1', 500, 'EGP', 'OTHER', 'كاش', 'paid', CURDATE(), 'ONLINE_EGYPT', 'branch-online-egypt')`, [T]);
  const opened = await app.call('POST', '/api/admin/refund-requests/by-admin', {
    session: accountant, body: { subscriber_id: 'sub-fa-1', payment_id: 'pay-fa-sod', amount: 100, currency: 'EGP', reason: 'طلب' },
  });
  assert.equal(opened.status, 200, opened.text);
  const own = await app.call('PUT', `/api/admin/finance/refunds/${opened.body.id}`, { session: accountant, body: { status: 'APPROVED', box: 'كاش' } });
  assert.equal(own.status, 403, own.text);
  assert.equal(own.body.code, 'REFUND_SELF_APPROVAL');
  const other = await app.call('PUT', `/api/admin/finance/refunds/${opened.body.id}`, { session: admin, body: { status: 'APPROVED', box: 'كاش' } });
  assert.notEqual(other.body?.code, 'REFUND_SELF_APPROVAL', other.text);
});
