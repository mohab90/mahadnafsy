'use strict';
/**
 * 14 Nov 2026, «ازاي مدير الدقي بيرفع أي دفعة تتقبل وتتأكد أوتوماتيك؟ لازم المحاسب أو خدمة العملاء اللي يأكدها. اللي بيتأكد أوتوماتيك فقط هو اللي خزنة الدقي الكاش».
 *
 * Over HTTP on the real app against a real MariaDB: a payment recorded into the Dokki cash box is confirmed as it is entered; every other payment — whatever the
 * method and whoever types it, the Dokki manager, an admin or the owner's own role included — is stored as waiting. It is confirmed by the accountant or customer
 * service (never by the person who recorded it), and a branch or online manager cannot confirm a transfer, a wallet or a card.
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

const T = 'tenant-dokki-cash-it';
const COURSE = 'co-dc-1';
let pool; let app; const who = {};

const one = async (sql, params) => (await pool.query(sql, params))[0][0];
let n = 0;
const record = (session, method, extra = {}) => app.call('POST', '/api/admin/subscriber-payments', {
  session,
  body: {
    subscriber_id: 'sub-dc-dokki',
    payment: { amount: 500 + (++n), currency: 'EGP', paymentType: 'COURSE', courseId: COURSE, note: `n${n}`, status: 'paid', paymentMethod: method, transactionId: `TX-DK-${n}`, branch: 'DAQQI', ...extra },
  },
});
const statusOf = async id => (await one('SELECT status FROM payments WHERE id=?', [id])).status;
const confirm = (session, id) => app.call('PATCH', `/api/admin/payments/${id}/status`, { session, body: { status: 'paid' } });

const ROLES = [
  ['dokki', 'DAQQI_MANAGER'], ['admin', 'ADMIN'], ['manager', 'MANAGER'], ['accountant', 'ACCOUNTANT'], ['support', 'SUPPORT'],
  ['online', 'ONLINE_MANAGER'], ['tagamoa', 'TAGAMOA_MANAGER'], ['reception', 'RECEPTION_DAQQI'], ['rep', 'SALES'],
  ['admin2', 'ADMIN'], ['accountant2', 'ACCOUNTANT'],
];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 30000)`, [COURSE, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-dc-dokki', ?, 'عميلة الدقي', '01044400001', 'dc1@example.test', 'DAQQI', 'branch-daqqi', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  for (const [key, role] of ROLES) {
    const branchId = /DAQQI/.test(role) ? 'branch-daqqi' : (/TAGAMOA/.test(role) ? 'branch-tagamoa' : null);
    who[key] = await signInStaff(pool, app, { tenantId: T, id: `st-dc-${key}`, role, name: key, branchId });
  }
  await pool.query("UPDATE subscribers SET assigned_sales_id='st-dc-rep' WHERE id='sub-dc-dokki'");
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('cash into the Dokki box is confirmed on entry by the desk, the managers and the accounts', { skip }, async () => {
  for (const key of ['dokki', 'admin', 'manager', 'accountant', 'support', 'online', 'reception']) {
    for (const method of ['كاش', 'خزنة الدقي - كاش', 'cash']) {
      const res = await record(who[key], method);
      assert.equal(res.status, 200, `${key} ${method}: ${res.text}`);
      assert.equal(res.body.status, 'paid', `${key} ${method}`);
      assert.equal(await statusOf(res.body.id), 'paid', `${key} ${method} is stored confirmed`);
    }
  }
});

test('a rep\'s cash still waits for the accounts', { skip }, async () => {
  const res = await record(who.rep, 'كاش');
  assert.equal(res.status, 200, res.text);
  assert.equal(await statusOf(res.body.id), 'pending');
});

// 17 Dec 2026, the owner: «الادمن بيدخل حاجه وغيره لازم يقبلها دا سخيف»: the admin's own entries are confirmed as recorded (test below).
test('no other box confirms on entry, whoever types it but the admin', { skip }, async () => {
  for (const key of ['dokki', 'manager', 'accountant', 'support', 'online', 'reception', 'rep']) {
    for (const method of ['انستا باي', 'تحويل بنكي', 'فودافون كاش 2020', 'card', 'بنك الراجحي']) {
      const res = await record(who[key], method);
      assert.equal(res.status, 200, `${key} ${method}: ${res.text}`);
      assert.equal(res.body.status, 'pending', `${key} ${method} stays waiting`);
      assert.equal(res.body.approvalRequired, true);
      assert.equal(await statusOf(res.body.id), 'pending', `${key} ${method} is stored waiting`);
      assert.equal((await one('SELECT COUNT(*) AS c FROM journal_entries WHERE tenant_id=? AND ref_id=?', [T, res.body.id])).c, 0, 'nothing is booked until it is confirmed');
    }
  }
});

test('a payment waiting cannot be confirmed by a branch or online manager, nor by the one who recorded it', { skip }, async () => {
  const made = await record(who.dokki, 'انستا باي');
  assert.equal(made.body.status, 'pending');
  const own = await confirm(who.dokki, made.body.id);
  assert.equal(own.status, 403, own.text);
  for (const key of ['online', 'tagamoa']) {
    const other = await confirm(who[key], made.body.id);
    assert.equal(other.status, 403, `${key}: ${other.text}`);
  }
  assert.equal(await statusOf(made.body.id), 'pending');
  const selfAccountant = await record(who.accountant, 'انستا باي');
  assert.equal((await confirm(who.accountant, selfAccountant.body.id)).status, 403, 'nor the accountant');
  assert.equal(await statusOf(made.body.id), 'pending');
});

test('the admin records a payment of any box confirmed, with its journal, and nobody has to accept it', { skip }, async () => {
  for (const method of ['انستا باي', 'تحويل بنكي']) {
    const res = await record(who.admin, method);
    assert.equal(res.status, 200, res.text);
    assert.equal(await statusOf(res.body.id), 'paid', method);
  }
});

test('customer service, the accountant (with the transfer) and another admin confirm what someone else recorded', { skip }, async () => {
  // 19 Nov 2026: customer service no longer accepts outright — «ربط» only, whatever the box.
  const byDokki = await record(who.dokki, 'انستا باي');
  const accept = await confirm(who.support, byDokki.body.id);
  assert.equal(accept.status, 400, accept.text);
  assert.equal(accept.body.code, 'TRANSFER_REQUIRED');
  const cashByRep = await record(who.rep, 'كاش');
  assert.equal((await confirm(who.support, cashByRep.body.id)).body.code, 'TRANSFER_REQUIRED', 'nor cash');
  const amount = Number((await one('SELECT amount FROM payments WHERE id=?', [byDokki.body.id])).amount);
  const ok = await app.call('PATCH', `/api/admin/payments/${byDokki.body.id}/status`, {
    session: who.support, body: { status: 'paid', transfer: { amount, currency: 'EGP', method: 'انستا باي', reference: `CS-${byDokki.body.id.slice(0, 8)}` } },
  });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(await statusOf(byDokki.body.id), 'paid');
  const second = await record(who.dokki, 'تحويل بنكي');
  const byAdmin = await confirm(who.admin2, second.body.id);
  assert.equal(byAdmin.status, 200, byAdmin.text);
  // The accountant links the transfer that brought it (lib/paymentApprovalPolicy.js mustLinkTransfer): without one, the same refusal as before.
  const third = await record(who.dokki, 'انستا باي');
  const noLink = await confirm(who.accountant2, third.body.id);
  assert.equal(noLink.status, 400, noLink.text);
  assert.equal(noLink.body.code, 'TRANSFER_REQUIRED');
});

test('the branch manager confirms no waiting payment at all (22 Nov 2026): not a rep\'s cash, not a rep\'s transfer', { skip }, async () => {
  const cash = await record(who.rep, 'كاش');
  assert.equal(await statusOf(cash.body.id), 'pending');
  const refusedCash = await confirm(who.dokki, cash.body.id);
  assert.equal(refusedCash.status, 403, refusedCash.text);
  assert.equal(refusedCash.body.code, 'BRANCH_MANAGER_NO_APPROVAL');
  const transfer = await record(who.rep, 'انستا باي');
  const refused = await confirm(who.dokki, transfer.body.id);
  assert.equal(refused.status, 403, refused.text);
  assert.equal(await statusOf(cash.body.id), 'pending');
});

// 19 Nov 2026, «حجوزات نشوى: خزنة الدقي وفيزا الدقي بس هما اللي بيتأكدوا على طول. أي انستا باي أو فودافون كاش يروح للمراجعة والربط». A box named after the Dokki
// cash box but naming a transfer («خزنة الدقي - انستا باي») was the cash box because it said «خزنة», and confirmed itself.
test('the Dokki manager: the Dokki cash box and the Dokki visa confirm on entry, every transfer method waits', { skip }, async () => {
  for (const method of ['خزنة الدقي', 'خزنة الدقي - كاش', 'فيزا الدقي', 'خزنة الدقي - فيزا']) {
    const res = await record(who.dokki, method);
    assert.equal(res.status, 200, `${method}: ${res.text}`);
    assert.equal(await statusOf(res.body.id), 'paid', `${method} is confirmed on entry`);
  }
  for (const method of ['انستا باي', 'فودافون كاش', 'فودافون كاش 7722', 'خزنة الدقي - انستا باي', 'خزنة الدقي - فودافون كاش', 'تحويل بنكي', 'فيزا', 'اورانج كاش']) {
    const res = await record(who.dokki, method);
    assert.equal(res.status, 200, `${method}: ${res.text}`);
    assert.equal(await statusOf(res.body.id), 'pending', `${method} waits for review`);
  }
});

test('her InstaPay booking is confirmed only once linked to the transfer that brought it', { skip }, async () => {
  const made = await record(who.dokki, 'خزنة الدقي - انستا باي');
  assert.equal(await statusOf(made.body.id), 'pending');
  const noLink = await confirm(who.accountant2, made.body.id);
  assert.equal(noLink.body.code, 'TRANSFER_REQUIRED', noLink.text);
  const amount = Number((await one('SELECT amount FROM payments WHERE id=?', [made.body.id])).amount);
  const transfer = await app.call('POST', '/api/admin/incoming-transfers', {
    session: who.accountant2, body: { amount, currency: 'EGP', method: 'انستا باي', reference: `IN-${made.body.id.slice(0, 8)}`, date: new Date().toISOString().slice(0, 10) },
  });
  assert.equal(transfer.status, 200, transfer.text);
  const linked = await app.call('PATCH', `/api/admin/payments/${made.body.id}/status`, {
    session: who.accountant2, body: { status: 'paid', transfer: { transferId: transfer.body.id } },
  });
  assert.equal(linked.status, 200, linked.text);
  assert.equal(await statusOf(made.body.id), 'paid');
  assert.equal((await one('SELECT payment_id FROM incoming_transfers WHERE id=?', [transfer.body.id])).payment_id, made.body.id);
});

// 19 Nov 2026, «التحويل اللي اتربط لازم يختفي من التحويلات والدفعة تظهر في المدفوعات ببياناتها كاملة»: once linked, a transfer is off the free list
// (its «باقي ربط» remainder stays on it), and the payment carries the transfer's number, box and who linked it.
test('a linked transfer leaves «التحويلات»; its remainder stays; the payment shows the transfer and who linked it', { skip }, async () => {
  const made = await record(who.dokki, 'انستا باي');
  const amount = Number((await one('SELECT amount FROM payments WHERE id=?', [made.body.id])).amount);
  const reference = `BIG-${made.body.id.slice(0, 8)}`;
  const transfer = await app.call('POST', '/api/admin/incoming-transfers', {
    session: who.accountant2, body: { amount: amount + 300, currency: 'EGP', method: 'انستا باي', reference, date: new Date().toISOString().slice(0, 10) },
  });
  const linked = await app.call('PATCH', `/api/admin/payments/${made.body.id}/status`, {
    session: who.accountant2, body: { status: 'paid', transfer: { transferId: transfer.body.id } },
  });
  assert.equal(linked.status, 200, linked.text);
  const free = await app.call('GET', `/api/admin/incoming-transfers?state=free&q=${encodeURIComponent(reference)}`, { session: who.accountant2 });
  assert.deepEqual(free.body.rows.map(row => [row.reference, row.amount]), [[`${reference}/باقي 1`, 300]], 'only the remainder is left to link');
  const page = await app.call('GET', `/api/admin/orders/page?tab=accepted&q=${encodeURIComponent(made.body.id)}`, { session: who.accountant2 });
  assert.equal(page.status, 200, page.text);
  const row = page.body.rows.find(item => item.id === made.body.id);
  assert.ok(row, 'the payment is in the payments list');
  assert.deepEqual(row.linked_transfers.map(item => [item.reference, item.method, item.linkedBy]), [[reference, 'انستا باي', 'accountant2']]);
  assert.equal(row.customer_name, 'عميلة الدقي');
});

// 17 Dec 2026, the owner: «ازاي موظف يقدر يعدل الفواتير بعد رفعها؟ دي صلاحيه الادارة فقط». Customer service no longer corrects, waiting or confirmed.
test('customer service does not change a recorded payment, waiting or confirmed: the management does', { skip }, async () => {
  const waiting = await record(who.dokki, 'انستا باي');
  const edited = await app.call('PATCH', `/api/admin/payments/${waiting.body.id}`, { session: who.support, body: { reason: 'رقم العملية غلط', transactionId: `FIX-${waiting.body.id.slice(0, 8)}` } });
  assert.equal(edited.status, 403, edited.text);
  assert.equal(edited.body.code, 'MANAGER_ONLY');
  const done = await record(who.dokki, 'كاش');
  const refused = await app.call('PATCH', `/api/admin/payments/${done.body.id}`, { session: who.support, body: { reason: 'x', note: 'y' } });
  assert.equal(refused.status, 403, refused.text);
});
