'use strict';
/**
 * 25 Nov 2026 (comparison report, F5): two members of staff editing one lead at once — the later save used to overwrite the earlier one without a word. The screen sends
 * the updatedAt it loaded; the save is refused with 409 «حد تاني عدّل العميل ده — حدّث الصفحة» when the row changed since, passes when it did not, and a partial save with
 * no version (F1) still works. Against a real MariaDB over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-lead-version-it';
let pool; let app; let admin; let leadId;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-lv-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['lead_events', 'communications', 'leads']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close?.(); await pool.end();
});

const post = body => app.call('POST', '/api/admin/leads', { session: admin, body });
const loaded = async () => (await app.call('GET', `/api/admin/leads?limit=100&ids=${leadId}`, { session: admin })).body[0];

test('a save made from a copy that someone else has since changed is refused and changes nothing', { skip }, async () => {
  const made = await post({ name: 'هالة', phone: '01019830001', email: 'hala@version.test', source: 'facebook', notes: 'أول', status: 'new', branch: 'ONLINE_EGYPT' });
  assert.equal(made.status, 200, made.text);
  leadId = made.body.id;
  assert.ok(made.body.updatedAt, 'the save answers with the new version');
  const copy = await loaded();
  assert.ok(copy.updatedAt, 'the list carries the version');

  // A colleague saves first (the version moves on).
  await pool.query("UPDATE leads SET notes='من زميلي', updated_at=DATE_ADD(updated_at, INTERVAL 30 SECOND) WHERE tenant_id=? AND id=?", [T, leadId]);
  const late = await post({ ...copy, notes: 'من شاشتي القديمة' });
  assert.equal(late.status, 409, late.text);
  assert.equal(late.body.code, 'LEAD_CHANGED');
  assert.match(late.body.error, /حد تاني عدّل العميل ده/);
  assert.equal((await pool.query('SELECT notes FROM leads WHERE tenant_id=? AND id=?', [T, leadId]))[0][0].notes, 'من زميلي');
});

test('after reloading, the save goes through and answers with the next version; a partial save without a version is never refused', { skip }, async () => {
  const fresh = await loaded();
  const first = await post({ ...fresh, notes: 'بعد التحديث' });
  assert.equal(first.status, 200, first.text);
  assert.ok(first.body.updatedAt);
  assert.equal((await pool.query('SELECT notes FROM leads WHERE tenant_id=? AND id=?', [T, leadId]))[0][0].notes, 'بعد التحديث');
  const partial = await post({ id: leadId, notes: 'جزئي', status: 'new', branch: 'ONLINE_EGYPT' });
  assert.equal(partial.status, 200, partial.text);
});

test('the version is not stored inside the lead', { skip }, async () => {
  const crm = (await pool.query('SELECT crm_json FROM leads WHERE tenant_id=? AND id=?', [T, leadId]))[0][0].crm_json;
  assert.ok(!/updatedAt/.test(String(crm)));
});
