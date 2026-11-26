'use strict';
/**
 * 25 Nov 2026, the owner: «خلي السيستم يعمل ترجمه ذكيه للاسم بالعربي مدام الموظف مدخلوش, وخلي في علامه تظهر الاسم دا ترجمتك ولا ادخال موظف يعني طلب من عميل».
 * A certificate holder with no English name gets one made from the Arabic name (the AI is a stub here; with no key the table answers), written as the system's
 * ('auto'), never over a typed name; the lists say where each name came from; the desk's correction makes it an employee's; a name the client asked for on the
 * site is the client's. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const auto = require('../../lib/englishNameAuto');

const T = 'tenant-names-auto-it';
let pool; let app; let desk;
const call = (method, route, body) => app.call(method, route, { session: desk, body });
const subscriber = async id => (await pool.query('SELECT name_en, name_en_source, name_en_auto FROM subscribers WHERE id=?', [id]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, title_en, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-na-1', ?, 'دبلومة', 'Diploma', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  const people = [['sub-na-mona', 'منى أحمد علي', null], ['sub-na-omar', 'عمر خالد', 'Omar Khaled'], ['sub-na-hoda', 'هدى سمير', null], ['sub-na-ziad', 'زياد طارق', null]];
  for (const [index, [id, name, en]] of people.entries()) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, name_en, phone, branch) VALUES (?, ?, ?, ?, ?, 'ONLINE_EGYPT')", [id, T, name, en, `0101970005${index}`]);
    await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code) VALUES (?, ?, ?, 'co-na-1', ?)", [`cc-${id}`, T, id, `NA-${index}-0001`]);
  }
  // Hoda asked for an additional certificate from the site with her own English name: that is hers, and no name is made for her.
  await pool.query("INSERT INTO certificate_requests (id, subscriber_id, course_id, type, status, price, currency, tenant_id, name_en, name_en_source) VALUES ('cr-na-hoda', 'sub-na-hoda', 'co-na-1', 'AIN_SHAMS', 'PENDING', 0, 'EGP', ?, 'Hoda Samir', 'client')", [T]);
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-na-desk', role: 'ADMIN', name: 'المكتب' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a name is made for the holders with none (the AI asked once, its answer cached), written as the system\'s — never over a typed name', { skip }, async () => {
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls += 1;
    const names = JSON.parse(JSON.parse(options.body).messages[0].content);
    const spelled = { 'منى احمد علي': 'Mona Ahmed Aly', 'زياد طارق': 'Ziad Tarek' };
    return { ok: true, json: async () => ({ content: [{ text: JSON.stringify(names.map(name => spelled[name] || 'x')) }] }) };
  };
  const readSetting = async () => ({ adminAiConfig: { provider: 'claude', apiKey: 'stub-key-not-real', model: 'claude-stub' } });
  const filled = await auto.fillAutoEnglishNames(pool, { tenantId: T, fetchImpl, readSetting });
  assert.equal(filled, 2, 'Mona and Ziad — not Omar (typed) nor Hoda (her request carries one)');
  assert.equal(calls, 1);
  assert.deepEqual(await subscriber('sub-na-mona'), { name_en: 'Mona Ahmed Aly', name_en_source: 'auto', name_en_auto: 'Mona Ahmed Aly' });
  assert.equal((await subscriber('sub-na-omar')).name_en, 'Omar Khaled');
  assert.equal((await subscriber('sub-na-hoda')).name_en, null);
  const [[cached]] = await pool.query("SELECT name_en, method FROM english_name_translations WHERE name_ar_key='منى احمد علي'");
  assert.deepEqual([cached.name_en, cached.method], ['Mona Ahmed Aly', 'ai']);
  assert.equal(await auto.fillAutoEnglishNames(pool, { tenantId: T, fetchImpl, readSetting }), 0, 'twice makes nothing new');
});

test('the lists mark each name: the system\'s, an employee\'s, the client\'s — and the desk\'s correction makes it an employee\'s', { skip }, async () => {
  const list = await call('GET', '/api/admin/institute-certificates?page=1');
  assert.equal(list.status, 200, list.text);
  const of = id => list.body.rows.find(row => row.subscriberId === id);
  assert.deepEqual([of('sub-na-mona').printed.name, of('sub-na-mona').nameEnSource], ['MONA AHMED ALY', 'auto']);
  assert.equal(of('sub-na-omar').nameEnSource, null, 'a name from before the source was kept has no mark');
  assert.deepEqual([of('sub-na-hoda').printed.name, of('sub-na-hoda').nameEnSource], ['HODA SAMIR', 'client']);

  const edit = await call('PUT', '/api/admin/institute-certificates/cc-sub-na-mona/edit', { nameEn: 'Mona Ahmed Ali' });
  assert.equal(edit.status, 200, edit.text);
  const after = (await call('GET', '/api/admin/institute-certificates?page=1')).body.rows.find(row => row.subscriberId === 'sub-na-mona');
  assert.deepEqual([after.printed.name, after.nameEnSource], ['MONA AHMED ALI', 'staff'], 'the printed certificate carries the corrected name');

  const requests = await call('GET', '/api/admin/certificate-requests?page=1&era=new');
  assert.equal(requests.body.rows.find(row => row.id === 'cr-na-hoda').nameEnSource, 'client');
});

test('a name an employee types on the client\'s certificate data replaces the system\'s and is the employee\'s; the desk button fills with the table when no AI is set', { skip }, async () => {
  const before = await subscriber('sub-na-ziad');
  assert.equal(before.name_en_source, 'auto');
  const { setClientEnglishName } = require('../../lib/clientEnglishName');
  await setClientEnglishName(pool, { tenantId: T, subscriberId: 'sub-na-ziad', nameEn: 'Ziad Tarik' });
  assert.deepEqual(await subscriber('sub-na-ziad'), { name_en: 'Ziad Tarik', name_en_source: 'staff', name_en_auto: null });

  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch) VALUES ('sub-na-new', ?, 'رحمة وائل', '01019700059', 'ONLINE_EGYPT')", [T]);
  await pool.query("INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code) VALUES ('cc-na-new', ?, 'sub-na-new', 'co-na-1', 'NA-9-0001')", [T]);
  const res = await call('POST', '/api/admin/certificate-names/auto', { subscriberIds: ['sub-na-new'] });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.filled, 1);
  assert.deepEqual(await subscriber('sub-na-new'), { name_en: 'Rahma Wael', name_en_source: 'auto', name_en_auto: 'Rahma Wael' });
});
