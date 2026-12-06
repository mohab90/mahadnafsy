'use strict';
/**
 * 6 Dec 2026 live test: «لوحة الإدارة» said «58 تذكرة مفتوحة» and the page it opens («مشاكل العملاء») said 0 — the board counted every open ticket of
 * every department, deleted ones too; the page shows the administration's queue. Real MariaDB, the real app over HTTP: the board's figure is the page's
 * «مستني» tile, whatever else is in the table. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-ticket-figure-it';
let pool; let app; let admin;

const ticket = (id, department, status, { deleted = false, channel = 'staff' } = {}) => pool.query(
  `INSERT INTO support_tickets (id, tenant_id, subject, department, status, channel, created_at, deleted_at)
   VALUES (?, ?, 'مشكلة', ?, ?, ?, NOW(), ${deleted ? 'NOW()' : 'NULL'})`, [id, T, department, status, channel]);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-tf-admin', role: 'ADMIN', name: 'المدير' });
  await ticket('tk-tf-1', 'support', 'open');
  await ticket('tk-tf-2', 'support', 'in_progress');
  await ticket('tk-tf-3', 'sales', 'open');                           // sales' own question: its page, not this one
  await ticket('tk-tf-4', 'support', 'open', { deleted: true });     // deleted
  await ticket('tk-tf-5', 'support', 'resolved');                    // solved: the archive
  await ticket('tk-tf-6', 'accounts', 'open', { channel: 'web' });   // written on the site: in view whatever the department
  await pool.query("INSERT INTO contact_messages (id, tenant_id, name, phone, message, status, created_at) VALUES ('cm-tf-1', ?, 'زائر', '0100', 'سؤال', 'new', NOW())", [T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['support_tickets', 'contact_messages']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  await app?.close(); await pool.end().catch(() => {});
});

test('the board\'s figure is what the page it opens shows waiting', { skip }, async () => {
  const { waitingOnTheAdministration } = require('../../lib/ticketBranchQueue');
  const figure = await waitingOnTheAdministration(pool, T);
  assert.equal(figure, 4, 'two support tickets, the one written on the site, and the unanswered message');
  const page = await app.call('GET', '/api/admin/cs/inbox', { session: admin });
  assert.equal(page.status, 200, page.text);
  assert.equal(page.body.counts.waiting, figure);
});
