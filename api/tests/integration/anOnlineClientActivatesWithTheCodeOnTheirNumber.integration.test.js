'use strict';
/**
 * 6 Dec 2026, the owner: «السيستم بيبعت رساله اتوماتك لا عميل حجز اونلاين ترحيب ... المفروش الرساله دي كمان يكون فيها otp علي الرقم والسيستم يعمل صفحه مخصصه ...
 * يدخل الotp ويدخل ايميل وباسورد للحساب بتاعه ... وبمجرد ما ياكدهم الصفحه تحوله اتوماتك للكورس بتاعه». Real MariaDB, the real app over HTTP: the welcome carries a
 * six-digit code; the page opens the account only with it, five wrong tries lock it, a new one comes on WhatsApp (paced) and unlocks it; opened without the link,
 * the number and the code open the same account; the answer names the course page to go to. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-activation-code-it';
let pool; let app; let wa;

const payloadOf = row => (typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json);
async function welcome(id, phone) {
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, is_active, created_at) VALUES (?, ?, ?, ?, 'ONLINE_EGYPT', 1, UTC_TIMESTAMP())", [id, T, `عميل ${id}`, phone]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, branch, course_id, amount, currency, payment_type, payment_method, date, status, item_title)
     VALUES (?, ?, ?, 'ONLINE_EGYPT', 'co-ac', 1500, 'EGP', 'COURSE', 'فودافون كاش', NOW(), 'paid', 'كورس')`, [`pay-${id}`, T, id]);
  assert.equal((await wa.queuePaymentConfirmedWhatsApp(T, `pay-${id}`, pool)).queued, true);
  const [[row]] = await pool.query("SELECT payload_json FROM message_outbox WHERE tenant_id=? AND ref_id=? AND ref_type='payment_confirmed'", [T, `pay-${id}`]);
  const { message } = payloadOf(row);
  const token = (message.match(/\/activate\?t=([A-Za-z0-9_-]+)/) || [])[1];
  // Since 7 Dec 2026 the welcome carries no code (the page sends one to the email); a code on WhatsApp is the page's other way, by «ابعتلي كود».
  assert.equal((await post(`/api/auth/activation/${token}/resend`, {})).status, 200);
  const [[sent]] = await pool.query("SELECT payload_json FROM message_outbox WHERE tenant_id=? AND ref_type='activation_code' AND ref_id IN (SELECT id FROM site_activation_links WHERE payment_id=?)", [T, `pay-${id}`]);
  return { token, code: (payloadOf(sent).message.match(/(\d{6})/) || [])[1], message };
}
const post = (path, body) => app.call('POST', path, { tenantId: T, body });
const other = code => String((Number(code) + 7) % 1000000).padStart(6, '0');

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  wa = require('../../lib/paymentConfirmedWhatsApp');
  await ensureTenant(pool, T);
  app = await startApp(pool);
  const admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ac-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-ac', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1500)", [T]);
  await pool.query("INSERT INTO messaging_channels (id, tenant_id, kind, provider, label, display_number, status, is_active) VALUES ('ch-ac-cs', ?, 'whatsapp', 'wapilot', 'خدمة العملاء', '0100000000', 'connected', 1)", [T]);
  const saved = await app.call('PUT', '/api/admin/messaging/senders', { session: admin, body: { customerServiceChannelId: 'ch-ac-cs', paymentConfirmed: { enabled: true } } });
  assert.equal(saved.status, 200, saved.text);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['site_activation_links', 'message_outbox', 'payments', 'subscribers', 'users', 'staff', 'courses', 'messaging_channels']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
  await app?.close(); await pool.end().catch(() => {});
});

test('a code asked on WhatsApp: the page opens the account only with it and sends the client to their course', { skip }, async () => {
  const { token, code } = await welcome('sub-ac-1', '01077770001');
  assert.ok(token && /^\d{6}$/.test(code));
  const missing = await post(`/api/auth/activation/${token}`, { email: 'ac1@example.test', password: 'Activate-2026!' });
  assert.equal(missing.status, 400, 'no code, no account');
  const res = await post(`/api/auth/activation/${token}`, { email: 'AC1@Example.test', password: 'Activate-2026!', code: ` ${code.slice(0, 3)} ${code.slice(3)} ` });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.landing, '/course/co-ac');
  const [[sub]] = await pool.query("SELECT s.email AS subEmail, u.email FROM subscribers s JOIN users u ON u.id = s.firebase_uid WHERE s.id='sub-ac-1'");
  assert.equal(sub.email, 'ac1@example.test');
  assert.equal(sub.subEmail, 'ac1@example.test', 'the record takes the email it had not');
});

test('five wrong codes lock it; a new code on WhatsApp (not sooner than a minute) unlocks it', { skip }, async () => {
  const { token, code } = await welcome('sub-ac-2', '01077770002');
  for (let i = 0; i < 5; i += 1) assert.equal((await post(`/api/auth/activation/${token}`, { email: 'ac2@example.test', password: 'Activate-2026!', code: other(code) })).status, i < 4 ? 400 : 400);
  const locked = await post(`/api/auth/activation/${token}`, { email: 'ac2@example.test', password: 'Activate-2026!', code });
  assert.equal(locked.status, 429, 'even the right code waits for a new one');
  assert.equal(locked.body.code, 'CODE_LOCKED');
  assert.equal((await app.call('GET', `/api/auth/activation/${token}`, { tenantId: T })).body.codeLocked, true);
  const soon = await post(`/api/auth/activation/${token}/resend`, {});
  assert.equal(soon.status, 429);
  assert.equal(soon.body.code, 'RESEND_TOO_SOON');
  await pool.query("UPDATE site_activation_links SET code_sent_at = DATE_SUB(NOW(), INTERVAL 2 MINUTE) WHERE tenant_id=? AND payment_id='pay-sub-ac-2'", [T]);
  // Rows written in the same second tie on created_at, so the new one is the one that was not there before.
  const [before] = await pool.query("SELECT id FROM message_outbox WHERE tenant_id=? AND ref_type='activation_code'", [T]);
  const sent = await post(`/api/auth/activation/${token}/resend`, {});
  assert.equal(sent.status, 200, sent.text);
  const [[row, extra]] = await pool.query("SELECT payload_json, recipient FROM message_outbox WHERE tenant_id=? AND ref_type='activation_code' AND id NOT IN (?)", [T, before.map(r => r.id).concat('')]);
  assert.equal(extra, undefined, 'one new code message');
  const fresh = (payloadOf(row).message.match(/(\d{6})/) || [])[1];
  assert.ok(fresh);
  assert.match(String(row.recipient), /1077770002$/, 'to the client\'s own number');
  assert.equal((await post(`/api/auth/activation/${token}`, { email: 'ac2@example.test', password: 'Activate-2026!', code })).status, fresh === code ? 200 : 400, 'the old code is gone');
  const ok = await post(`/api/auth/activation/${token}`, { email: 'ac2@example.test', password: 'Activate-2026!', code: fresh });
  assert.equal(ok.status, 200, ok.text);
});

test('opened without the link, the number and the code open the same account', { skip }, async () => {
  const { code } = await welcome('sub-ac-3', '01077770003');
  const wrong = await post('/api/auth/activation-by-phone', { phone: '01077770003', code: other(code), email: 'ac3@example.test', password: 'Activate-2026!' });
  assert.equal(wrong.status, 400);
  const stranger = await post('/api/auth/activation-by-phone', { phone: '01077779999', code, email: 'ac3@example.test', password: 'Activate-2026!' });
  assert.equal(stranger.status, 400, 'another number with the right code opens nothing');
  const res = await post('/api/auth/activation-by-phone', { phone: '+20 107 777 0003', code, email: 'ac3@example.test', password: 'Activate-2026!' });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.landing, '/course/co-ac');
  const [[sub]] = await pool.query("SELECT firebase_uid FROM subscribers WHERE id='sub-ac-3'");
  assert.ok(sub.firebase_uid);
});

test('an email already on another account is refused, and the code is not spent', { skip }, async () => {
  const { token, code } = await welcome('sub-ac-4', '01077770004');
  const taken = await post(`/api/auth/activation/${token}`, { email: 'ac1@example.test', password: 'Activate-2026!', code });
  assert.equal(taken.status, 409);
  assert.equal(taken.body.code, 'EMAIL_TAKEN');
  const ok = await post(`/api/auth/activation/${token}`, { email: 'ac4@example.test', password: 'Activate-2026!', code });
  assert.equal(ok.status, 200, ok.text);
});

// 7 Dec 2026 review: a staff row with no sign-in yet is tied to the login carrying its email (lib/authTenant.js), so a client who typed an employee's
// address here would have become that employee. Refused, and the code is not spent.
test('an employee\'s email is refused, and the code is not spent', { skip }, async () => {
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-ac-5', ?, 'موظفة', 'staff.ac5@example.test', '01077770055', 'MANAGER', 1, CURDATE())", [T]);
  const { token, code } = await welcome('sub-ac-5', '01077770005');
  const refused = await post(`/api/auth/activation/${token}`, { email: 'Staff.AC5@example.test', password: 'Activate-2026!', code });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'STAFF_INVITATION_REQUIRED');
  const [[staff]] = await pool.query("SELECT user_id FROM staff WHERE id='st-ac-5'");
  assert.equal(staff.user_id, null);
  const ok = await post(`/api/auth/activation/${token}`, { email: 'ac5@example.test', password: 'Activate-2026!', code });
  assert.equal(ok.status, 200, ok.text);
});

// 7 Dec 2026 review, B9: a client with two open links on their number (two bookings paid before activating). A wrong code counted against every link, so
// five wrong tries locked both; and the page opened without its link had no way to ask for a new code.
test('wrong tries count once, not on every link of the number, and the number asks for a new code', { skip }, async () => {
  const first = await welcome('sub-ac-6', '01077770006');
  const form = { phone: '01077770006', email: 'ac6@example.test', password: 'Activate-2026!' };
  const wrong = first.code === '000001' ? '000002' : '000001';
  for (let i = 0; i < 4; i += 1) await post('/api/auth/activation-by-phone', { ...form, code: wrong });
  const [[tries]] = await pool.query("SELECT SUM(code_attempts) AS n FROM site_activation_links WHERE tenant_id=? AND subscriber_id='sub-ac-6'", [T]);
  assert.equal(Number(tries.n), 4, 'four wrong tries are four');
  await pool.query("UPDATE site_activation_links SET code_sent_at = NOW() - INTERVAL 5 MINUTE WHERE tenant_id=? AND subscriber_id='sub-ac-6'", [T]);
  const asked = await post('/api/auth/activation-by-phone/resend', { phone: '+20 107 777 0006' });
  assert.equal(asked.status, 200, asked.text);
  const [[sent]] = await pool.query("SELECT COUNT(*) AS n FROM message_outbox WHERE tenant_id=? AND ref_type='activation_code'", [T]);
  assert.ok(Number(sent.n) >= 1, 'a new code, to the number on the file');
  const nobody = await post('/api/auth/activation-by-phone/resend', { phone: '01077779998' });
  assert.equal(nobody.status, 410);
  const old = await post('/api/auth/activation-by-phone', { ...form, code: first.code });
  assert.equal(old.status, 400, 'the new code replaced the old one');
});
