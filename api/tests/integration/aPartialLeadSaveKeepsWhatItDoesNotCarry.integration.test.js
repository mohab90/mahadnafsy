'use strict';
/**
 * 25 Nov 2026 (comparison report, F1): saving an existing lead with only some fields wrote the name as «», the number and e-mail as empty and the source as «غير محدد» over
 * what it had. A field the request does not carry stays; one sent empty on purpose still clears. Against a real MariaDB over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-partial-lead-it';
let pool; let app; let admin; let leadId;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-partial-admin', role: 'ADMIN', name: 'المدير' });
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['lead_events', 'communications', 'leads']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close?.(); await pool.end();
});

const post = body => app.call('POST', '/api/admin/leads', { session: admin, body });
const row = async id => (await pool.query('SELECT name, email, phone, source, notes FROM leads WHERE tenant_id=? AND id=?', [T, id]))[0][0];

test('a save that carries only the notes leaves the name, number, e-mail and source as they were', { skip }, async () => {
  const made = await post({ name: 'منى أحمد', phone: '01019820001', email: 'mona@partial.test', source: 'facebook', notes: 'أول', status: 'new', branch: 'ONLINE_EGYPT' });
  assert.equal(made.status, 200, made.text);
  leadId = made.body.id;
  assert.ok(leadId);
  const saved = await post({ id: leadId, notes: 'اتغيرت', status: 'new', branch: 'ONLINE_EGYPT' });
  assert.equal(saved.status, 200, saved.text);
  const after = await row(leadId);
  assert.equal(after.name, 'منى أحمد');
  assert.equal(after.phone, '1019820001');
  assert.equal(after.email, 'mona@partial.test');
  assert.equal(after.source, 'facebook');
  assert.equal(after.notes, 'اتغيرت', 'what it did carry is saved');
});

test('an e-mail and notes sent empty on purpose are still cleared', { skip }, async () => {
  const saved = await post({ id: leadId, name: 'منى أحمد', phone: '01019820001', email: '', notes: '', source: 'facebook', status: 'new', branch: 'ONLINE_EGYPT' });
  assert.equal(saved.status, 200, saved.text);
  const after = await row(leadId);
  assert.ok(!after.email);
  assert.ok(!after.notes);
  assert.equal(after.name, 'منى أحمد');
});
