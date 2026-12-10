'use strict';
/**
 * 4 Dec 2026, the owner: «مع كل حجز اونلاين جديد نبعتله رساله ترحيبيه وفيها لينك … بمجرد الدخول يدخل علي صفحه الكورس بتاعه … وتعرفه دفع كام من اجمالي
 * الكورس كام». The first confirmed payment of an online client for a course is welcomed with what they paid of its total and a link of their own that
 * lands on the course page; a second payment for the same course is not a new booking. Fake provider, real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-welcome-it';
let pool; let app; let admin;

const payloadOf = row => (typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json);
const outboxOf = async paymentId => (await pool.query("SELECT * FROM message_outbox WHERE tenant_id=? AND ref_type='payment_confirmed' AND ref_id=?", [T, paymentId]))[0];
const waitOutbox = async paymentId => {
  for (let tries = 0; tries < 40; tries++) {
    const rows = await outboxOf(paymentId);
    if (rows.length) return rows;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return [];
};
async function pendingPayment(id, subscriberId, amount) {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, amount_egp, currency, payment_type, payment_method, date, status, item_title, course_expected)
     VALUES (?, ?, ?, 'ONLINE_EGYPT', 'co-welcome', ?, ?, 'EGP', 'COURSE', 'فودافون كاش', NOW(), 'pending', 'دبلومة الإرشاد', 4500)`, [id, T, subscriberId, amount, amount]);
}
const confirm = id => app.call('PATCH', `/api/admin/payments/${id}/status`, { session: admin, body: { status: 'paid' } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-welcome-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES ('co-welcome', ?, 'دبلومة الإرشاد', '', '', '', '', 'GENERAL', 'RECORDED', 4500)`, [T]);
  await pool.query(
    `INSERT INTO messaging_channels (id, tenant_id, kind, provider, label, display_number, status, is_active) VALUES ('ch-welcome-cs', ?, 'whatsapp', 'wapilot', 'خدمة العملاء', '0100000000', 'connected', 1)`, [T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, is_active, created_at) VALUES ('sub-welcome', ?, 'سارة أحمد', '01055560001', 'welcome@example.test', 'ONLINE_EGYPT', 1, UTC_TIMESTAMP())`, [T]);
  // Payment messages stay off; only the welcome is switched on.
  const saved = await app.call('PUT', '/api/admin/messaging/senders', { session: admin, body: {
    customerServiceChannelId: 'ch-welcome-cs',
    messages: [{ id: 'online-welcome', name: 'ترحيب', trigger: 'online_welcome', enabled: true, audience: 'online', sender: 'customerService', templates: [] }],
  } });
  assert.equal(saved.status, 200, saved.text);
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the first payment for an online course is welcomed with paid of total and a link that lands on the course', { skip }, async () => {
  await pendingPayment('pay-welcome-1', 'sub-welcome', 1500);
  assert.equal((await confirm('pay-welcome-1')).status, 200);
  const rows = await waitOutbox('pay-welcome-1');
  assert.equal(rows.length, 1);
  const payload = payloadOf(rows[0]);
  assert.equal(payload.category, 'online_welcome', 'its own switch, apart from payment messages and the new-subscriber greeting');
  assert.equal(rows[0].channel_id, 'ch-welcome-cs');
  assert.match(payload.message, /سارة/);
  assert.match(payload.message, /دفعت 1,500 ج\.م من إجمالي 4,500 ج\.م، والمتبقي 3,000 ج\.م/);
  const token = /\/activate\?t=([A-Za-z0-9_-]+)/.exec(payload.message)?.[1];
  assert.ok(token, payload.message);
  const shown = await app.call('GET', `/api/auth/activation/${token}`, { tenantId: T });
  assert.equal(shown.status, 200, shown.text);
  assert.equal(shown.body.landing, '/course/co-welcome');
});

test('a second payment for the same course is not a new booking: no welcome, and payment messages are off', { skip }, async () => {
  await pendingPayment('pay-welcome-2', 'sub-welcome', 1000);
  assert.equal((await confirm('pay-welcome-2')).status, 200);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal((await outboxOf('pay-welcome-2')).length, 0);
});

test('a certificate payment carries its course but is no booking: no welcome', { skip }, async () => {
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, is_active, created_at) VALUES ('sub-welcome-cert', ?, 'هدى علي', '01055560002', 'welcome2@example.test', 'ONLINE_EGYPT', 1, UTC_TIMESTAMP())`, [T]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, amount_egp, currency, payment_type, payment_method, date, status, item_title)
     VALUES ('pay-welcome-cert', ?, 'sub-welcome-cert', 'ONLINE_EGYPT', 'co-welcome', 600, 600, 'EGP', 'CERTIFICATE', 'فودافون كاش', NOW(), 'pending', 'شهادة')`, [T]);
  assert.equal((await confirm('pay-welcome-cert')).status, 200);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal((await outboxOf('pay-welcome-cert')).length, 0);
});

// 10 Dec 2026, the owner: a client who paid 1,000 of a 3,600 track was told «كده الكورس متدفع كله». A track's money line is keyed «bundle:<id>», and a course
// bought inside a track is counted on the track's line: neither matched, so the paid amount was taken for the whole price.
test('a track\'s first payment, and a course paid inside a track, are told what is left — never «paid in full» on a part payment', { skip }, async () => {
  await pool.query("INSERT INTO bundles (id, tenant_id, title, description, price_egp) VALUES ('bu-welcome', ?, 'مسار الإرشاد', '', 3600)", [T]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-welcome-in', ?, 'كورس في المسار', '', '', '', '', 'GENERAL', 'RECORDED', 1800)", [T]);
  await pool.query("INSERT INTO bundle_courses (bundle_id, course_id, tenant_id) VALUES ('bu-welcome', 'co-welcome-in', ?)", [T]);
  for (const [sub, phone, column, item, payment] of [['sub-welcome-tr', '01055560003', 'bundle_id', 'bu-welcome', 'pay-welcome-tr'], ['sub-welcome-in', '01055560004', 'course_id', 'co-welcome-in', 'pay-welcome-in']]) {
    await pool.query(`INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, is_active, created_at) VALUES (?, ?, 'منى سعيد', ?, ?, 'ONLINE_EGYPT', 1, UTC_TIMESTAMP())`, [sub, T, phone, `${sub}@example.test`]);
    if (column === 'course_id') await pool.query("INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price) VALUES (?, ?, 'bundle:bu-welcome', 3600)", [T, sub]).catch(() => {});
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, branch, ${column}, amount, amount_egp, currency, payment_type, payment_method, date, status, item_title, course_expected)
       VALUES (?, ?, ?, 'ONLINE_EGYPT', ?, 1000, 1000, 'EGP', 'COURSE', 'فودافون كاش', NOW(), 'pending', 'مسار الإرشاد', 3600)`, [payment, T, sub, item]);
    assert.equal((await confirm(payment)).status, 200);
    const rows = await waitOutbox(payment);
    assert.equal(rows.length, 1, payment);
    const { message } = payloadOf(rows[0]);
    assert.doesNotMatch(message, /متدفع كله/, message);
    assert.match(message, /دفعت 1,000 ج\.م من إجمالي 3,600 ج\.م، والمتبقي 2,600 ج\.م/, message);
  }
});
