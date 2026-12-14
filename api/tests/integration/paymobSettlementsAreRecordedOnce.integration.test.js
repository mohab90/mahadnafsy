'use strict';
/**
 * Paymob's settlements record themselves (16 Nov 2026): from a sheet (previewed, then recorded) and from the API (fake Paymob answers), each as one transfer
 * Paymob → the bank box, keyed by Paymob's own id — reading the same payout again, by either way, writes nothing.
 * Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-paymobsettle-it';
const BANK = 'تحويل بنكي';
const TODAY = new Date().toISOString().slice(0, 10);
let pool; let settle; let boxes; let setTenantSetting;

async function clean() {
  await pool.query('DELETE FROM journal_entry_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE tenant_id=?)', [T]).catch(() => {});
  for (const table of ['journal_entries', 'financial_audit_log', 'box_balance_events', 'box_withdrawals', 'box_balances', 'box_archive', 'box_aliases', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}
const SHEET = [
  ['Paymob settlements report'],
  ['Settlement ID', 'Settlement Date', 'Gross Amount', 'Net Amount', 'Status', 'Currency'],
  ['ST-1001', '2026-11-10 09:30:00', '1,050.00', '1,000.00', 'Settled', 'EGP'],
  ['ST-1002', '11/11/2026', '2,100.00', '2,000.50', 'Completed', 'EGP'],
  ['ST-1003', '2026-11-12', '500', '490', 'Pending', 'EGP'],
  ['ST-1004', 'not a date', '100', '90', 'Settled', 'EGP'],
  ['ST-1001', '2026-11-10', '1,050.00', '1,000.00', 'Settled', 'EGP'],
];
const balanceOf = async method => (await boxes.currentBalances(pool, { tenantId: T })).get(`${method}|EGP`)?.balance ?? 0;
const fakeFetch = routes => async url => {
  const hit = routes.find(route => url.includes(route.match));
  const status = hit ? hit.status || 200 : 404;
  return { ok: status < 400, status, text: async () => JSON.stringify(hit ? hit.body : {}) };
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  settle = require('../../lib/paymobSettlements');
  boxes = require('../../lib/boxBalances');
  ({ setTenantSetting } = require('../../lib/tenantSettings'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

test('the sheet is read: net amounts, day-first dates, pending and broken rows skipped with a reason, a repeated id once', () => {
  const { parseSettlementTable } = require('../../lib/paymobSettlements');
  const parsed = parseSettlementTable(SHEET);
  assert.deepEqual(parsed.settlements.map(row => [row.id, row.date, row.amount]), [['ST-1001', '2026-11-10', 1000], ['ST-1002', '2026-11-11', 2000.5]]);
  assert.equal(parsed.skipped.length, 3);
  assert.ok(parsed.skipped.some(row => /لسه مش اتسوّت/.test(row.reason)));
  assert.ok(parseSettlementTable([['a', 'b'], [1, 2]]).error);
  const arabic = parseSettlementTable([['رقم التسوية', 'التاريخ', 'صافي'], ['991', '12/11/2026', '١٬٢٥٠٫٥']]);
  assert.deepEqual(arabic.settlements.map(row => [row.id, row.date, row.amount]), [['991', '2026-11-12', 1250.5]]);
  // Paymob's fee: the gap between the gross and the net, or its own column when the sheet has one; none when only the net is given.
  assert.deepEqual(parsed.settlements.map(row => row.fee), [50, 99.5]);
  const typed = parseSettlementTable([['رقم التسوية', 'التاريخ', 'صافي', 'العمولة'], ['992', '13/11/2026', '980', '20']]);
  assert.equal(typed.settlements[0].fee, 20);
  assert.equal(arabic.settlements[0].fee, undefined);
});

test('recording needs a bank box; then each settlement is one transfer, and reading the sheet again writes nothing', { skip }, async () => {
  await assert.rejects(() => settle.recordSettlements(T, [{ id: 'X1', date: TODAY, amount: 5, currency: 'EGP' }]), /خزنة/);
  await settle.saveSettings(T, { bank_box: BANK });
  const { settlements } = settle.parseSettlementTable(SHEET);
  assert.deepEqual((await settle.previewSettlements(T, settlements)).map(row => row.state), ['new', 'new']);
  const paymobBefore = await balanceOf('Paymob'); const bankBefore = await balanceOf(BANK);
  const done = await settle.recordSettlements(T, settlements, { actor: 'tester', today: TODAY });
  assert.deepEqual([done.recorded, done.already, done.failed.length], [2, 0, 0]);
  // 14 Dec 2026, the owner: «سجل اي مصاريف في الحسابات». What reached the bank is the net; the gap to the gross (50 + 99.5) is Paymob's fee, an expense
  // out of the Paymob box, so the box goes down by the whole gross.
  assert.equal(done.fees, 149.5);
  assert.equal(await balanceOf('Paymob'), paymobBefore - 3000.5 - 149.5);
  assert.equal(await balanceOf(BANK), bankBefore + 3000.5);
  const [fees] = await pool.query("SELECT amount, kind, account_code, account_name, journal_entry_id FROM box_withdrawals WHERE tenant_id=? AND idempotency_key LIKE 'pmfee-%' ORDER BY amount", [T]);
  assert.deepEqual(fees.map(row => [Number(row.amount), row.kind, row.account_code, row.account_name]), [[50, 'expense', '5875', 'عمولات Paymob'], [99.5, 'expense', '5875', 'عمولات Paymob']]);
  assert.ok(fees.every(row => row.journal_entry_id), 'each fee is a journal entry');
  const again = await settle.recordSettlements(T, settlements, { actor: 'tester', today: TODAY });
  assert.deepEqual([again.recorded, again.already], [0, 2]);
  assert.equal(await balanceOf('Paymob'), paymobBefore - 3000.5 - 149.5);
  assert.deepEqual((await settle.previewSettlements(T, settlements)).map(row => row.state), ['already', 'already']);
  const listed = await settle.listRecorded(T);
  assert.equal(listed.length, 2);
  assert.equal(listed[0].to, BANK);
});

test('the API pull: a fake Paymob answers, the new settlement is recorded once, the overlap with the sheet is not doubled', { skip }, async () => {
  await setTenantSetting('sys_payment_gateway', { active_provider: 'paymob', paymob: { enabled: true, api_key: 'test-key' } }, { tenantId: T });
  const page = { results: [
    { id: 'ST-1002', settlement_date: '2026-11-11', net_amount_cents: 200050, currency: 'EGP' },
    { id: 'ST-2001', settlement_date: '2026-11-13', net_amount_cents: 75000, fees_cents: 2500, currency: 'EGP' },
  ], next: null };
  const fetchImpl = fakeFetch([{ match: '/api/auth/tokens', body: { token: 'tok' } }, { match: '/api/acceptance/settlements', body: page }]);
  const before = await balanceOf('Paymob');
  const first = await settle.pullFromPaymob(T, { fetchImpl, today: TODAY });
  assert.equal(first.ok, true, first.error);
  assert.deepEqual([first.read, first.recorded, first.already], [2, 1, 1]);
  assert.equal(await balanceOf('Paymob'), before - 750 - 25);
  const second = await settle.pullFromPaymob(T, { fetchImpl, today: TODAY });
  assert.deepEqual([second.recorded, second.already], [0, 2]);
  assert.equal((await settle.getSettings(T)).last_pull_status, 'ok');
});

test('the API pull says why it could not: no key, key refused, settlements not readable', { skip }, async () => {
  await setTenantSetting('sys_payment_gateway', { active_provider: 'paymob', paymob: { enabled: true, api_key: 'test-key' } }, { tenantId: T });
  const refused = await settle.pullFromPaymob(T, { fetchImpl: fakeFetch([{ match: '/api/auth/tokens', status: 401, body: {} }]), today: TODAY });
  assert.equal(refused.ok, false); assert.match(refused.error, /رفض المفتاح/);
  const closed = await settle.pullFromPaymob(T, { fetchImpl: fakeFetch([{ match: '/api/auth/tokens', body: { token: 't' } }, { match: '/api/acceptance/settlements', status: 403, body: {} }]), today: TODAY });
  assert.equal(closed.ok, false); assert.match(closed.error, /ارفع كشف التسويات/);
  assert.equal((await settle.getSettings(T)).last_pull_status, 'error');
  await setTenantSetting('sys_payment_gateway', { active_provider: 'manual', paymob: { api_key: '' } }, { tenantId: T });
  const none = await settle.pullFromPaymob(T, { fetchImpl: fakeFetch([]), today: TODAY });
  assert.match(none.error, /مفتاح Paymob/);
});
