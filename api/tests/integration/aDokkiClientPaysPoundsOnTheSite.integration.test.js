'use strict';
/**
 * 1 Dec 2026, the owner: a Dokki client never pays the site in another currency — the order, the receipt, the card, the link, the instalment — and is priced in pounds wherever
 * they are; money a card already took is recorded and told to the accounts. A foreign Dokki client's certificate is the list's riyals or dollars at the rate, fixed when the
 * request is made. Also: an instalment paid after its plan was closed opens nothing; a new order never writes over another. Real MariaDB. Only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';

process.env.PAYMENT_LINKS_ENABLED = 'true';
process.env.PAYMENT_LINK_CHECKOUT_URL_TEMPLATE = 'https://example.test/pay/{token}';
process.env.GEO_DEFAULT_COUNTRY_CODE = 'SA'; // the visitor is abroad
const { startApp, signInCustomer, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-default';
let pool; let app; let dokki; let online; let admin;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const settings = rates => require('../../lib/tenantSettings').setTenantSetting('content', {
  extra_cert_pricing: JSON.stringify({ AIN_SHAMS: { egyptianEGP: 1000, residentEGP: 1500, residentSAR: 200, foreignUSD: 60 }, INSTITUTE: { egyptianEGP: 500, residentEGP: 500, residentSAR: 100, foreignUSD: 30 } }), 'exchange.updated_at': new Date().toISOString(), ...rates,
}, { tenantId: T, actorId: 'it' });
const checkout = (session, extra = {}) => app.call('POST', '/api/public/checkout-intent', { session, body: {
  itemId: 'co-dp', itemType: 'course', itemTitle: 'كورس', customerName: 'عميلة', customerEmail: session.email, customerPhone: '01012345678', payMode: 'cash', ...extra } });
const order = (id, fields = {}) => pool.query(
  "INSERT INTO orders (id, tenant_id, subscriber_id, type, item_id, item_title, amount, currency, status, payment_method, customer_name, customer_email, notes, created_at) VALUES (?, ?, ?, ?, ?, 'بند', ?, ?, 'pending', 'paymob', 'عميلة', NULL, ?, NOW())",
  [id, T, fields.sub || 'sub-dp', fields.type || 'COURSE', fields.item || 'co-dp', fields.amount || 100, fields.currency || 'SAR', fields.notes || '{}']);
const notes = async () => (await pool.query("SELECT message FROM notifications WHERE tenant_id=? AND title LIKE '%مراجعة الحسابات%' ORDER BY created_at", [T]))[0].map(row => row.message);
const settle = () => new Promise(resolve => setTimeout(resolve, 150));

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar, price_usd) VALUES ('co-dp', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 3000, 400, 100)", [T]);
  app = await startApp(pool);
  dokki = await signInCustomer(pool, app, { tenantId: T, id: 'sub-dp', phone: '01066650001' });
  online = await signInCustomer(pool, app, { tenantId: T, id: 'sub-on', phone: '01066650002' });
  await pool.query("UPDATE subscribers SET branch='DAQQI', branch_id='branch-daqqi' WHERE id='sub-dp'");
  await pool.query("UPDATE subscribers SET branch='ONLINE_SAUDI', branch_id='branch-online-saudi' WHERE id='sub-on'");
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-dp', role: 'ADMIN' });
  await settings({ 'exchange.sar_to_egp': '13', 'exchange.usd_to_egp': '50' });
  for (const sub of ['sub-dp', 'sub-on']) {
    await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES (UUID(), ?, ?, 'co-dp', 'active', 'full', NOW())", [T, sub]);
    await pool.query("INSERT INTO course_completions (id, certificate_code, tenant_id, subscriber_id, course_id, status, completed_at) VALUES (UUID(), ?, ?, ?, 'co-dp', 'active', NOW())", [`cc-${sub}`, T, sub]);
    await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, course_expected, payment_type, payment_method, status) VALUES (?, ?, ?, 'co-dp', NOW(), ?, 3000, 'EGP', 3000, 3000, 'COURSE', 'x', 'paid')", [`p-${sub}`, T, sub, sub === 'sub-dp' ? 897001 : 897002]);
  }
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('abroad, a Dokki client is priced and charged in pounds; an online client in the currency of where they are', { skip }, async () => {
  const mine = await checkout(dokki);
  assert.equal(mine.status, 200, mine.text);
  assert.equal(mine.body.currency, 'EGP');
  assert.ok(mine.body.amount > 2000, 'the pound price');
  assert.equal((await app.call('GET', '/api/public/client-context', { session: dokki })).body.currency, 'EGP');
  assert.equal((await app.call('POST', '/api/public/price-quote', { session: dokki, body: { itemType: 'course', itemId: 'co-dp' } })).body.currency, 'EGP');
  const theirs = await checkout(online);
  assert.deepEqual([theirs.status, theirs.body.currency], [200, 'SAR'], theirs.text);
  assert.equal((await app.call('GET', '/api/public/client-context', { session: online })).body.currency, 'SAR');
});

test('an order already open in riyals is refused at the receipt and at the card; an online client\'s is taken', { skip }, async () => {
  const { assertOrderCurrency, branchOfClient } = require('../../lib/branchCurrency');
  await order('o-sar');
  const proof = await app.call('POST', '/api/me/payment-proof', { session: dokki, body: { order_id: 'o-sar', payment_method: 'instapay' } });
  assert.deepEqual([proof.status, proof.body.code], [400, 'DOKKI_POUNDS_ONLY'], proof.text);
  const row = await one("SELECT * FROM orders WHERE id='o-sar'");
  await assert.rejects(assertOrderCurrency(pool, { tenantId: T, order: row }), e => e.code === 'DOKKI_POUNDS_ONLY');
  await order('o-on', { sub: 'sub-on' });
  await assertOrderCurrency(pool, { tenantId: T, order: await one("SELECT * FROM orders WHERE id='o-on'") });
  assert.equal(await branchOfClient(pool, { tenantId: T, phone: '+201066650001' }), 'DAQQI', 'a guest with the number of a Dokki client');
  assert.equal(await branchOfClient(pool, { tenantId: 'another-tenant', phone: '01066650001' }), null);
});

test('a payment link of a Dokki client is made in pounds', { skip }, async () => {
  const link = currency => app.call('POST', '/api/admin/payment-links', { session: admin, body: { item_type: 'course', item_id: 'co-dp', amount: 100, currency, subscriber_id: 'sub-dp' } });
  assert.equal((await link('SAR')).body.code, 'DOKKI_POUNDS_ONLY');
  assert.equal((await link('EGP')).status, 200);
});

test('money a card already took is recorded whatever its currency, and the accounts are told', { skip }, async () => {
  const { finalisePaymobOrder } = require('../../lib/paymobFinalise');
  const done = await finalisePaymobOrder('o-sar', 'txn-dp-1', { amountCents: 10000, currency: 'SAR' }, T);
  assert.equal(done.found, true);
  assert.equal((await one("SELECT status FROM payments WHERE id='paymob-o-sar'")).status, 'paid');
  // The notice is written after the answer: waited for, not timed (a busy machine took 2.7 s).
  for (let i = 0; i < 100 && !(await notes()).length; i += 1) await settle();
  assert.match((await notes()).join('\n'), /عميل الدقي دفع بالكارت بـSAR/);
});

test('a foreign Dokki client\'s certificate is the rate\'s pounds, and a later rate leaves it', { skip }, async () => {
  const made = await app.call('POST', '/api/me/certificate-request', { session: dokki, body: { type: 'AIN_SHAMS', courseId: 'co-dp', nationality: 'SAUDI_RESIDENT' } });
  assert.deepEqual([made.status, made.body.price, made.body.currency], [200, 2600, 'EGP'], made.text);
  await settings({ 'exchange.sar_to_egp': '20', 'exchange.usd_to_egp': '50' });
  const line = (await app.call('GET', '/api/admin/clients/sub-dp/money', { session: admin })).body.certificates.find(c => c.id === made.body.id);
  assert.deepEqual([line.agreed, line.currency], [2600, 'EGP']);
  const pay = await checkout(dokki, { itemId: made.body.id, itemType: 'certificate' });
  assert.deepEqual([pay.status, Number(pay.body.amount), pay.body.currency], [200, 2600, 'EGP'], pay.text);
});

test('an Egyptian Dokki client abroad pays the Egyptian price; an online client is as before', { skip }, async () => {
  const mine = await app.call('POST', '/api/me/certificate-request', { session: dokki, body: { type: 'INSTITUTE', courseId: 'co-dp', nationality: 'EGYPTIAN' } });
  assert.deepEqual([mine.body.price, mine.body.currency], [500, 'EGP'], mine.text);
  const theirs = await app.call('POST', '/api/me/certificate-request', { session: online, body: { type: 'INSTITUTE', courseId: 'co-dp', nationality: 'EGYPTIAN' } });
  assert.deepEqual([theirs.body.price, theirs.body.currency], [100, 'SAR'], theirs.text);
});

test('the desk changes the nationality: the pounds of the new one, fixed; with no rate it is said and nothing is written', { skip }, async () => {
  const { id } = await one("SELECT id FROM certificate_requests WHERE subscriber_id='sub-dp' AND type='INSTITUTE'");
  const edit = nationality => app.call('PUT', `/api/admin/certificate-requests/${id}/details`, { session: admin, body: { nationality } });
  const changed = await edit('INTERNATIONAL');
  assert.equal(changed.status, 200, changed.text);
  const now = await one('SELECT price, currency FROM certificate_requests WHERE id=?', [id]);
  assert.deepEqual([Number(now.price), now.currency], [1500, 'EGP']);
  await settings({ 'exchange.sar_to_egp': '', 'exchange.usd_to_egp': '50' });
  const refused = await edit('SAUDI_RESIDENT');
  assert.deepEqual([refused.status, refused.body.code], [409, 'CERTIFICATE_RATE_MISSING'], refused.text);
  assert.equal((await one('SELECT nationality FROM certificate_requests WHERE id=?', [id])).nationality, 'INTERNATIONAL');
});

test('a certificate opened by a Dokki payment is priced the same', { skip }, async () => {
  const { decideCertificatePrice, applyCertificatePayment } = require('../../lib/certificatePayments');
  await settings({ 'exchange.sar_to_egp': '13', 'exchange.usd_to_egp': '50' });
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, nationality, is_active, created_at) VALUES ('sub-dp2', ?, 'عميل', '01066650003', 'DAQQI', 'branch-daqqi', 'SAUDI_RESIDENT', 1, NOW())", [T]);
  const decided = await decideCertificatePrice(pool, T, { subscriberId: 'sub-dp2', type: 'AIN_SHAMS', currency: 'EGP', nationality: 'SAUDI_RESIDENT', stated: 2600 });
  assert.deepEqual([decided.price, decided.own], [2600, false]);
  await applyCertificatePayment({ certificate_request_id: 'cr-dp2', subscriber_id: 'sub-dp2', cert_type: 'AIN_SHAMS', amount: 1000, currency: 'EGP', is_installment: 1, price: decided.price }, pool, T);
  const row = await one("SELECT price+0 AS price, paid_amount+0 AS paid, status FROM certificate_requests WHERE id='cr-dp2'");
  assert.deepEqual([Number(row.price), Number(row.paid), row.status], [2600, 1000, 'PRICED']);
  assert.equal(Number((await one("SELECT agreed_price FROM client_item_money WHERE item_key='cert:cr-dp2'")).agreed_price), 2600);
});

test('an instalment paid by card after its course was taken off: recorded, opens nothing, the accounts are told; not paid before that', { skip }, async () => {
  const { assertPlanStillOpen } = require('../../lib/planEntryPayment');
  const { finalisePaymobOrder } = require('../../lib/paymobFinalise');
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-gone', ?, 'كورس اتشال', '', '', '', '', 'GENERAL', 'RECORDED', 2000)", [T]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES ('en-gone', ?, 'sub-on', 'co-gone', 'active', 'limited', NOW())", [T]);
  await pool.query(`INSERT INTO installment_plans (id, tenant_id, subscriber_id, course_id, title, total_amount, currency, installments_count, installment_amounts, due_dates, paid_dates, paid_amounts, payment_ids, paid_count, status)
     VALUES ('plan-gone', ?, 'sub-on', 'co-gone', 'خطة', 2000, 'EGP', 2, '[1000,1000]', '["2026-11-01","2026-12-01"]', '[null,null]', '[null,null]', '[null,null]', 0, 'active')`, [T]);
  const planNotes = JSON.stringify({ payMode: require('../../lib/planEntryPayment').PLAN_ENTRY_MODE, planId: 'plan-gone', entryIndex: 0 });
  await order('o-gone', { sub: 'sub-on', item: 'co-gone', amount: 1000, currency: 'EGP', notes: planNotes });
  await assertPlanStillOpen(pool, { tenantId: T, notes: planNotes });
  await require('../../lib/clientCourseActions').removeClientCourse(pool, { tenantId: T, subscriber: { id: 'sub-on', branch_id: 'branch-online-saudi' }, item: 'co-gone', reason: 'خطأ', actor: 'مدير' });
  await assert.rejects(assertPlanStillOpen(pool, { tenantId: T, notes: planNotes }), e => e.code === 'PLAN_CLOSED');
  const proof = await app.call('POST', '/api/me/payment-proof', { session: online, body: { order_id: 'o-gone', payment_method: 'instapay' } });
  assert.deepEqual([proof.status, proof.body.code], [409, 'PLAN_CLOSED'], proof.text);
  await finalisePaymobOrder('o-gone', 'txn-gone', { amountCents: 100000, currency: 'EGP' }, T);
  assert.equal((await one("SELECT status FROM payments WHERE id='paymob-o-gone'")).status, 'paid');
  assert.equal((await one("SELECT status FROM enrollments WHERE id='en-gone'")).status, 'removed', 'the course stays off');
  assert.equal((await one("SELECT status FROM installment_plans WHERE id='plan-gone'")).status, 'cancelled');
  await settle();
  assert.match((await notes()).join('\n'), /خطته اتقفلت/);
});

test('a card payment a certificate cannot take is told to the accounts', { skip }, async () => {
  const { finalisePaymobOrder } = require('../../lib/paymobFinalise');
  await order('o-nocert', { sub: 'sub-on', type: 'CERTIFICATE', item: 'cr-missing', currency: 'EGP' });
  await finalisePaymobOrder('o-nocert', 'txn-nocert', { amountCents: 10000, currency: 'EGP' }, T);
  assert.equal((await one("SELECT status FROM payments WHERE id='paymob-o-nocert'")).status, 'paid');
  await settle();
  assert.match((await notes()).join('\n'), /شهادة اتدفعت بالكارت/);
});

test('a new order on the administration\'s route never writes over an order', { skip }, async () => {
  const add = id => app.call('POST', '/api/admin/orders', { session: admin, body: { id, item_id: 'co-dp', item_title: 'كورس', amount: 10, subscriber_id: 'sub-on', notes: 'x' } });
  const refused = await add('o-gone');
  assert.deepEqual([refused.status, refused.body.code], [409, 'ORDER_ID_TAKEN'], refused.text);
  assert.equal((await one("SELECT status FROM orders WHERE id='o-gone'")).status.toLowerCase(), 'paid');
  assert.equal((await add('o-fresh')).status, 200, 'and one that is new is written (it answered 500)');
});

test('the old foreign requests of Dokki: listed first, then in pounds with the price fixed; one with money on it is left', { skip }, async () => {
  await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, paid_amount, currency, nationality, tenant_id, requested_at) VALUES ('cr-old-1','OLD1','sub-dp','AIN_SHAMS','PRICED',200,0,'SAR','SAUDI_RESIDENT',?,NOW()),('cr-old-2','OLD2','sub-dp','AIN_SHAMS','PRICED',200,50,'SAR','SAUDI_RESIDENT',?,NOW())", [T, T]);
  const tool = (...extra) => require('node:child_process').spawnSync(process.execPath, [require('node:path').join(__dirname, '..', '..', 'tools', 'dokki-foreign-certificates.cjs'), T, ...extra], { env: process.env, encoding: 'utf8', cwd: require('node:os').tmpdir() });
  const dry = tool();
  assert.equal(dry.status, 0, dry.stderr);
  assert.ok(/CONVERT.*cr-old-1.*2600 EGP/.test(dry.stdout) && /PERSON.*cr-old-2/.test(dry.stdout), dry.stdout);
  assert.equal((await one("SELECT currency FROM certificate_requests WHERE id='cr-old-1'")).currency, 'SAR');
  assert.equal(tool('--apply').status, 0);
  const row = await one("SELECT currency, price FROM certificate_requests WHERE id='cr-old-1'");
  assert.deepEqual([row.currency, Number(row.price)], ['EGP', 2600]);
  assert.equal((await one("SELECT currency FROM certificate_requests WHERE id='cr-old-2'")).currency, 'SAR');
});
