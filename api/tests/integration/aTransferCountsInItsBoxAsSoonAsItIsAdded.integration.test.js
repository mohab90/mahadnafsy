'use strict';
/**
 * 23 Nov 2026, the owner: «لان دي فلوس دخلت الخزنه بالفعل». A transfer on the incoming transfers ledger counts in its box the moment it is added, not only when it is tied to a
 * payment — and never twice: once the payment it confirms is counted (paid), the payment counts that money and the transfer does not. Void the payment or delete the transfer and
 * the box goes back to what it held. A payment by transfer with nothing on the ledger counts as it always did. Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-transfer-counts-it';
const BOX = 'انستا باي 7720';
let pool; let ledger; let boxes; let seq = 0;

const balance = async (method = BOX, currency = 'EGP') => (await boxes.listBoxes(pool, { tenantId: T })).boxes.find(box => box.method === method && box.currency === currency)?.balance ?? 0;
const transfer = (amount, extra = {}) => ledger.recordTransfer(pool, { tenantId: T, transfer: { amount, method: BOX, reference: `ref-tc-${++seq}-${Date.now()}`, ...extra }, actor: { name: 'المدير' } });
const payment = async (amount, status = 'pending') => {
  const id = `tc-p-${++seq}`;
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch_id, created_at)
     VALUES (?, ?, 'sub-tc-1', ?, ?, 'EGP', ?, 'OTHER', ?, NOW(), 'branch-online-egypt', NOW())`, [id, T, amount, amount, status, BOX]);
  return id;
};
const settle = (id, status = 'paid') => pool.query('UPDATE payments SET status = ? WHERE id = ? AND tenant_id = ?', [status, id, T]);

async function clean() {
  for (const table of ['incoming_transfers', 'box_withdrawals', 'box_aliases', 'box_balances', 'payments', 'subscribers', 'tenant_settings']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  ledger = require('../../lib/incomingTransfers');
  boxes = require('../../lib/boxBalances');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-tc-1', ?, 'عميل', '1019700070', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('content', { 'finance.payment_methods': [BOX, 'خزنة الدقي - كاش'].join('||') }, { tenantId: T });
  // The rule counts the transfers added from the moment it went live (migration 440 writes it for the tenants there at the deploy; this one is made after).
  await setTenantSetting('box_rules', { transfersCountFrom: '2000-01-01T00:00:00Z' }, { tenantId: T });
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('a transfer raises its box by its amount the moment it is added, and the box statement shows it', { skip }, async () => {
  const start = await balance();
  const id = await transfer(700);
  assert.equal(await balance(), start + 700);
  const statement = await boxes.boxStatement(pool, { tenantId: T, method: BOX, currency: 'EGP' });
  assert.equal(statement.addsUp, true, 'opening + in - out is the balance');
  assert.equal(statement.in.find(line => line.key === 'transfers').amount, 700);
  assert.ok(statement.rows.some(row => row.kind === 'transfer_arrived' && row.amount === 700));
  await ledger.deleteTransfer(pool, { tenantId: T, transferId: id });
  assert.equal(await balance(), start, 'deleting the transfer takes the box back');
});

test('tying the transfer to a payment that counts leaves the box unchanged: the money is counted once', { skip }, async () => {
  const start = await balance();
  const id = await transfer(500);
  const pay = await payment(500);
  assert.equal(await balance(), start + 500, 'a pending payment is no money yet: the transfer is');
  const conn = await pool.getConnection();
  try { await ledger.linkTransfer(conn, { tenantId: T, paymentId: pay, link: { transferId: id } }); } finally { conn.release(); }
  assert.equal(await balance(), start + 500, 'tied but the payment not yet paid: still counted once, through the transfer');
  await settle(pay);
  assert.equal(await balance(), start + 500, 'the payment is paid: it counts the money and the transfer no longer does');
  await settle(pay, 'pending');
  assert.equal(await balance(), start + 500);
  await settle(pay);
  // voiding the payment frees its transfers (releaseTransfer): the money that arrived is still in the box
  await pool.query("UPDATE payments SET deleted_at = NOW() WHERE id = ?", [pay]);
  assert.equal(await balance(), start + 500, 'a voided payment: its transfer counts again, the box is as it was');
  await ledger.releaseTransfer(pool, { tenantId: T, paymentId: pay });
  assert.equal(await balance(), start + 500, 'released: free again, still counted once');
  await ledger.deleteTransfer(pool, { tenantId: T, transferId: id });
  assert.equal(await balance(), start, 'delete the transfer: the box goes back');
});

test('a transfer bigger than its payment counts in full: the payment\'s part through the payment, the rest as a free transfer', { skip }, async () => {
  const start = await balance();
  const id = await transfer(1000);
  const pay = await payment(400);
  const conn = await pool.getConnection();
  try { await ledger.linkTransfer(conn, { tenantId: T, paymentId: pay, link: { transferId: id } }); } finally { conn.release(); }
  await settle(pay);
  assert.equal(await balance(), start + 1000, '400 by the payment + 600 the rest of the transfer');
});

test('a payment by transfer with nothing on the ledger counts as it did', { skip }, async () => {
  const start = await balance();
  const pay = await payment(250, 'paid');
  assert.equal(await balance(), start + 250);
  assert.ok(pay);
});

test('a transfer on another box does not touch this one, and the baseline of a box leaves earlier transfers to its opening', { skip }, async () => {
  const start = await balance();
  await transfer(90, { method: 'خزنة الدقي - كاش', reference: undefined });
  assert.equal(await balance(), start);
  await boxes.resetBox(pool, { tenantId: T, method: BOX, currency: 'EGP', note: 'تصفير الخزنة قبل الاختبار', actor: 'المدير' });
  assert.equal(await balance(), 0, 'a reset takes the box to zero from now; what arrived before is in the opening');
  await new Promise(resolve => setTimeout(resolve, 1200)); // the baseline is a whole second
  await transfer(30);
  assert.equal(await balance(), 30, 'a transfer added after the baseline counts');
});

// The owner's decision (23 Nov 2026): the transfers already on the ledger when the rule went live stay out of the box until they are linked — many of them have a
// payment that was counted and never tied, and counting them would count that money twice. Only a transfer added after the moment counts on arrival.
test('a transfer added before the rule went live stays out of its box; one added after counts', { skip }, async () => {
  const { setTenantSetting } = require('../../lib/tenantSettings');
  const rule = at => setTenantSetting('box_rules', { transfersCountFrom: at }, { tenantId: T });
  const counted = await balance();
  await rule(new Date(Date.now() + 60 * 60 * 1000).toISOString());
  try {
    const older = await balance();
    await transfer(1300);
    assert.equal(await balance(), older, 'a transfer older than the moment the rule went live is not counted');
  } finally {
    await rule('2000-01-01T00:00:00Z');
  }
  assert.equal(await balance(), counted + 1300, 'and counts once the rule covers it');
});
