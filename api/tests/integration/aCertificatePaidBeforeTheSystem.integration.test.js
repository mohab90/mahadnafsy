'use strict';
/**
 * 1 Dec 2026, the owner: a certificate has «مدفوع قبل السيستم» as a course has. It counts in what is paid and left everywhere, no re-read drops it (nor the money that came with the
 * sheets and is not in the column yet), it is not a payment, and the tool that moves the old money writes nothing until told to. Real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-cert-prior-it';
let pool; let app; let admin; let sales; let sync; let apply;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const row = async id => { const r = await one('SELECT status, paid_amount, prior_paid FROM certificate_requests WHERE id=?', [id]); return [r.status, Number(r.paid_amount), Number(r.prior_paid)]; };
const request = (id, status, paid, type = 'AIN_SHAMS') => pool.query(
  "INSERT INTO certificate_requests (id, certificate_code, subscriber_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES (?, ?, 'sub-pp', ?, ?, 1000, ?, 'EGP', ?, NOW())",
  [id, id.toUpperCase(), type, status, paid, T]);
let no = 880000;
const pay = (id, requestId, amount, { status = 'paid' } = {}) => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, certificate_request_id)
   VALUES (?, ?, 'sub-pp', NOW(), ?, ?, 'EGP', ?, 'CERTIFICATE', 'خزنة', ?, ?)`, [id, T, no++, amount, amount, status, requestId]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ({ syncCertificateRequest: sync, applyCertificatePayment: apply } = require('../../lib/certificatePayments'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id, is_active, created_at) VALUES ('sub-pp', ?, 'عميلة', '01066633991', 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-pp', role: 'ADMIN' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-pp-sales', role: 'SALES' });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('money that came with the sheet stays when a later payment is voided, refunded or returned to review', { skip }, async () => {
  await request('cr-pp1', 'PRICED', 600);
  await pay('p-pp1', 'cr-pp1', 400);
  await apply({ certificate_request_id: 'cr-pp1', subscriber_id: 'sub-pp', amount: 400, currency: 'EGP' }, pool, T);
  assert.deepEqual(await row('cr-pp1'), ['PAID', 1000, 0]);
  await pool.query("UPDATE payments SET deleted_at=NOW() WHERE id='p-pp1'");
  await sync(pool, T, 'cr-pp1', { takeBackUnpaid: true });
  assert.deepEqual(await row('cr-pp1'), ['PRICED', 600, 600], 'only the voided payment came off, and the rest is known for what it is');

  await request('cr-pp2', 'PRICED', 600, 'AMERICAN_BOARD');
  await pay('p-pp2', 'cr-pp2', 400);
  await apply({ certificate_request_id: 'cr-pp2', subscriber_id: 'sub-pp', amount: 400, currency: 'EGP' }, pool, T);
  await pool.query("UPDATE payments SET status='pending' WHERE id='p-pp2'");
  await sync(pool, T, 'cr-pp2', { takenBack: 400 });
  assert.deepEqual(await row('cr-pp2'), ['PRICED', 600, 600], 'a payment returned to review is not money before the system');
});

test('whoever sets a course\'s «مدفوع قبل السيستم» sets a certificate\'s, and every screen counts it', { skip }, async () => {
  await request('cr-pp3', 'PRICED', 0, 'NATIONAL_COUNCIL');
  await pay('p-pp3', 'cr-pp3', 300);
  await sync(pool, T, 'cr-pp3');
  const before = await one('SELECT COUNT(*) AS n FROM payments WHERE tenant_id=?', [T]);
  const journals = await one('SELECT COUNT(*) AS n FROM journal_entries WHERE tenant_id=?', [T]);
  const put = (session, body) => app.call('PUT', '/api/admin/subscribers/sub-pp/item-money', { session, body: { item: 'cert:cr-pp3', ...body } });
  assert.equal((await put(sales, { priorPaid: 700 })).status, 403);
  assert.equal((await put(admin, { priorPaid: -1 })).status, 400);
  const asked = await put(admin, { priorPaid: 300 });
  assert.deepEqual([asked.status, asked.body.code], [409, 'PRIOR_PAID_LOOKS_RECORDED']);
  const ok = await put(admin, { priorPaid: 700 });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(await row('cr-pp3'), ['PAID', 1000, 700]);
  assert.equal((await one('SELECT COUNT(*) AS n FROM payments WHERE tenant_id=?', [T])).n, before.n, 'no payment');
  assert.equal((await one('SELECT COUNT(*) AS n FROM journal_entries WHERE tenant_id=?', [T])).n, journals.n, 'no journal');

  const { clientMoney } = require('../../lib/clientMoney');
  const line = (await clientMoney(pool, { tenantId: T, subscriberId: 'sub-pp' })).certificates.find(c => c.id === 'cr-pp3');
  assert.deepEqual([line.paid, line.priorPaid, line.remaining], [1000, 700, 0]);
  const { loadCertificateRequests } = require('../../lib/clientView');
  const shown = (await loadCertificateRequests(T, ['sub-pp']))['sub-pp'].find(r => r.id === 'cr-pp3');
  assert.deepEqual([shown.paidAmount, shown.priorPaid], [1000, 700]);
  const desk = (await app.call('GET', '/api/admin/certificate-requests?subscriber_id=sub-pp', { session: admin })).body.find(r => r.id === 'cr-pp3');
  assert.deepEqual([desk.paid, desk.priorPaid, desk.remaining], [1000, 700, 0]);
  const { auditRequests } = require('../../routes/certificates');
  assert.equal((await auditRequests(T)).issues.find(i => i.id === 'cr-pp3' && i.problems.includes('paid_mismatch')), undefined, 'the review does not ask for it to be dropped');

  await pool.query("UPDATE payments SET deleted_at=NOW() WHERE id='p-pp3'");
  await sync(pool, T, 'cr-pp3', { takeBackUnpaid: true });
  assert.deepEqual(await row('cr-pp3'), ['PRICED', 700, 700]);
  assert.equal((await put(admin, { priorPaid: 0 })).status, 200);
  assert.deepEqual(await row('cr-pp3'), ['PRICED', 0, 0]);
});

test('the tool that moves the old money: dry first, a backup, and the paid figure does not move', { skip }, async () => {
  await request('cr-pp4', 'DELIVERED', 1000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-prior-'));
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'tools', 'certificate-paid-before-the-system.cjs'), T, ...args], { cwd: dir, env: process.env, encoding: 'utf8' });
  const dry = run();
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /cr-pp4/);
  assert.deepEqual(await row('cr-pp4'), ['DELIVERED', 1000, 0]);
  const applied = run('--apply');
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(await row('cr-pp4'), ['DELIVERED', 1000, 1000]);
  assert.equal(fs.readdirSync(dir).filter(name => name.startsWith('certificate-prior-paid-')).length, 1);
  assert.match(run('--apply').stdout, /: 0 to write/);
  fs.rmSync(dir, { recursive: true, force: true });
});
