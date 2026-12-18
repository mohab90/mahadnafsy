'use strict';
// «تنبيه سلامة البيانات المالية» came back on 15, 16 and 17 Dec 2026 with the same «10 دفعوا ومش قادرين يفتحوا حاجة» and «3 ليدز اتحولت لعملاء من غير ملف
// عميل». The doors that made them, the alert that repeated, and the repairs the admin screen now runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const notification = require('../lib/notification');
const created = [];
notification.createNotification = async (...args) => { created.push(args); };
const checks = require('../lib/reconcileChecks');
let findings = [];
checks.runReconcile = async () => findings;
const reconcileJob = require('../lib/reconcileJob');
const { syncCourseEntitlements } = require('../lib/entitlements');
const { transitionLead } = require('../lib/leadState');
const paidWithoutAccess = require('../lib/paidWithoutAccess');
const convertedLeads = require('../lib/convertedLeadsWithoutClient');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

function syncDb() {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("status='active' AND course_id IS NOT NULL FOR UPDATE")) return [[{ course_id: 'paid-course' }, { course_id: 'free-course' }]];
      if (sql.includes('SELECT x.course_id')) return [[{ course_id: 'paid-course' }]];
      if (sql.includes('SELECT id,status FROM enrollments')) return [[{ id: `enr-${params[2]}`, status: 'active' }]];
      if (/^\s*SELECT/i.test(sql)) return [[]];
      return [{ affectedRows: 1 }];
    },
  };
}

test('saving a client with a course list that leaves out a paid course does not close it', async () => {
  const db = syncDb();
  const result = await syncCourseEntitlements({ tenantId: 't1', subscriberId: 's1', courses: [], source: 'subscriber_admin', actor: 'desk' }, db);
  assert.deepEqual(result.kept, ['paid-course']);
  const revoked = db.calls.filter(call => call.sql.includes("SET status='revoked'")).map(call => call.params[1]);
  assert.deepEqual(revoked, ['enr-free-course'], 'an unpaid course still follows the list; the paid one is kept');
  assert.match(read('routes', 'admin', 'subscribers.js'), /keptPaidCourses/);
});

test('a paid retake reopens the course when the client cannot open it any more', () => {
  const route = read('routes', 'subscriber-payments.js');
  assert.match(route, /const retakeReopens = isRetake && isPaid/);
  assert.match(route, /itemAccessOpen\(conn/);
  assert.match(route, /\(!isRetake \|\| retakeReopens\)/);
});

test('a lead is not «converted» on an archived file; a file merged into a live one still counts', async () => {
  const seen = [];
  const db = { async query(sql, params) {
    seen.push(sql);
    if (sql.includes('FROM leads')) return [[{ id: 'lead-1', status: 'interested', hidden: 0 }]];
    return [[]];
  } };
  await assert.rejects(transitionLead({ tenantId: 't1', leadId: 'lead-1', toStatus: 'converted', db, force: true, metadata: { subscriberId: 'archived' } }), /قبل إنشاء العميل/);
  const lookup = seen.find(sql => sql.includes('FROM subscribers'));
  assert.match(lookup, /deleted_at IS NULL OR merged_into_id IN \(SELECT id FROM subscribers WHERE tenant_id=\? AND deleted_at IS NULL\)/);
  assert.match(checks.LIVE_SUBSCRIBER_FOR_LEAD, /k\.id=s\.merged_into_id/);
});

test('the integrity alert is raised once per finding set: unchanged it is updated in place, changed counts raise a new one, with a link to the repair', async () => {
  findings = [{ key: 'paid_course_no_access_at_all', n: 10, severity: 'critical', name: 'x' }, { key: 'converted_leads_without_subscriber', n: 3, severity: 'critical', name: 'y' }];
  created.length = 0;
  let stored = null;
  const updates = [];
  const pool = { async query(sql, params) {
    if (sql.includes('FROM notifications')) return [[stored && stored.data === params[2] ? { id: 'n1' } : undefined]];
    if (sql.startsWith('UPDATE notifications')) { updates.push(params); return [{ affectedRows: 1 }]; }
    return [[]];
  } };
  await reconcileJob.runOnce(pool);
  assert.equal(created.length, 1);
  const [, title, message, data] = created[0];
  assert.equal(title, 'تنبيه سلامة البيانات المالية');
  assert.match(message, /المالية ← المطابقة/);
  assert.equal(data.path, '/dashboard/financial/reconciliation');
  assert.deepEqual(data.counts, { converted_leads_without_subscriber: 3, paid_course_no_access_at_all: 10 });
  stored = { data: JSON.stringify(data) };
  await reconcileJob.runOnce(pool);
  assert.equal(created.length, 1, 'the same findings: no second alert');
  assert.equal(updates.length, 1);
  assert.match(updates[0][0], /لسه زي ما هي في آخر فحص/);
  findings = [{ key: 'paid_course_no_access_at_all', n: 4, severity: 'critical', name: 'x' }];
  await reconcileJob.runOnce(pool);
  assert.equal(created.length, 2, 'fewer cases is news');
});

test('a converted lead with no client is linked to the one client with its phone, sent back when there is none, and left for a person when unclear', async () => {
  const lead = { id: 'lead-1', phone: '+20 101 234 5678', email: '' };
  const answer = (candidates, before = null) => ({ async query(sql) {
    if (sql.includes('FROM subscribers')) return [candidates];
    if (sql.includes('FROM lead_timeline')) return [[before]];
    return [[]];
  } });
  assert.deepEqual(await convertedLeads.decide(answer([{ id: 's1', name: 'أ', client_code: 'C1', lead_id: null }]), 't1', lead),
    { action: 'link', subscriberId: 's1', clientName: 'أ', clientCode: 'C1' });
  assert.deepEqual(await convertedLeads.decide(answer([], { status: 'interested' }), 't1', lead), { action: 'reopen', toStatus: 'interested' });
  assert.deepEqual(await convertedLeads.decide(answer([]), 't1', lead), { action: 'reopen', toStatus: 'new' });
  assert.equal((await convertedLeads.decide(answer([{ id: 's1' }, { id: 's2' }]), 't1', lead)).action, 'skip');
  assert.equal((await convertedLeads.decide(answer([{ id: 's1', lead_id: 'other' }]), 't1', lead)).action, 'skip');
  assert.equal(convertedLeads.digits('+20 101 234 5678'), '1012345678');
});

test('the repairs change nothing without the cases named, and the screen reads them in words', async () => {
  await assert.rejects(paidWithoutAccess.apply({}, 't1', []), error => error.statusCode === 400);
  await assert.rejects(convertedLeads.apply({}, 't1', null), error => error.statusCode === 400);
  const [row] = paidWithoutAccess.describe([{ pay: { id: 'p1', subscriber_id: 's1', client_name: 'سارة', client_code: 'C9', course_id: 'c1', amount: '1500', currency: 'EGP' }, action: 'skip', reason: 'الفلوس اترجعت للعميل' }]);
  assert.equal(row.clientName, 'سارة');
  assert.equal(row.reason, 'الفلوس اترجعت للعميل');
  const tool = read('tools', 'fix-paid-without-access.cjs');
  assert.match(tool, /require\('\.\.\/lib\/paidWithoutAccess'\)/);
  assert.match(tool, /--apply needs --id/);
  assert.match(read('tools', 'fix-converted-leads-without-client.cjs'), /--apply needs --id/);
});

test('the repair endpoints are admins only, and apply needs confirm and the ticked ids', () => {
  const route = read('routes', 'integrity-repair.js');
  assert.match(route, /router\.get\('\/api\/admin\/integrity\/:repair', requireAuth, requireAdmin/);
  assert.match(route, /router\.post\('\/api\/admin\/integrity\/:repair\/apply', requireAuth, requireAdmin/);
  assert.match(route, /req\.body\?\.confirm !== true/);
  assert.match(read('lib', 'registerRoutes.js'), /'\.\.\/routes\/integrity-repair'/);
  const panel = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'financial', 'ReconciliationPanel.tsx'), 'utf8');
  assert.match(panel, /showRepairs && !branchFilter && <IntegrityRepairSection \/>/);
});
