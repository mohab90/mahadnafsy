'use strict';
/**
 * 16 Nov 2026 full test, over HTTP on a real MariaDB: a payment by transfer, wallet or InstaPay is refused without its operation number, and the same number typed another
 * way (lower case, a space for the dash) is refused as the transfer already on the books. Cash needs no number. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-opnum-it';
const COURSE = 'co-opnum-1';
let pool; let app; let admin;
let n = 0;
const record = payment => app.call('POST', '/api/admin/subscriber-payments', {
  session: admin,
  body: { subscriber_id: 'sub-opnum-1', payment: { amount: 500 + (++n), currency: 'EGP', paymentType: 'COURSE', courseId: COURSE, status: 'pending', note: `n${n}`, ...payment } },
});

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp)
     VALUES (?, ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 3000)`, [COURSE, T]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at)
     VALUES ('sub-opnum-1', ?, 'عميل الأرقام', '01044400001', 'opnum@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())`, [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-opnum-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a transfer, a wallet and InstaPay are refused without the operation number; cash is not', { skip }, async () => {
  for (const method of ['تحويل بنكي', 'فودافون كاش', 'انستا باي']) {
    const res = await record({ paymentMethod: method });
    assert.equal(res.status, 400, `${method}: ${res.text}`);
    assert.equal(res.body.code, 'TRANSACTION_REFERENCE_REQUIRED');
    assert.doesNotMatch(res.body.error, /سيبه فاضي/);
  }
  const cash = await record({ paymentMethod: 'خزنة الدقي - كاش' });
  assert.equal(cash.status, 200, cash.text);
});

test('the same operation number with other case, spaces or dashes is the same transfer', { skip }, async () => {
  const first = await record({ paymentMethod: 'فودافون كاش', transactionId: 'QA-OP-161101' });
  assert.equal(first.status, 200, first.text);
  for (const again of [' qa-op 161101', 'qa op 161101 ', 'QAOP161101']) {
    const res = await record({ paymentMethod: 'انستا باي', transactionId: again });
    assert.equal(res.status, 409, `${again}: ${res.text}`);
    assert.equal(res.body.code, 'TRANSACTION_REFERENCE_IN_USE');
  }
  const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM payments WHERE tenant_id=? AND transaction_key='qaop161101'", [T]);
  assert.equal(Number(row.n), 1);
});
