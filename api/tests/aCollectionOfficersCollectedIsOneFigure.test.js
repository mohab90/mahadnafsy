'use strict';
/**
 * 17 Dec 2026 live test: one collection officer, one month, three «collected» figures — 94,258 of 100,000 on the admin's HR card, «إيرادات هذا الشهر 97,417»
 * on her own home (the payments she typed in) and 92.7k on «مركز الأونلاين ← الأهداف» (the payments she typed in, online only). What a collection officer
 * collected is now one reading (lib/staffTargetBoard.js officersCollected: what her clients paid), read by all three.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle, read } = require('./support/repo');
const { officersCollected, measureOf } = require('../lib/staffTargetBoard');
const { cairoDayStartUtc } = require('../lib/dates');

test('what each officer\'s clients paid: one query, Cairo-day bounds, by officer', async () => {
  const seen = [];
  const db = { query: async (sql, params) => { seen.push({ sql, params }); return [[{ id: 'doaa', money: '94258.4' }, { id: 'mariem', money: 107987 }]]; } };
  const byId = await officersCollected(db, { tenantId: 't1', from: '2026-12-01', to: '2027-01-01' });
  assert.equal(byId.get('doaa'), 94258.4);
  assert.equal(byId.get('mariem'), 107987);
  assert.match(seen[0].sql, /sub\.assigned_cs_id/);
  assert.match(seen[0].sql, /NOT IN \('DAQQI','TAGAMOA'\)/);
  assert.deepEqual(seen[0].params, ['t1', cairoDayStartUtc('2026-12-01'), cairoDayStartUtc('2027-01-01')], 'the month as Cairo days, like every other figure of the board');
});

test('an officer with a money target is measured by it; the HR card, the home and the online targets tab read that same figure', () => {
  const measure = measureOf({ role: 'collection', monthly_target: 100000, monthly_target_type: 'egp' }, { collectedMoney: 94258, collected: 10, due: 20 });
  assert.deepEqual(measure, { key: 'collected', label: 'المحصّل', unit: 'egp', actual: 94258, target: 100000 });
  const board = read('api/lib/staffTargetBoard.js');
  assert.match(board, /officersCollected\(db, \{ tenantId, from: b\.start, to: b\.end \}\)/, 'the HR board');
  const summary = read('api/routes/admin/stafflists.js');
  assert.match(summary, /officersCollected\(pool, \{ tenantId, from: startDay/, 'the online team summary');
  assert.match(summary, /row\(officer\.id\)\.collected = Math\.round\(officers\.get\(officer\.id\) \|\| 0\)/);
  const me = read('api/routes/hr/reports.js');
  assert.match(me, /measure: boardLine \?/, 'the officer\'s own HR snapshot carries her board line');
});

test('the officer\'s home card shows her board line with its target, and names the recorded payments when there is no money measure', t => {
  const home = bundle('admin/pages/dashboard/tabs/StaffHomeTab.tsx');
  if (!home) return t.skip('admin dependencies are not installed here');
  assert.deepEqual(home.collectedCard({ key: 'collected', label: 'المحصّل', unit: 'egp', actual: 94258, target: 100000, pct: 94 }, 97417),
    { title: 'المحصّل هذا الشهر', value: '94,258 ج من 100,000 ج' });
  assert.deepEqual(home.collectedCard(null, 97417), { title: 'دفعات سجّلتها هذا الشهر', value: '97,417 ج' });
  assert.deepEqual(home.collectedCard({ key: 'resolved', label: 'مشاكل', unit: 'count', actual: 3, target: 5, pct: 60 }, 500), { title: 'دفعات سجّلتها هذا الشهر', value: '500 ج' });
});
