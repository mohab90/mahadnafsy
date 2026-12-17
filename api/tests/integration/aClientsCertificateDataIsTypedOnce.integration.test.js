'use strict';
/**
 * 17 Dec 2026, the owner: «لما ادخل اسم العميل بالانجليزي او رقمه القومي … يتسجل في مكان واحد ويسمع في حساب العميل، ومينفعش تتطلب كل شوية او مع كل شهادة».
 * A certificate asked for from the client's account, or opened by the desk, keeps the English name and the id on the CLIENT, checked; the next certificate needs
 * neither again; an id on file is not replaced from the client's form; one another client holds is refused; the account is told the id is on file (its last four
 * digits only). Real MariaDB. Only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';

const { startApp, signInCustomer, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-default';
let pool; let app; let client; let other; let admin;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const ask = (session, body) => app.call('POST', '/api/me/certificate-request', { session, body: { courseId: 'co-once', nationality: 'EGYPTIAN', ...body } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  for (const id of ['co-once', 'co-once2']) {
    await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar, price_usd) VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000, 100, 30)", [id, T]);
  }
  app = await startApp(pool);
  client = await signInCustomer(pool, app, { tenantId: T, id: 'sub-once', phone: '01066651001' });
  other = await signInCustomer(pool, app, { tenantId: T, id: 'sub-once-other', phone: '01066651002' });
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-once', role: 'ADMIN' });
  let no = 897101;
  for (const [sub, course] of [['sub-once', 'co-once'], ['sub-once', 'co-once2'], ['sub-once-other', 'co-once']]) {
    await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES (UUID(), ?, ?, ?, 'active', 'full', NOW())", [T, sub, course]);
    await pool.query("INSERT INTO course_completions (id, certificate_code, tenant_id, subscriber_id, course_id, status, completed_at) VALUES (UUID(), ?, ?, ?, ?, 'active', NOW())", [`cc-${sub}-${course}`, T, sub, course]);
    await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, course_expected, payment_type, payment_method, status) VALUES (?, ?, ?, ?, NOW(), ?, 1000, 'EGP', 1000, 1000, 'COURSE', 'x', 'paid')", [`p-${sub}-${course}`, T, sub, course, no++]);
  }
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('a wrong id is refused in Arabic and nothing is kept', { skip }, async () => {
  const reply = await ask(client, { type: 'INSTITUTE', nameEn: 'Mona Ali Hassan', idNumber: '12345' });
  assert.equal(reply.status, 400, reply.text);
  assert.match(reply.body.error, /الرقم القومي/);
  assert.equal((await one("SELECT national_id FROM subscribers WHERE id='sub-once'")).national_id, null);
});

test('typed once from the account: kept on the client, and the next certificate needs neither', { skip }, async () => {
  const first = await ask(client, { type: 'INSTITUTE', nameEn: 'Mona Ali Hassan', idNumber: '29001011234567' });
  assert.equal(first.status, 200, first.text);
  const held = await one("SELECT name_en, name_en_source, national_id FROM subscribers WHERE id='sub-once'");
  assert.deepEqual([held.name_en, held.name_en_source, held.national_id], ['Mona Ali Hassan', 'client', '29001011234567']);
  const second = await ask(client, { type: 'INSTITUTE', courseId: 'co-once2' });
  assert.equal(second.status, 200, second.text);
  const request = await one('SELECT name_en, id_number FROM certificate_requests WHERE id=?', [second.body.id]);
  assert.deepEqual([request.name_en, request.id_number], ['Mona Ali Hassan', '29001011234567'], 'the second request carries what is on the client');
  const me = await app.call('GET', '/api/me/subscriber', { session: client });
  assert.equal(me.status, 200, me.text);
  assert.equal(me.body.nationalIdOnFile, '4567', 'the account is told the id is on file, so the form does not ask it again');
  assert.equal(me.body.nationality, 'egyptian');
});

test('an id on file is not replaced from the account, and one another client holds is refused', { skip }, async () => {
  await pool.query("DELETE FROM certificate_requests WHERE subscriber_id='sub-once' AND course_id='co-once2'");
  const replaced = await ask(client, { type: 'INSTITUTE', courseId: 'co-once2', idNumber: '29102021234568' });
  assert.equal(replaced.status, 200, replaced.text);
  assert.equal((await one("SELECT national_id FROM subscribers WHERE id='sub-once'")).national_id, '29001011234567');
  const taken = await ask(other, { type: 'INSTITUTE', nameEn: 'Sara Omar Adel', idNumber: '29001011234567' });
  assert.equal(taken.status, 409, taken.text);
  assert.match(taken.body.error, /متسجل لحساب تاني/);
  assert.equal((await one("SELECT national_id FROM subscribers WHERE id='sub-once-other'")).national_id, null);
});

test('the desk opening a request keeps a typed id on the client, checked', { skip }, async () => {
  const open = body => app.call('POST', '/api/admin/certificate-requests', { session: admin, body: {
    subscriberId: 'sub-once-other', courseId: 'co-once', type: 'INSTITUTE', nationality: 'EGYPTIAN', nameEn: 'Sara Omar Adel',
    courseStartDate: '2026-10-01', courseEndDate: '2026-11-01', ...body } });
  const wrong = await open({ idNumber: '999' });
  assert.equal(wrong.status, 400, wrong.text);
  const right = await open({ idNumber: '29203031234569' });
  assert.equal(right.status, 201, right.text);
  assert.equal((await one("SELECT national_id FROM subscribers WHERE id='sub-once-other'")).national_id, '29203031234569');
});
