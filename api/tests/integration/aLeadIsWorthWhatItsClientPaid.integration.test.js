'use strict';
/**
 * 1 Dec 2026, the owner: a lead's value is the money paid AND confirmed, less what was refunded, and one function writes it. The card gateway's own writer counted payments
 * waiting, failed and refunded. A refund or a void brings it down; a client whose money all went back is worth zero. Real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-deal-it';
let pool; let no = 897000;
const value = async id => Number((await pool.query('SELECT deal_value FROM leads WHERE id=?', [id]))[0][0].deal_value);
const pay = (id, amount, status, type = 'COURSE') => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status, branch, branch_id)
   VALUES (?, ?, 'sub-dv', NOW(), ?, ?, 'EGP', ?, ?, 'خزنة الدقي', ?, 'ONLINE_EGYPT', 'branch-online-egypt')`, [id, T, no++, amount, amount, type, status]);
const inTx = async work => { const conn = await pool.getConnection(); try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); } };

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  for (const id of ['lead-dv', 'lead-never']) await pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, deal_value, created_at) VALUES (?, ?, 'عميل', ?, 'site', 'new', 777, NOW())", [id, T, `0106660${id.length}001`]);
  for (const [id, lead] of [['sub-dv', 'lead-dv'], ['sub-never', 'lead-never']]) await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, lead_id, branch, branch_id, is_active, created_at) VALUES (?, ?, 'عميل', ?, ?, 'ONLINE_EGYPT', 'branch-online-egypt', 1, NOW())", [id, T, `010666${id.length}0001`, lead]);
  await pay('p-dv-1', 1000, 'paid'); await pay('p-dv-2', 400, 'paid', 'CERTIFICATE');
  await pay('p-dv-3', 5000, 'pending'); await pay('p-dv-4', 6000, 'failed'); await pay('p-dv-5', 7000, 'refunded');
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('the tool says what it would change and writes nothing; applied, the value is what was paid and confirmed', { skip }, async () => {
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'tools', 'recompute-lead-deal-values.cjs'), T, ...args], { cwd: require('node:os').tmpdir(), env: process.env, encoding: 'utf8' });
  const dry = run();
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /lead-dv {2}777 → 1400/);
  assert.equal(await value('lead-dv'), 777);
  assert.equal(run('--apply').status, 0);
  assert.equal(await value('lead-dv'), 1400);
  assert.equal(await value('lead-never'), 777, 'a client who never paid keeps what the lead says');
});

test('one writer: the card gateway keeps none of its own', { skip }, () => {
  assert.equal(require('../../lib/paymobFinalise').syncLeadDealValue, undefined);
});

test('a refund comes off, a void comes off, and nothing left is zero', { skip }, async () => {
  const { applyRefundReversal } = require('../../lib/refunds');
  await inTx(conn => applyRefundReversal({ paymentId: 'p-dv-1', subscriberId: 'sub-dv', refundAmount: 300, refundCurrency: 'EGP', tenantId: T, actor: 'a', box: 'خزنة الدقي' }, conn));
  assert.equal(await value('lead-dv'), 1100);
  const { voidPayment } = require('../../lib/paymentCorrections');
  await inTx(conn => voidPayment(conn, { tenantId: T, paymentId: 'p-dv-2', actor: 'a', reason: 'غلط' }));
  assert.equal(await value('lead-dv'), 700);
  await inTx(conn => applyRefundReversal({ paymentId: 'p-dv-1', subscriberId: 'sub-dv', refundAmount: 700, refundCurrency: 'EGP', tenantId: T, actor: 'a', box: 'خزنة الدقي' }, conn));
  assert.equal(await value('lead-dv'), 0);
});
