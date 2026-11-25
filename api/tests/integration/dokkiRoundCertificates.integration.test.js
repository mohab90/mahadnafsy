'use strict';
/**
 * 23 Nov 2026, the owner: «شهادات المعهد الدقي … محتاج شهادة كل عميل تظهر وأقدر أطبعها جوه جروب الروند». A Dokki round lists EVERY client with the state of his certificate
 * (issued, requested, eligible, not eligible and why), counted on the server; the round's issued certificates print as one document; who may read and print is enforced on the
 * server and limited to Dokki rounds. Real app and MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-round-cert-it';
let phones = 0;
let pool; let app; let dokki; let reception; let service; let tagamoa; let admin; let sales;
const one = async (sql, params) => (await pool.query(sql, params))[0][0];

async function client(id, name, payments, { nameEn = null } = {}) {
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, name_en, phone, email, branch, branch_id, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`,
    [id, T, name, nameEn, `01066600${String(++phones).padStart(3, '0')}`, `${id}@example.test`]);
  for (const [index, amount] of payments.entries()) {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
       VALUES (?, ?, ?, 'co-rc-1', ?, ?, 'EGP', 'paid', 'COURSE', 'cash', NOW(), 'branch-daqqi', NOW())`, [`${id}-p${index}`, T, id, amount, amount]);
  }
  await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at) VALUES ('dr-rc-1', ?, ?, ?, '0100', NOW())", [id, T, name]);
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-rc-1', ?, 'كورس الروند', 'Round Course', '', '', '', '', 'GENERAL', 'RECORDED', 1000)`, [T]);
  await pool.query(
    `INSERT INTO daqqi_rounds (id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, tenant_id, branch)
     VALUES ('dr-rc-1', '9200', 'co-rc-1', 'م', '', 'الأحد', '2026-09-01 18:00:00', 'EVENING', 'ACTIVE', ?, 'DAQQI'),
            ('dr-rc-2', '9201', 'co-rc-1', 'م', '', 'الأحد', '2026-09-01 18:00:00', 'EVENING', 'ACTIVE', ?, 'TAGAMOA')`, [T, T]);
  await client('sub-rc-a', 'عميلة أ', [900], { nameEn: 'Client A' });   // issued below, complete
  await client('sub-rc-b', 'عميلة ب', [1000]);                          // issued below, no English name
  await client('sub-rc-c', 'عميلة ج', [850]);                           // eligible, no certificate
  await client('sub-rc-d', 'عميلة د', [500]);                           // not eligible
  await client('sub-rc-e', 'عميلة هـ', [900]);                          // requested, certificate not made yet
  await pool.query(
    `INSERT INTO dokki_certificate_requests (id, tenant_id, branch_id, round_id, round_code, course_id, requested_by_name) VALUES ('rq-rc-1', ?, 'branch-daqqi', 'dr-rc-1', '9200', 'co-rc-1', 'x')`, [T]);
  await pool.query(
    `INSERT INTO dokki_certificate_request_items (id, tenant_id, request_id, subscriber_id, course_id, paid_amount, price) VALUES ('rqi-rc-1', ?, 'rq-rc-1', 'sub-rc-e', 'co-rc-1', 900, 1000)`, [T]);
  app = await startApp(pool);
  dokki = await signInStaff(pool, app, { tenantId: T, id: 'st-rc-dokki', role: 'DAQQI_MANAGER', name: 'مديرة الدقي', branchId: 'branch-daqqi' });
  reception = await signInStaff(pool, app, { tenantId: T, id: 'st-rc-rec', role: 'RECEPTION_DAQQI', name: 'ريسبشن الدقي', branchId: 'branch-daqqi' });
  tagamoa = await signInStaff(pool, app, { tenantId: T, id: 'st-rc-tag', role: 'TAGAMOA_MANAGER', name: 'مدير التجمع', branchId: 'branch-tagamoa' });
  service = await signInStaff(pool, app, { tenantId: T, id: 'st-rc-cs', role: 'SUPPORT', name: 'خدمة العملاء', permissions: ['manage_certificates', 'view_dashboard'] });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-rc-sales', role: 'SALES', name: 'مبيعات', permissions: ['view_dashboard'] });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-rc-admin', role: 'ADMIN', name: 'المدير' });
  // Two of the clients are requested through the branch's own route, so their certificates exist as the branch makes them.
  const made = await app.call('POST', '/api/admin/dokki-certificate-requests', { session: dokki, body: { roundId: 'dr-rc-1', subscriberIds: ['sub-rc-a', 'sub-rc-b'], names: { 'sub-rc-a': 'Client A', 'sub-rc-b': 'Bassem Ali' } } });
  assert.equal(made.status, 200, made.text);
  // A request carries every English name since 25 Nov 2026; a certificate issued before that may still lack one — sub-rc-b stands for it.
  await pool.query("UPDATE subscribers SET name_en = NULL, name_en_source = NULL WHERE id = 'sub-rc-b'");
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const list = (session, roundId = 'dr-rc-1') => app.call('GET', `/api/admin/dokki-rounds/${roundId}/certificates`, { session });

test('every client of the round is listed with his state and the Arabic reason, counted over the whole round', { skip }, async () => {
  const res = await list(dokki);
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.summary, { total: 5, issued: 2, ready: 1, requested: 1, eligible: 1, notEligible: 1 });
  const by = Object.fromEntries(res.body.clients.map(c => [c.subscriberId, c]));
  assert.equal(by['sub-rc-a'].state, 'ISSUED');
  assert.ok(by['sub-rc-a'].certificate.ready && by['sub-rc-a'].certificate.code);
  assert.equal(by['sub-rc-b'].state, 'ISSUED');
  assert.equal(by['sub-rc-b'].certificate.ready, false, 'no English name');
  assert.match(by['sub-rc-b'].reason, /الاسم بالإنجليزي/);
  assert.equal(by['sub-rc-c'].state, 'ELIGIBLE');
  assert.match(by['sub-rc-c'].reason, /يقدر يطلب الشهادة/);
  assert.equal(by['sub-rc-d'].state, 'NOT_ELIGIBLE');
  assert.match(by['sub-rc-d'].reason, /لسه عليه 500 ج\.م/);
  assert.equal(by['sub-rc-e'].state, 'REQUESTED');
  assert.equal(res.body.round.courseTitle, 'كورس الروند');
  assert.equal(res.body.canRequest, true);
});

test('who may read: the Dokki manager and reception, the administration and the certificates desk; not another branch, not a rep', { skip }, async () => {
  assert.equal((await list(reception)).status, 200);
  assert.equal((await list(admin)).status, 200);
  const desk = await list(service);
  assert.equal(desk.status, 200, desk.text);
  assert.equal(desk.body.canRequest, false, 'customer service reads and prints; the branch asks');
  assert.equal((await list(tagamoa)).status, 403, 'another branch\'s staff');
  assert.equal((await list(sales)).status, 403, 'no certificates or Dokki permission');
  assert.equal((await app.call('GET', '/api/admin/dokki-rounds/dr-rc-1/certificates')).status, 401, 'signed out');
});

test('only a Dokki round: a Tagamoa round is refused for everyone and is not offered in the list of rounds', { skip }, async () => {
  const refused = await list(admin, 'dr-rc-2');
  assert.equal(refused.status, 403, refused.text);
  assert.equal(refused.body.code, 'ROUND_NOT_DOKKI');
  assert.equal((await list(admin, 'no-such-round')).status, 404);
  const rounds = await app.call('GET', '/api/admin/dokki-rounds/certificates', { session: dokki });
  assert.equal(rounds.status, 200, rounds.text);
  assert.deepEqual(rounds.body.rounds.map(r => [r.code, r.clients]), [['9200', 5]]);
  assert.equal((await app.call('GET', '/api/admin/dokki-rounds/certificates', { session: tagamoa })).status, 403);
});

test('the batch print holds exactly the issued certificates that are complete, one page each, and names the rest', { skip }, async () => {
  const code = (await one("SELECT certificate_code AS c FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-rc-a'", [T])).c;
  const res = await app.call('GET', '/api/admin/dokki-rounds/dr-rc-1/certificates/print', { session: service });
  assert.equal(res.status, 200, res.text);
  assert.equal((res.text.match(/class="cert"/g) || []).length, 1, 'one certificate on one page');
  assert.equal((res.text.match(/class="sheet"/g) || []).length, 1);
  assert.ok(res.text.includes(code), 'the complete certificate is in it');
  assert.ok(res.text.includes('CLIENT A'), 'in the single certificate\'s design: the English name');
  assert.ok(res.text.includes('عميلة ب'), 'the incomplete one is named in the note');
  assert.ok(!res.text.includes('عميلة ج') && !res.text.includes('عميلة د') && !res.text.includes('عميلة هـ'), 'nobody without a certificate');
  const single = await app.call('GET', `/api/completions/${code}/certificate?staff=1`);
  assert.equal(single.status, 200);
  assert.ok(single.text.includes('CLIENT A') && single.text.includes(code), 'the single page still draws the same certificate');
  const codeB = (await one("SELECT certificate_code AS c FROM course_completions WHERE tenant_id=? AND subscriber_id='sub-rc-b'", [T])).c;
  assert.equal((await app.call('GET', `/api/completions/${codeB}/certificate?staff=1`)).status, 409, 'the incomplete one does not open alone either');
});

test('the print is for the same people as the list, and a round of nobody prints an empty page', { skip }, async () => {
  for (const [session, status] of [[dokki, 200], [reception, 200], [admin, 200], [tagamoa, 403], [sales, 403]]) {
    assert.equal((await app.call('GET', '/api/admin/dokki-rounds/dr-rc-1/certificates/print', { session })).status, status);
  }
  assert.equal((await app.call('GET', '/api/admin/dokki-rounds/dr-rc-2/certificates/print', { session: admin })).status, 403, 'not a Dokki round');
  await pool.query("INSERT INTO daqqi_rounds (id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, tenant_id, branch) VALUES ('dr-rc-3', '9202', 'co-rc-1', 'م', '', 'الأحد', '2026-09-01 18:00:00', 'EVENING', 'ACTIVE', ?, 'DAQQI')", [T]);
  const empty = await app.call('GET', '/api/admin/dokki-rounds/dr-rc-3/certificates/print', { session: admin });
  assert.equal(empty.status, 200);
  assert.equal((empty.text.match(/class="cert"/g) || []).length, 0);
});

test('an eligible client is asked for through the existing request, which then shows him as issued', { skip }, async () => {
  const asked = await app.call('POST', '/api/admin/dokki-certificate-requests', { session: dokki, body: { roundId: 'dr-rc-1', subscriberIds: ['sub-rc-c'], names: { 'sub-rc-c': 'Karim Samy' } } });
  assert.equal(asked.status, 200, asked.text);
  const by = Object.fromEntries((await list(dokki)).body.clients.map(c => [c.subscriberId, c]));
  assert.equal(by['sub-rc-c'].state, 'ISSUED');
  assert.equal(by['sub-rc-c'].requestStatus, 'RECEIVED');
  const refused = await app.call('POST', '/api/admin/dokki-certificate-requests', { session: dokki, body: { roundId: 'dr-rc-1', subscriberIds: ['sub-rc-d'] } });
  assert.equal(refused.body.code, 'CLIENT_NOT_ELIGIBLE', 'the 80% rule is unchanged');
  const filtered = await app.call('GET', '/api/admin/dokki-certificate-requests?roundId=dr-rc-1', { session: service });
  assert.ok(filtered.body.length >= 1 && filtered.body.every(r => r.roundId === 'dr-rc-1'));
});
