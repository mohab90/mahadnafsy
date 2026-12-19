'use strict';
/**
 * Live data, 14 Dec 2026: 34 emails were each on two leads. The site's form matched a lead by the number only, so the same person typing
 * another number (or the same one in another way the number check cannot tell) opened a second lead. The owner: «مينفعش أبداً إيميل أو رقم
 * تليفون يكون مكرر» (2 Nov 2026), «انها ما تتكرررش تاني» (14 Dec 2026). Now the lead with the email takes the submission; its own number and
 * rep stay and the new number is in its note. A client with the email and no lead gives the new lead their code. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, ensureTenant } = require('./support/http');

const T = 'tenant-formemail-it';
let pool; let app;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const fill = (phone, email) => app.call('POST', '/api/registrations', {
  tenantId: T, headers: { 'cf-ipcountry': 'EG' }, body: { name: 'من الموقع', phone, email, source: 'site' },
});
const leadsWith = async email => (await pool.query('SELECT id, phone, client_code, notes FROM leads WHERE tenant_id=? AND LOWER(email)=?', [T, email]))[0];

test('the same email with another number adds to the lead that has it', { skip }, async () => {
  const first = await fill('01012348201', 'Sara.Ali@Mahad-IT.com');
  assert.equal(first.status, 200, first.text);
  const again = await fill('01112348202', 'sara.ali@mahad-it.com ');
  assert.equal(again.status, 200, again.text);
  const leads = await leadsWith('sara.ali@mahad-it.com');
  assert.equal(leads.length, 1, 'one lead for one email');
  assert.equal(again.body.id, leads[0].id);
  assert.match(leads[0].phone, /1012348201$/, 'the lead keeps its own number');
  assert.match(String(leads[0].notes || ''), /رقم تاني: 01112348202/, 'the new number is in the note for the rep');
});

test('a client with the email and no lead gives the new lead their code', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, email, phone, branch) VALUES ('sub-fe-1', ?, 'C9201', 'عميلة', 'mona@mahad-it.com', '01012348299', 'ONLINE_EGYPT')", [T]);
  const res = await fill('01512348203', 'mona@mahad-it.com');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.clientCode, 'C9201');
});

test('another email and another number is another person', { skip }, async () => {
  const res = await fill('01212348204', 'someone.else@mahad-it.com');
  assert.equal(res.status, 200, res.text);
  assert.equal((await leadsWith('someone.else@mahad-it.com')).length, 1);
  assert.equal((await leadsWith('sara.ali@mahad-it.com')).length, 1);
});
