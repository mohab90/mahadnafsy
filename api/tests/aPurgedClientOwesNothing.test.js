'use strict';

// 18 Dec 2026 live test: a purged (deleted for good) test customer kept its instalment plan, and lib/reportRunner.js lateInstalments read the instalments of any
// client, deleted or not — late debt with no name from 2027-01-19. The purge now closes every open plan (lib/planFollowsMoney.js closeClientPlans), every
// late/due/ageing query keeps to clients still on the books (lib/installmentEntries.js LIVE_CLIENT), and tools/close-orphan-instalment-plans.cjs repairs
// plans left open before (dry run by default).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { closeClientPlans } = require('../lib/planFollowsMoney');
const { LIVE_CLIENT } = require('../lib/installmentEntries');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('closing a client\'s plans keeps what was paid and drops the open instalments', async () => {
  const plan = {
    id: 'p1', currency: 'EGP', total_amount: 3700, installments_count: 4, installment_amounts: '[1000,1000,1000,700]',
    due_dates: '["2027-01-18","2027-02-18","2027-03-18","2027-04-18"]', paid_dates: '[]', paid_amounts: '[100]', payment_ids: '[]',
  };
  const writes = [];
  const db = {
    async query(sql, params) {
      if (/FROM installment_plans WHERE tenant_id=\? AND subscriber_id=\?/.test(sql)) return [[plan]];
      if (/FROM installment_plans WHERE id = \?/.test(sql)) return [[]];
      writes.push({ sql, params });
      return [{ affectedRows: 1 }];
    },
  };
  const closed = await closeClientPlans(db, { tenantId: 't', subscriberId: 's1', today: '2026-12-18' });
  assert.equal(closed.length, 4, 'four open instalments');
  assert.equal(closed.reduce((sum, row) => sum + row.amount, 0), 3600, 'what they still asked for');
  const update = writes.find(row => /UPDATE installment_plans SET/.test(row.sql));
  assert.match(update.sql, /status='cancelled'/);
  assert.deepEqual(JSON.parse(update.params[0]), [100], 'the 100 paid stays as a closed instalment');
});

test('the purge closes the plans before the client is marked purged', () => {
  const src = read('api/routes/core/catalog.js');
  assert.match(src, /require\('\.\.\/\.\.\/lib\/planFollowsMoney'\)/);
  const purge = src.slice(src.indexOf("'/api/admin/subscribers/:id/purge'"));
  assert.ok(purge.indexOf('closeClientPlans(conn') > 0 && purge.indexOf('closeClientPlans(conn') < purge.indexOf('SET purged_at=NOW()'));
});

test('every late, due and ageing query keeps to clients still on the books', () => {
  assert.match(LIVE_CLIENT, /deleted_at IS NULL/);
  const runner = read('api/lib/reportRunner.js');
  const late = runner.slice(runner.indexOf('async function lateInstalments'), runner.indexOf('async function dokkiRounds'));
  assert.match(late, /JOIN subscribers s ON s\.id = e\.subscriber_id AND s\.tenant_id = e\.tenant_id AND s\.deleted_at IS NULL/);
  assert.doesNotMatch(late, /LEFT JOIN subscribers/);
  assert.match(late, /entryOutstandingOf/, 'a part already paid comes off');
  const ageing = runner.slice(runner.indexOf('async function instalmentAgeing'), runner.indexOf('const ROW_CAP'));
  assert.match(ageing, /\$\{LIVE_CLIENT\}/);
  for (const file of ['api/lib/ownerDailyReport.js', 'api/lib/overviewBoard.js', 'api/lib/managementHub.js']) assert.match(read(file), /\$\{LIVE_CLIENT\}/, file);
  for (const file of ['api/lib/staffTargetBoard.js', 'api/lib/dokkiReports.js', 'api/lib/managementReports.js', 'api/routes/finance/cockpit.js', 'api/lib/installmentEntries.js']) {
    assert.match(read(file), /s\.deleted_at IS NULL/, file);
  }
});

test('the repair tool reports by default, never closes an archived client\'s plan, and closes a purged one\'s or one whose item is gone', async () => {
  const { decide } = require('../tools/close-orphan-instalment-plans.cjs');
  const dbOf = ({ client, held = 0, paid = 0 }) => ({
    async query(sql) {
      if (/FROM subscribers/.test(sql)) return [[client]];
      if (/FROM enrollments/.test(sql)) return [[{ n: held }]];
      if (/FROM payments/.test(sql)) return [[{ n: paid }]];
      throw new Error(`unexpected ${sql}`);
    },
  });
  const plan = { subscriber_id: 's1', course_id: 'c1', bundle_id: null };
  assert.equal((await decide(dbOf({ client: { id: 's1', purged_at: '2026-12-18', deleted_at: '2026-12-18' } }), 't', plan)).action, 'close');
  assert.equal((await decide(dbOf({ client: { id: 's1', purged_at: null, deleted_at: '2026-12-18' } }), 't', plan)).action, 'skip');
  assert.equal((await decide(dbOf({ client: { id: 's1' }, held: 1 }), 't', plan)).action, 'skip');
  assert.equal((await decide(dbOf({ client: { id: 's1' }, paid: 1 }), 't', plan)).action, 'skip');
  assert.equal((await decide(dbOf({ client: { id: 's1' } }), 't', plan)).action, 'close');
  const src = read('api/tools/close-orphan-instalment-plans.cjs');
  assert.match(src, /process\.argv\.includes\('--apply'\)/);
  assert.match(src, /writeFileSync\(file/, 'a backup before writing');
});
