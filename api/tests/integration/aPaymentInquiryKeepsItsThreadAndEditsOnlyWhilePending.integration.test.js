'use strict';
/**
 * 4 Dec 2026, the owner: «لما بنبعت استفسار لازم يظهر الرد والاستفسارات القديمه علي نفس التحويل … لما نطلب تعديل دفعه لموظف يبقي في امكانيه للموظف انه يعمل تعديل طول
 * ما الدفعه قيد المراجعه لكن بمجرد انها تكون موكدة خلاص ممنوع التعديل». And the client's certificate name, one value for the desk and the client's page.
 * Real app and MariaDB (migration 468). Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-pay-inquiry-it';
let pool; let app; let accountant; let seller; let other;

async function payment(id, status = 'pending') {
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, staff_id, staff_name, created_at)
     VALUES (?, ?, 'sub-piq-1', 500, 500, 'EGP', ?, 'OTHER', 'instapay', NOW(), 'branch-online-egypt', 'st-piq-sales', 'البائع', NOW())`, [id, T, status]);
}
const ask = (id, kind, body) => app.call('POST', `/api/admin/payments/${id}/inquiry`, { session: accountant, body: { kind, body } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-piq-1', ?, 'منى أحمد علي حسن', '01066600888', 'piq1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  accountant = await signInStaff(pool, app, { tenantId: T, id: 'st-piq-acc', role: 'ACCOUNTANT', name: 'المحاسب', permissions: ['manage_financial', 'confirm_transfers', 'view_financial'] });
  seller = await signInStaff(pool, app, { tenantId: T, id: 'st-piq-sales', role: 'SALES', name: 'البائع' });
  other = await signInStaff(pool, app, { tenantId: T, id: 'st-piq-other', role: 'SALES', name: 'زميل' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('an inquiry and its answer stay on the payment, and the accountant reads them together', { skip }, async () => {
  await payment('piq-a');
  const sent = await ask('piq-a', 'question', 'رقم العملية ناقص');
  assert.equal(sent.status, 200, sent.text);
  const [[mine]] = await pool.query("SELECT id FROM staff_messages WHERE tenant_id=? AND staff_id='st-piq-sales' AND payment_id='piq-a' LIMIT 1", [T]);
  assert.ok(mine, 'the employee got it on their thread, tied to the payment');
  const reply = await app.call('POST', '/api/staff/me/messages', { session: seller, body: { scope: `reply:${mine.id}`, body: 'رقم العملية 12345' } });
  assert.equal(reply.status, 200, reply.text);
  const thread = await app.call('GET', '/api/admin/payments/piq-a/inquiries', { session: accountant });
  assert.equal(thread.status, 200, thread.text);
  const kinds = thread.body.items.map(item => item.kind);
  assert.deepEqual(kinds, ['question', 'reply']);
  assert.match(thread.body.items[1].body, /12345/);
  // Another employee reads nothing of it.
  const stranger = await app.call('GET', '/api/admin/payments/piq-a/inquiries', { session: other });
  assert.equal(stranger.status, 403, stranger.text);
});

// 17 Dec 2026, the owner: «ازاي موظف يقدر يعدل الفواتير بعد رفعها؟ دي صلاحيه الادارة فقط». Asked to correct it, the employee answers in words; the management corrects.
test('asked to correct it, the employee answers the inquiry and cannot change the payment, waiting or confirmed', { skip }, async () => {
  await payment('piq-b');
  const before = await app.call('PATCH', '/api/admin/payments/piq-b', { session: seller, body: { reason: 'تصحيح', amount: 450 } });
  assert.equal(before.status, 403, before.text);
  const sent = await ask('piq-b', 'edit', 'المبلغ غلط');
  assert.equal(sent.status, 200, sent.text);
  const edited = await app.call('PATCH', '/api/admin/payments/piq-b', { session: seller, body: { reason: 'تصحيح', amount: 450 } });
  assert.equal(edited.status, 403, edited.text);
  assert.equal(edited.body.code, 'MANAGEMENT_ONLY');
  const [[still]] = await pool.query("SELECT amount FROM payments WHERE tenant_id=? AND id='piq-b'", [T]);
  assert.equal(Number(still.amount), 500, 'the payment is as it was recorded');
  await payment('piq-c', 'paid');
  await ask('piq-c', 'edit', 'راجع التاريخ');
  const locked = await app.call('PATCH', '/api/admin/payments/piq-c', { session: seller, body: { reason: 'تصحيح', amount: 400 } });
  assert.equal(locked.status, 403, locked.text);
  const colleague = await app.call('PATCH', '/api/admin/payments/piq-b', { session: other, body: { reason: 'x', amount: 1 } });
  assert.equal(colleague.status, 403, colleague.text);
});

test('the client\'s certificate name typed on their page reaches their certificates not printed yet, and a printed one keeps its own', { skip }, async () => {
  await pool.query(
    `INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, tenant_id, requested_at, name_ar)
     VALUES ('cr-piq-1', 'PIQ-1', 'sub-piq-1', 'INSTITUTE', 'PAID', ?, NOW(), 'منى أحمد'),
            ('cr-piq-2', 'PIQ-2', 'sub-piq-1', 'INSTITUTE', 'DELIVERED', ?, NOW(), 'منى أحمد')`, [T, T]);
  const saved = await app.call('PUT', '/api/admin/subscribers/sub-piq-1/certificate-data', { session: accountant, body: { nameAr: 'منى أحمد علي' } });
  assert.equal(saved.status, 200, saved.text);
  const [[client]] = await pool.query("SELECT name_ar FROM subscribers WHERE id='sub-piq-1' AND tenant_id=?", [T]);
  assert.equal(client.name_ar, 'منى أحمد علي');
  const [rows] = await pool.query("SELECT id, name_ar FROM certificate_requests WHERE tenant_id=? ORDER BY id", [T]);
  assert.deepEqual(rows.map(row => [row.id, row.name_ar]), [['cr-piq-1', 'منى أحمد علي'], ['cr-piq-2', 'منى أحمد']]);
  const read = await app.call('GET', '/api/admin/subscribers/sub-piq-1/certificate-data', { session: accountant });
  assert.equal(read.status, 200, read.text);
  assert.equal(read.body.nameAr, 'منى أحمد علي');
});

// The Ops review of 4 Dec 2026, each finding as it was reproduced.
test('every answer is listed, not one per question', { skip }, async () => {
  await payment('piq-r');
  await ask('piq-r', 'question', 'مين حوّل؟');
  const [[mine]] = await pool.query("SELECT id FROM staff_messages WHERE tenant_id=? AND staff_id='st-piq-sales' AND payment_id='piq-r' LIMIT 1", [T]);
  for (const text of ['الرد الأول', 'الرد التاني']) {
    const sent = await app.call('POST', '/api/staff/me/messages', { session: seller, body: { scope: `reply:${mine.id}`, body: text } });
    assert.equal(sent.status, 200, sent.text);
  }
  const thread = await app.call('GET', '/api/admin/payments/piq-r/inquiries', { session: accountant });
  assert.deepEqual(thread.body.items.map(item => item.kind), ['question', 'reply', 'reply']);
});

test('the payment the management corrected keeps its thread; the asked employee moves nothing', { skip }, async () => {
  const admin = await signInStaff(pool, app, { tenantId: T, id: 'st-piq-adm', role: 'ADMIN', name: 'الأدمن', permissions: ['manage_financial', 'view_financial'] });
  await payment('piq-t');
  await ask('piq-t', 'edit', 'المبلغ غلط');
  const moved = await app.call('PATCH', '/api/admin/payments/piq-t', { session: seller, body: { reason: 'نقل', branch: 'DAQQI' } });
  assert.equal(moved.status, 403, moved.text);
  assert.equal(moved.body.code, 'MANAGEMENT_ONLY');
  const fixed = await app.call('PATCH', '/api/admin/payments/piq-t', { session: admin, body: { reason: 'تصحيح', amount: 420 } });
  assert.equal(fixed.status, 200, fixed.text);
  const thread = await app.call('GET', `/api/admin/payments/${fixed.body.newId}/inquiries`, { session: accountant });
  assert.equal(thread.status, 200, thread.text);
  assert.equal(thread.body.items.length, 1, 'the edit request moved with the payment');
  assert.equal(thread.body.editOpen, true);
});

test('someone who corrects payments anyway is not locked out of their own confirmed one by an edit request', { skip }, async () => {
  const second = await signInStaff(pool, app, { tenantId: T, id: 'st-piq-acc2', role: 'MANAGER', name: 'مدير تاني', permissions: ['manage_financial', 'confirm_transfers', 'view_financial'] });
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, staff_id, staff_name, created_at)
     VALUES ('piq-m', ?, 'sub-piq-1', 500, 500, 'EGP', 'paid', 'OTHER', 'instapay', NOW(), 'branch-online-egypt', 'st-piq-acc2', 'مدير تاني', NOW())`, [T]);
  await ask('piq-m', 'edit', 'راجعها');
  const res = await app.call('PATCH', '/api/admin/payments/piq-m', { session: second, body: { reason: 'تصحيح الملاحظة', note: 'ملاحظة' } });
  assert.notEqual(res.body?.code, 'CONFIRMED_LOCKED', res.text);
  assert.equal(res.status, 200, res.text);
});

test('an old two-word certificate name the dialog showed and got back untouched does not stop the English name', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES ('sub-piq-2', ?, 'سارة محمود علي', '01066600999', 'piq2@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())", [T]);
  await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, tenant_id, requested_at, name_ar) VALUES ('cr-piq-3', 'PIQ-3', 'sub-piq-2', 'INSTITUTE', 'PAID', ?, NOW(), 'سارة محمود')", [T]);
  const shown = await app.call('GET', '/api/admin/subscribers/sub-piq-2/certificate-data', { session: accountant });
  assert.equal(shown.body.nameAr, 'سارة محمود');
  const saved = await app.call('PUT', '/api/admin/subscribers/sub-piq-2/certificate-data', { session: accountant, body: { nameAr: 'سارة محمود', nameEn: 'Sara Mahmoud Ali' } });
  assert.equal(saved.status, 200, saved.text);
  const [[client]] = await pool.query("SELECT name_ar, name_en FROM subscribers WHERE id='sub-piq-2' AND tenant_id=?", [T]);
  assert.equal(client.name_ar, null, 'the untouched name is not written to the client');
  assert.match(String(client.name_en), /sara mahmoud ali/i);
});
