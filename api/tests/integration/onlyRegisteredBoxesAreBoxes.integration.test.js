'use strict';
/**
 * 23 Nov 2026, the owner: «امسح كل الخزن الموجودة وفقط اتعامل مع الخزن المسجله من السيستم». The boxes are the institute's registered list, each with its one currency: a payment,
 * a transfer or an expense whose box and currency are no registered box is refused in Arabic; the boxes screen lists only registered boxes (money of none is one row «أخرى» to
 * review, only while it holds something); and tools/unregistered-box-rows.cjs lists the rows already there, moves the clear ones after a backup and puts them back on --undo.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-registered-boxes-it';
const LISTED = ['خزنة الدقي - كاش', 'فيزا الدقي', 'فودافون كاش 4645', 'فودافون كاش السعودية', 'أحمد السعودية'];
let pool; let app; let admin; let seq = 0;

const payment = (method, amount, currency = 'EGP') => pool.query(
  `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
   VALUES (?, ?, 'sub-rb-1', ?, ?, ?, 'paid', 'OTHER', ?, NOW(), 'branch-online-egypt', NOW())`, [`rb-p-${++seq}`, T, amount, amount, currency, method]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-rb-1', ?, 'عميل', '1019700090', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('content', { 'finance.payment_methods': LISTED.join('||') }, { tenantId: T });
  await payment('فودافون كاش 4645', 1000);
  await payment('فودافون كاش 4645', 200, 'SAR'); // the Egyptian wallet in riyals: no such box
  await payment('أحمد السعودية', 50); // the Saudi box in pounds: no such box
  await payment('فودافون كاش السعودية', 300, 'SAR');
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-rb-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const call = (method, path, body) => app.call(method, path, { session: admin, body });

test('the boxes screen lists the registered boxes only; money of no registered box is one «أخرى» row to review, and the pickers never offer it', { skip }, async () => {
  const report = (await call('GET', '/api/admin/finance/boxes')).body.boxes;
  const key = box => `${box.method}|${box.currency}`;
  const names = report.map(key);
  assert.ok(!names.includes('فودافون كاش 4645|SAR'), 'no wallet in riyals');
  assert.ok(!names.includes('أحمد السعودية|EGP'), 'no Saudi box in pounds');
  const other = report.filter(box => box.method === 'أخرى');
  assert.deepEqual(other.map(box => [box.currency, box.balance, box.review]).sort(), [['EGP', 50, true], ['SAR', 200, true]]);
  const picker = (await call('GET', '/api/admin/finance/box-options')).body.map(key);
  assert.ok(picker.every(name => !name.startsWith('أخرى')), 'the pickers hold registered boxes only');
  assert.ok(picker.includes('فودافون كاش السعودية|SAR'));
});

test('an expense, a payment, a transfer and a box transfer into an unregistered box or currency are refused in Arabic, and write nothing', { skip }, async () => {
  const [[before]] = await pool.query('SELECT (SELECT COUNT(*) FROM expenses WHERE tenant_id = ?) AS e, (SELECT COUNT(*) FROM payments WHERE tenant_id = ?) AS p, (SELECT COUNT(*) FROM incoming_transfers WHERE tenant_id = ?) AS t', [T, T, T]);
  const expense = await call('POST', '/api/admin/expenses', { description: 'x', amount: 10, currency: 'SAR', category: 'أخرى', boxMethod: 'فودافون كاش 4645', date: new Date().toISOString().slice(0, 10), force: true, forceReason: 'اختبار' });
  assert.equal(expense.status, 400, expense.text);
  assert.equal(expense.body.code, 'BOX_NOT_REGISTERED');
  assert.match(expense.body.error, /مش مسجلة في السيستم/);
  const transfer = await call('POST', '/api/admin/incoming-transfers', { amount: 100, currency: 'EGP', method: 'بنك مجهول', reference: 'RB-REF-1' });
  assert.equal(transfer.status, 400, transfer.text);
  assert.match(transfer.body.error, /مش مسجلة في السيستم/);
  const sent = await call('POST', '/api/admin/finance/boxes/withdraw', { kind: 'other', amount: 5, currency: 'SAR', method: 'فودافون كاش 4645', force: true });
  assert.equal(sent.status, 400, sent.text);
  const paid = await call('POST', '/api/admin/subscriber-payments', { subscriber_id: 'sub-rb-1', payment: { amount: 10, currency: 'SAR', paymentMethod: 'أحمد السعودية', paymentType: 'OTHER', note: 'رسوم إدارية', status: 'paid' } });
  assert.equal(paid.status, 200, 'the Saudi box in riyals is registered: ' + paid.text);
  const wrong = await call('POST', '/api/admin/subscriber-payments', { subscriber_id: 'sub-rb-1', payment: { amount: 10, currency: 'EGP', paymentMethod: 'أحمد السعودية', paymentType: 'OTHER', note: 'رسوم إدارية', status: 'paid' } });
  assert.equal(wrong.status, 400, wrong.text);
  assert.equal(wrong.body.code, 'BOX_NOT_REGISTERED');
  const [[after]] = await pool.query('SELECT (SELECT COUNT(*) FROM expenses WHERE tenant_id = ?) AS e, (SELECT COUNT(*) FROM payments WHERE tenant_id = ?) AS p, (SELECT COUNT(*) FROM incoming_transfers WHERE tenant_id = ?) AS t', [T, T, T]);
  assert.deepEqual([after.e, after.p, after.t], [before.e, before.p + 1, before.t], 'only the registered riyal payment was written');
  const ok = await call('POST', '/api/admin/expenses', { description: 'x', amount: 10, currency: 'EGP', category: 'أخرى', boxMethod: 'فودافون كاش 4645', date: new Date().toISOString().slice(0, 10), force: true, forceReason: 'اختبار' });
  assert.equal(ok.status, 200, ok.text);
});

test('the tool lists the fake boxes by group, moves only the clear ones after a backup, and puts them back on --undo', { skip }, async () => {
  const { main } = require('../../tools/unregistered-box-rows.cjs');
  // a clear one: «فودافون كاش» in pounds, with exactly one registered Vodafone box in pounds (the wallet 4645)
  await pool.query(
    `INSERT INTO expenses (id, tenant_id, description, amount, currency, amount_egp, category, date, box_method) VALUES ('rb-e-clear', ?, 'مصروف', 25, 'EGP', 25, 'OTHER', NOW(), 'فودافون كاش')`, [T]);
  const env = { DB_HOST: process.env.DB_HOST, DB_PORT: process.env.DB_PORT, DB_USER: process.env.DB_USER, DB_PASSWORD: process.env.DB_PASSWORD, DB_NAME: process.env.DB_NAME };
  const dry = await main(['--tenant', T], env);
  const fake = dry.plan.groups.map(group => `${group.source}|${group.method}|${group.currency}`);
  assert.ok(fake.includes('payments|فودافون كاش 4645|SAR'));
  assert.ok(fake.includes('payments|أحمد السعودية|EGP'));
  const [[untouched]] = await pool.query("SELECT box_method FROM expenses WHERE id = 'rb-e-clear'");
  assert.equal(untouched.box_method, 'فودافون كاش', 'a dry run writes nothing');
  assert.equal(dry.plan.moves.length, 2, 'two clear rows');
  assert.equal(dry.plan.moves.find(move => move.source === 'expenses').to, 'فودافون كاش 4645');
  assert.equal(dry.plan.moves.find(move => move.source === 'payments').to, 'فودافون كاش السعودية', 'a Vodafone payment in riyals goes to the one Vodafone box that holds riyals');
  const rest = dry.plan.rest.map(group => `${group.method}|${group.currency}`);
  assert.deepEqual(rest, ['أحمد السعودية|EGP'], 'the Saudi box in pounds has no pound box of its channel: left for the accountant');
  const [[counted]] = await pool.query('SELECT COUNT(*) AS n FROM payments WHERE tenant_id = ?', [T]);
  const applied = await main(['--tenant', T, '--apply'], env);
  const [[after]] = await pool.query('SELECT COUNT(*) AS n FROM payments WHERE tenant_id = ?', [T]);
  assert.equal(Number(after.n), Number(counted.n), 'nothing is deleted');
  const [[movedRow]] = await pool.query("SELECT box_method FROM expenses WHERE id = 'rb-e-clear'");
  assert.equal(movedRow.box_method, 'فودافون كاش 4645', 'the clear row moved to the registered box');
  {
    assert.ok(fs.existsSync(applied.backup));
    const undone = await main(['--tenant', T, '--undo', applied.backup], env);
    assert.equal(undone.restored, JSON.parse(fs.readFileSync(applied.backup, 'utf8')).moves.length);
    fs.unlinkSync(applied.backup);
  }
  const [[restored]] = await pool.query("SELECT box_method FROM expenses WHERE id = 'rb-e-clear'");
  assert.equal(restored.box_method, 'فودافون كاش');
});
