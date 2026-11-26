'use strict';
/**
 * 25 Nov 2026 (review of the comparison report): F7 a workflow's saved conditions limit who it runs on; F8 «تحوّل لعميل» and «تغيّرت الحالة» read the lead's status
 * history, not updated_at (a corrected note is not a change of status); F9 the «معاينة» count uses the engine's own matching for every trigger; S10 «days since» is
 * counted in Cairo's calendar. Real MariaDB and the real engine. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-default';
let pool; let app; let admin; let engine; let dates;

const lead = (id, status) => pool.query(
  "INSERT INTO leads (id, tenant_id, name, source, status, hidden, created_at) VALUES (?, ?, ?, 'facebook', ?, 0, UTC_TIMESTAMP())", [id, T, `ليد ${id}`, status]);
const workflow = (id, trigger, { conditions = [], config = { days: '1' } } = {}) => pool.query(
  `INSERT INTO automation_workflows (id, tenant_id, name, \`trigger\`, action, enabled, conditions_json, action_config_json, created_at)
   VALUES (?, ?, ?, ?, 'notify_admin', 1, ?, ?, NOW())`, [id, T, id, trigger, JSON.stringify(conditions), JSON.stringify(config)]);
const matched = async id => {
  const results = await engine.runAutomationWorkflows({ tenantId: T });
  return results.find(row => row.workflowId === id)?.matchedLeads;
};
const history = (leadId, to, daysAgo) => pool.query(
  `INSERT INTO lead_timeline (id, tenant_id, lead_id, event_type, description, meta_json, at)
   VALUES (UUID(), ?, ?, 'status_changed', 'x', ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY))`, [T, leadId, JSON.stringify({ from: 'new', to }), daysAgo]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  engine = require('../../lib/automationEngine');
  dates = require('../../lib/dates');
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-auto-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['automation_workflows', 'lead_timeline', 'leads', 'automation_log']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close?.(); await pool.end();
});

test('F7: a workflow with conditions runs only on the rows that satisfy them', { skip }, async () => {
  await lead('a-new', 'new'); await lead('a-int', 'interested');
  await workflow('wf-all', 'new_lead', { config: { days: '1' } });
  assert.equal(await matched('wf-all'), 1, 'the trigger matches the new lead only');
  await workflow('wf-cond', 'lead_score_threshold', { config: { scoreThreshold: '0' }, conditions: [{ field: 'status', operator: 'equals', value: 'interested' }] });
  assert.equal(await matched('wf-cond'), 1, 'two leads match the trigger, one satisfies the condition');
  await workflow('wf-none', 'lead_score_threshold', { config: { scoreThreshold: '0' }, conditions: [{ field: 'nothing_here', operator: 'equals', value: 'x' }] });
  assert.equal(await matched('wf-none'), 0, 'a condition on a field the row does not carry lets nobody through');
});

test('F8: a corrected note on a converted lead is not a new conversion; a real conversion is', { skip }, async () => {
  await lead('c-old', 'converted'); await history('c-old', 'converted', 40);
  await pool.query("UPDATE leads SET notes='تصحيح', updated_at=UTC_TIMESTAMP() WHERE id='c-old'");
  await lead('c-new', 'converted'); await history('c-new', 'converted', 0);
  await workflow('wf-conv', 'lead_converted', { config: { days: '2' } });
  assert.equal(await matched('wf-conv'), 1, 'only the lead converted within the window');
  await workflow('wf-chg', 'lead_status_changed', {});
  await lead('s-note', 'interested'); await history('s-note', 'interested', 10);
  await pool.query("UPDATE leads SET notes='ملاحظة', updated_at=UTC_TIMESTAMP() WHERE id='s-note'");
  await lead('s-real', 'contacted'); await history('s-real', 'contacted', 0);
  assert.equal(await matched('wf-chg'), 1, 'a status changed in the last day, not an edited note');
});

test('F9: the preview counts every trigger the engine supports', { skip }, async () => {
  const preview = id => app.call('POST', `/api/admin/automation-workflows/run-single/${id}`, { session: admin });
  for (const [id, expected] of [['wf-conv', 1], ['wf-chg', 1], ['wf-cond', 2], ['wf-all', 1]]) {
    const response = await preview(id);
    assert.equal(response.status, 200, response.text);
    assert.equal(response.body.matchedLeads, expected, id);
  }
});

test('S10: days since are Cairo\'s calendar days, not UTC\'s', { skip }, async () => {
  const sql = dates.sqlCairoDaysSince('t.d');
  assert.ok(!/NOW\(\)/i.test(sql), 'the day is fixed to Cairo, not asked of the clock of the database');
  const cairoMidnight = dates.cairoDayStartUtc(dates.cairoToday());
  const [[row]] = await pool.query(`SELECT ${sql} AS n FROM (SELECT ? - INTERVAL 30 MINUTE AS d) t`, [cairoMidnight]);
  assert.equal(Number(row.n), 1, 'half an hour before today\'s Cairo midnight is yesterday there, one day ago, at any hour of the day');
});
