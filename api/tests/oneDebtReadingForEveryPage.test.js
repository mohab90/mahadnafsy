'use strict';
/**
 * 17 Dec 2026 live test: what clients owe showed five totals — 8.51M (management board alert), 7.66M (assistant's daily report), 9.13M (installments page),
 * 9.10M (ageing) and 12.70M («أرصدة مستحقة») — the ageing and the installments page said «0 متأخر» in every band, and the biggest debtors were the old import's
 * placeholder accounts. What a client owes is now one sum (lib/outstandingBalances.js clientOwes) over one read (lib/unpaidClients.js allOwingClients), and each
 * page cuts its figure from it under a named rule.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { isPlaceholderClient, nameIsInventedAddress } = require('../lib/placeholderClient');
const { clientOwes } = require('../lib/outstandingBalances');
const unpaid = require('../lib/unpaidClients');
const dailyChecks = require('../lib/dailyChecks');

test('an import placeholder is a name that is only an invented address AND a phone that reaches nobody; a real client never is', () => {
  assert.equal(isPlaceholderClient({ name: 'x123@mahad.com', phone: '8888888888' }), true);
  assert.equal(isPlaceholderClient({ name: 'Ahmed.Ali@MAHAD.COM ', phone: '' }), true);
  assert.equal(isPlaceholderClient({ name: 'a@lead.local', phone: null }), true);
  assert.equal(isPlaceholderClient({ name: 'a@example.com', phone: '3333333333' }), true);
  assert.equal(isPlaceholderClient({ name: 'x123@mahad.com', phone: '01012345678' }), false, 'a real phone: a real client who still owes');
  assert.equal(isPlaceholderClient({ name: 'محمد علي', phone: '8888888888' }), false, 'a real name still owes');
  assert.equal(isPlaceholderClient({ name: 'someone@gmail.com', phone: '' }), false, 'a real mailbox is not invented');
  assert.equal(nameIsInventedAddress('user@mahadnafsy.com'), true);
  assert.equal(nameIsInventedAddress('not an address'), false);
  assert.equal(isPlaceholderClient(null), false);
});

test('what one client owes: pounds at the rates, a currency with no rate kept apart and never added, nothing owed is null', () => {
  const rates = { EGP: 1, SAR: 13 };
  const owes = clientOwes([
    { currency: 'EGP', expected: 3000, paid: 1000, remaining: 2000 },
    { currency: 'SAR', expected: 500, paid: 400, remaining: 100 },
    { currency: 'KWD', expected: 80, paid: 30, remaining: 50 },
    { currency: 'EGP', expected: 900, paid: 900, remaining: 0 },
  ], rates);
  assert.deepEqual(owes, { expected: 3000 + 6500, paid: 1000 + 5200, outstanding: 2000 + 1300, unconverted: { KWD: 50 } });
  assert.equal(clientOwes([{ currency: 'EGP', expected: 10, paid: 10, remaining: 0 }], rates), null);
  assert.deepEqual(clientOwes([{ currency: 'KWD', expected: 5, paid: 0, remaining: 5 }], rates).unconverted, { KWD: 5 });
});

const row = (id, branch, sinceDays, outstanding, over = {}) => ({ id, name: id, branch, sinceDays, outstanding, lastPaid: null, from: `2026-01-${String(id.length).padStart(2, '0')}`, ...over });

test('the ageing bands cover every owing client (the «أرصدة مستحقة» total); late is past LATE_DAYS; the online late part is the alert', () => {
  const rows = [
    row('a', 'ONLINE_EGYPT', 10, 100), row('b', 'ONLINE_SAUDI', 29, 200), row('c', 'DAQQI', 75, 400),
    row('d', 'ONLINE_ABROAD', 400, 800, { unconverted: { KWD: 10 } }), row('e', 'DAQQI', null, 50),
  ];
  const { bands, total } = unpaid.agingBands(rows);
  assert.deepEqual(bands.map(b => [b.key, b.count, b.egp]), [['current', 2, 150], ['d60', 1, 200], ['d90', 1, 400], ['d180', 0, 0], ['older', 1, 800]]);
  assert.deepEqual(bands.find(b => b.key === 'older').unconverted, { KWD: 10 });
  assert.equal(total.clients, 5); assert.equal(total.egp, 1550);
  assert.deepEqual([total.late.clients, total.late.egp], [3, 1400]);
  assert.deepEqual([total.lateOnline.clients, total.lateOnline.egp], [2, 1000]);
  assert.equal(bands[0].late, false);
  assert.ok(bands.slice(1).every(b => b.late));
  assert.equal(unpaid.silentFor({ sinceDays: 28 }), false, 'paid 28 days ago is not late');
  assert.equal(unpaid.silentFor({ sinceDays: 29 }), true);
  assert.equal(unpaid.silentFor({ sinceDays: null }), false);
  assert.equal(unpaid.silentFor({ sinceDays: 61 }, 60), true);
});

test('«المتأخرين» and the daily report are cut from the one owing read: online, past 28 days, the longest silent first; the report names both windows', async t => {
  const db = require('../lib/db');
  const original = db.cached;
  const all = [
    row('aa', 'ONLINE_EGYPT', 90, 1000, { from: '2026-09-20' }), row('b', 'ONLINE_EGYPT', 10, 999, { from: '2026-12-09' }),
    row('ccc', 'DAQQI', 300, 5000, { from: '2026-02-22' }), row('d', 'ONLINE_SAUDI', 40, 300, { from: '2026-11-09' }),
  ];
  const keys = [];
  db.cached = (key, ttl, fn) => { keys.push(key); return Promise.resolve(all); };
  t.after(() => { db.cached = original; });
  const late = await unpaid.lateClients(null, { tenantId: 't1', today: '2026-12-19' });
  assert.deepEqual(late.map(r => r.id), ['aa', 'd'], 'online only, 28 days, oldest first');
  assert.ok(late.every(r => !('from' in r)));
  assert.equal(keys[0], 'figures:owing-clients:t1:all:2026-12-19', 'the same held read as «تقرير التقادم»');
  const money = await dailyChecks.overdueMoney({ query: async () => [[]] }, { tenantId: 't1', today: '2026-12-19' });
  assert.equal(money.online.count, 2); assert.equal(money.online.egp, 1300); assert.equal(money.online.days, 28);
  assert.deepEqual(money.online.twoMonths, { count: 1, egp: 1000 });
  const text = dailyChecks.composeDailyChecks({ to: '2026-12-19', problems: [], overdue: { ...money, dokki: { count: 0, egp: 0, top: [] }, instalments: null } });
  assert.match(text, /أونلاين متأخرين \(مدفعوش من أكتر من 28 يوم\): 2 عميل — عليهم 1,300 ج \(نفس رقم «المتأخرين» في لوحة الإدارة\)/);
  assert.match(text, /منهم 1 عميل بقالهم أكتر من شهرين — 1,000 ج/);
});
