'use strict';
/**
 * 15 Nov 2026, the owner: «شهادات المعهد للدقي». The Dokki branch picks a round and requests the institute certificates of its clients: only those who paid at least 80% of the
 * course's agreed price (course money only), checked on the server; customer service moves the request received → printed → shipped → delivered, each step dated and signed; and a
 * Dokki client's institute certificate is issued by no other path (the hourly sweep, the desk's «add»). Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-dokki-cert-it';
let phones = 0;
let pool; let app; let dokki; let service; let tagamoa; let admin;
const one = async (sql, params) => (await pool.query(sql, params))[0][0];

async function client(id, name, branch, payments, branchId = branch) {
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, UTC_TIMESTAMP())`,
    [id, T, name, `01077700${String(++phones).padStart(3, '0')}`, `${id}@example.test`, branch === 'branch-daqqi' ? 'DAQQI' : 'ONLINE_EGYPT', branchId]);
  for (const [index, [amount, type]] of payments.entries()) {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
       VALUES (?, ?, ?, 'co-dc-1', ?, ?, 'EGP', 'paid', ?, 'cash', NOW(), ?, NOW())`, [`${id}-p${index}`, T, id, amount, amount, type, branch]);
  }
  await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at) VALUES ('dr-dc-1', ?, ?, ?, '0100', NOW())", [id, T, name]);
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-dc-1', ?, 'كورس الدقي', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [T]);
  await pool.query(
    `INSERT INTO daqqi_rounds (id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, tenant_id, branch)
     VALUES ('dr-dc-1', '9100', 'co-dc-1', 'م', '', 'الأحد', '2026-09-01 18:00:00', 'EVENING', 'ACTIVE', ?, 'DAQQI')`, [T]);
  await client('sub-dc-a', 'عميلة أ', 'branch-daqqi', [[900, 'COURSE']]);
  await client('sub-dc-b', 'عميلة ب', 'branch-daqqi', [[500, 'COURSE'], [300, 'COURSE']]);
  await client('sub-dc-c', 'عميلة ج', 'branch-daqqi', [[500, 'COURSE']]);
  await client('sub-dc-d', 'عميلة د', 'branch-daqqi', [[1000, 'CERTIFICATE']]);
  await client('sub-dc-e', 'عميلة هـ', 'branch-daqqi', [[1000, 'COURSE']]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES ('sub-dc-f', ?, 'عميل أونلاين', '01077700099', 'dcf@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES ('sub-dc-f-p0', ?, 'sub-dc-f', 'co-dc-1', 1000, 1000, 'EGP', 'paid', 'COURSE', 'cash', NOW(), 'branch-online-egypt', NOW())`, [T]);
  app = await startApp(pool);
  dokki = await signInStaff(pool, app, { tenantId: T, id: 'st-dc-dokki', role: 'DAQQI_MANAGER', name: 'مديرة الدقي', branchId: 'branch-daqqi' });
  tagamoa = await signInStaff(pool, app, { tenantId: T, id: 'st-dc-tag', role: 'TAGAMOA_MANAGER', name: 'مدير التجمع', branchId: 'branch-tagamoa' });
  service = await signInStaff(pool, app, { tenantId: T, id: 'st-dc-cs', role: 'SUPPORT', name: 'خدمة العملاء', permissions: ['manage_certificates', 'view_dashboard'] });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-dc-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the round\'s clients show what each paid of the course; 80% and over can be picked, certificate money is not course money', { skip }, async () => {
  const list = await app.call('GET', '/api/admin/dokki-certificate-requests/round-clients?roundId=dr-dc-1', { session: dokki });
  assert.equal(list.status, 200, list.text);
  const by = Object.fromEntries(list.body.clients.map(c => [c.subscriberId, c]));
  assert.deepEqual([by['sub-dc-a'].paid, by['sub-dc-a'].price, by['sub-dc-a'].eligible], [900, 1000, true]);
  assert.deepEqual([by['sub-dc-b'].paid, by['sub-dc-b'].eligible], [800, true], 'exactly 80%');
  assert.deepEqual([by['sub-dc-c'].paid, by['sub-dc-c'].left, by['sub-dc-c'].eligible], [500, 500, false]);
  assert.deepEqual([by['sub-dc-d'].paid, by['sub-dc-d'].eligible], [0, false], 'a certificate payment is not the course');
  assert.equal((await app.call('GET', '/api/admin/dokki-certificate-requests/round-clients?roundId=dr-dc-1', { session: tagamoa })).status, 403, 'another branch\'s staff');
});

test('a request holds eligible clients only, issues their certificates, tells customer service, and is made once per client', { skip }, async () => {
  const short = await app.call('POST', '/api/admin/dokki-certificate-requests', { session: dokki, body: { roundId: 'dr-dc-1', subscriberIds: ['sub-dc-a', 'sub-dc-c'] } });
  assert.equal(short.status, 409, short.text);
  assert.equal(short.body.code, 'CLIENT_NOT_ELIGIBLE');
  assert.equal((await one('SELECT COUNT(*) AS n FROM dokki_certificate_requests WHERE tenant_id=?', [T])).n, 0, 'nothing was written');
  // 25 Nov 2026, «اكد عليه انه يملي اسماءهم بالانجليزي»: every client asked for carries the English name the certificate prints — each one missing is named.
  const nameless = await app.call('POST', '/api/admin/dokki-certificate-requests', { session: dokki, body: { roundId: 'dr-dc-1', subscriberIds: ['sub-dc-a', 'sub-dc-b'], names: { 'sub-dc-a': 'Mona' } } });
  assert.equal(nameless.status, 400, nameless.text);
  assert.equal(nameless.body.code, 'ENGLISH_NAMES_REQUIRED');
  assert.deepEqual(nameless.body.missing.map(item => item.subscriberId), ['sub-dc-a', 'sub-dc-b'], 'a one-word name is no name; a missing one is listed too');
  assert.match(nameless.body.error, /عميلة أ، عميلة ب/);
  assert.equal((await one('SELECT COUNT(*) AS n FROM dokki_certificate_requests WHERE tenant_id=?', [T])).n, 0, 'nothing was written');
  const made = await app.call('POST', '/api/admin/dokki-certificate-requests', { session: dokki, body: { roundId: 'dr-dc-1', subscriberIds: ['sub-dc-a', 'sub-dc-b'], names: { 'sub-dc-a': 'Mona  Ali', 'sub-dc-b': 'Hoda Samir' } } });
  assert.equal(made.status, 200, made.text);
  const named = await one("SELECT name_en, name_en_source FROM subscribers WHERE id='sub-dc-a'");
  assert.deepEqual([named.name_en, named.name_en_source], ['Mona Ali', 'staff'], 'the typed name is the client\'s, an employee\'s entry');
  const listed = await app.call('GET', '/api/admin/dokki-certificate-requests/round-clients?roundId=dr-dc-1', { session: dokki });
  assert.equal(listed.body.clients.find(client => client.subscriberId === 'sub-dc-b').nameEn, 'Hoda Samir');
  assert.equal(made.body.count, 2);
  assert.equal((await one("SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=? AND course_id='co-dc-1' AND subscriber_id IN ('sub-dc-a','sub-dc-b')", [T])).n, 2, 'their digital certificates exist');
  assert.ok((await one("SELECT COUNT(*) AS n FROM notifications WHERE tenant_id=? AND title LIKE '%شهادات معهد%'", [T])).n >= 1, 'the bell');
  const again = await app.call('POST', '/api/admin/dokki-certificate-requests', { session: dokki, body: { roundId: 'dr-dc-1', subscriberIds: ['sub-dc-a'], names: { 'sub-dc-a': 'Mona Ali' } } });
  assert.equal(again.body.code, 'ALREADY_REQUESTED');
});

test('customer service moves a request one step at a time, each step dated and signed; the branch sees the status but cannot move it', { skip }, async () => {
  const [[request]] = await pool.query('SELECT id FROM dokki_certificate_requests WHERE tenant_id=?', [T]);
  const move = (session, status) => app.call('PATCH', `/api/admin/dokki-certificate-requests/${request.id}/status`, { session, body: { status } });
  assert.equal((await move(dokki, 'PRINTED')).status, 403, 'the branch only reads');
  const skipped = await move(service, 'SHIPPED');
  assert.equal(skipped.status, 409, skipped.text);
  assert.equal(skipped.body.code, 'BAD_STEP');
  for (const status of ['PRINTED', 'SHIPPED', 'DELIVERED']) assert.equal((await move(service, status)).status, 200, status);
  const row = await one('SELECT status, printed_by, shipped_by, delivered_by, delivered_at FROM dokki_certificate_requests WHERE id=?', [request.id]);
  assert.deepEqual([row.status, row.printed_by, row.shipped_by, row.delivered_by, !!row.delivered_at], ['DELIVERED', 'خدمة العملاء', 'خدمة العملاء', 'خدمة العملاء', true]);
  const seen = await app.call('GET', '/api/admin/dokki-certificate-requests', { session: dokki });
  assert.equal(seen.body[0].status, 'DELIVERED');
  assert.equal(seen.body[0].clients.length, 2);
  assert.equal((await one("SELECT delivery_status FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-dc-a'", [T])).delivery_status, 'AT_BRANCH');
});

test('no other path issues a Dokki client\'s institute certificate: not the sweep, not the desk\'s «add»; an online client\'s still is', { skip }, async () => {
  const { sweepInstituteCertificates } = require('../../lib/instituteCertificates');
  await sweepInstituteCertificates(T);
  assert.equal((await one("SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-dc-e'", [T])).n, 0, 'the sweep skipped the Dokki client who paid in full');
  assert.equal((await one("SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-dc-f'", [T])).n, 1, 'the online client is certified as before');
  const added = await app.call('POST', '/api/admin/institute-certificates', { session: admin, body: { subscriberId: 'sub-dc-e', courseId: 'co-dc-1' } });
  assert.equal(added.status, 409, added.text);
  assert.equal(added.body.code, 'DOKKI_CERT_VIA_BRANCH');
});

test('28 Nov 2026: the branch gives the days the course ran when it asks; both or neither, in order, and the certificate prints them', { skip }, async () => {
  await pool.query("UPDATE courses SET title_en='Counselling Skills', hours=60 WHERE id='co-dc-1' AND tenant_id=?", [T]);
  const ask = body => app.call('POST', '/api/admin/dokki-certificate-requests', {
    session: dokki, body: { roundId: 'dr-dc-1', subscriberIds: ['sub-dc-e'], names: { 'sub-dc-e': 'Huda Samir' }, ...body },
  });
  const half = await ask({ startDate: '2026-11-03' });
  assert.equal([half.status, half.body.code].join(), '400,COURSE_DATES_INVALID', half.text);
  const odd = await ask({ startDate: '2026-12-15', endDate: '2026-11-03' });
  assert.equal([odd.status, odd.body.code].join(), '400,COURSE_DATES_ORDER', odd.text);
  assert.equal((await one("SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-dc-e'", [T])).n, 0, 'nothing was written');
  // The round's own start is on the screen's list, to be offered as the first day.
  const listed = await app.call('GET', '/api/admin/dokki-rounds/dr-dc-1/certificates', { session: dokki });
  assert.equal(listed.body.round.startDate, '2026-09-01');
  const made = await ask({ startDate: '2026-11-03', endDate: '2026-12-15' });
  assert.equal(made.status, 200, made.text);
  const row = await one("SELECT certificate_code, cert_start_date, cert_end_date FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-dc-e'", [T]);
  // 13 Dec 2026, the owner: «خليه مكان واحد فقط»: the days are the client's, in the one place the client's page, the lists and the certificate read — not a copy on the certificate.
  assert.deepEqual([row.cert_start_date, row.cert_end_date], [null, null], 'no second copy');
  const kept = await one("SELECT start_date, end_date FROM client_course_dates WHERE tenant_id=? AND subscriber_id='sub-dc-e' AND item_id='co-dc-1'", [T]);
  assert.deepEqual([kept.start_date, kept.end_date], ['2026-11-03', '2026-12-15']);
  const page = await app.call('GET', `/api/completions/${row.certificate_code}/certificate?staff=1`, {});
  assert.equal(page.status, 200, page.text.slice(0, 300));
  assert.match(page.text, /completed 60 training hours from 3 Nov 2026 to 15 Dec 2026/);
});
