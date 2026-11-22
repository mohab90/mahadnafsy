'use strict';
/**
 * 22 Nov 2026, the owner: the tickets and the refunds are a source of new clients for the sales, collection and reception roles. A rep sees the problems and the
 * refunds of the clients assigned to THEM and of clients assigned to nobody; a client assigned to another rep never appears to them. Admins, managers and support
 * keep their scope. Real MariaDB, over HTTP with real sessions. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-reps-scope-it';
let pool; let app; const who = {};

const CLIENTS = {
  mineSales: ['sub-r-sales-a', 'st-r-sales-a', null],
  otherSales: ['sub-r-sales-b', 'st-r-sales-b', null],
  mineCs: ['sub-r-cs', null, 'st-r-collection'],
  nobody: ['sub-r-none', null, null],
  both: ['sub-r-both', 'st-r-sales-b', 'st-r-collection'],
};

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  for (const [key, id, role] of [['salesA', 'st-r-sales-a', 'SALES'], ['salesB', 'st-r-sales-b', 'SALES'], ['collection', 'st-r-collection', 'COLLECTION'],
    ['reception', 'st-r-reception', 'RECEPTION_DAQQI'], ['support', 'st-r-support', 'SUPPORT'], ['admin', 'st-r-admin', 'ADMIN']]) {
    who[key] = await signInStaff(pool, app, { tenantId: T, id, role, name: id });
  }
  for (const [id, sales, cs] of Object.values(CLIENTS)) {
    await pool.query('INSERT INTO subscribers (id, tenant_id, name, phone, assigned_sales_id, assigned_cs_id) VALUES (?, ?, ?, ?, ?, ?)', [id, T, `عميل ${id}`, `10${Math.floor(Math.random() * 1e8)}`, sales, cs]);
    await pool.query(
      `INSERT INTO support_tickets (id, tenant_id, ticket_code, subject, body, status, category, department, channel, subscriber_id) VALUES (?, ?, ?, ?, 'نص', 'open', 'general', 'support', 'web', ?)`,
      [`tk-${id}`, T, `TK-${id}`.slice(0, 20), `مشكلة ${id}`, id]);
    await pool.query(`INSERT INTO refund_requests (id, tenant_id, subscriber_id, amount, currency, status, branch_id) VALUES (?, ?, ?, 100, 'EGP', 'PENDING', 'branch-online-egypt')`, [`rf-${id}`, T, id]);
  }
  // A ticket with no client at all (a visitor's enquiry): nobody's, so every rep sees it.
  await pool.query(`INSERT INTO support_tickets (id, tenant_id, ticket_code, subject, body, status, category, department, channel) VALUES ('tk-visitor', ?, 'TK-VIS', 'زائر', 'نص', 'open', 'general', 'support', 'web')`, [T]);
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['refund_requests', 'support_tickets', 'subscribers', 'staff', 'users']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const ticketIds = async (user, path = '/api/admin/tickets?limit=100') => {
  const res = await app.call('GET', path, { session: who[user] });
  assert.equal(res.status, 200, `${user}: ${res.text}`);
  return res.body.tickets.map(t => t.id).sort();
};
const refundIds = async user => {
  const res = await app.call('GET', '/api/admin/finance/refunds?limit=100', { session: who[user] });
  assert.equal(res.status, 200, `${user}: ${res.text}`);
  return res.body.rows.map(r => r.id).sort();
};

test('a sales rep sees the tickets of their own clients, of clients assigned to nobody and of no client; not another rep\'s', { skip }, async () => {
  assert.deepEqual(await ticketIds('salesA'), ['tk-sub-r-none', 'tk-sub-r-sales-a', 'tk-visitor']);
  assert.deepEqual(await ticketIds('salesB'), ['tk-sub-r-both', 'tk-sub-r-none', 'tk-sub-r-sales-b', 'tk-visitor'], 'a client owned in sales by B is B\'s even when collection holds it too');
});

test('a collection officer and the front desk follow the same rule', { skip }, async () => {
  assert.deepEqual(await ticketIds('collection'), ['tk-sub-r-both', 'tk-sub-r-cs', 'tk-sub-r-none', 'tk-visitor']);
  assert.deepEqual(await ticketIds('reception'), ['tk-sub-r-none', 'tk-visitor'], 'the desk owns no client, so only the unassigned ones');
});

test('support and the administration keep seeing every ticket they saw', { skip }, async () => {
  const everything = ['tk-sub-r-both', 'tk-sub-r-cs', 'tk-sub-r-none', 'tk-sub-r-sales-a', 'tk-sub-r-sales-b', 'tk-visitor'];
  assert.deepEqual(await ticketIds('support'), everything);
  assert.deepEqual(await ticketIds('admin'), everything);
});

test('the counts and the inbox of a rep follow the same scope', { skip }, async () => {
  const list = await app.call('GET', '/api/admin/tickets', { session: who.salesA });
  assert.equal(list.body.counts.all, 3);
  assert.equal(list.body.total, 3);
  const inbox = await app.call('GET', '/api/admin/cs/inbox', { session: who.salesA });
  assert.equal(inbox.status, 200, inbox.text);
  assert.deepEqual(inbox.body.tickets.map(t => t.id).sort(), ['tk-sub-r-none', 'tk-sub-r-sales-a', 'tk-visitor']);
  assert.equal(inbox.body.counts.waiting, 3);
});

test('another rep\'s ticket cannot be opened, answered or closed by guessing its id; their own and an unassigned one can', { skip }, async () => {
  const other = 'tk-sub-r-sales-b';
  assert.equal((await app.call('GET', `/api/admin/tickets/${other}`, { session: who.salesA })).status, 404);
  assert.equal((await app.call('POST', `/api/admin/tickets/${other}/reply`, { session: who.salesA, body: { body: 'مرحبا' } })).status, 404);
  assert.equal((await app.call('PUT', `/api/admin/tickets/${other}/status`, { session: who.salesA, body: { status: 'closed', closed_reason: 'x' } })).status, 404);
  assert.equal((await app.call('GET', '/api/admin/tickets/tk-sub-r-sales-a', { session: who.salesA })).status, 200);
  assert.equal((await app.call('GET', '/api/admin/tickets/tk-sub-r-none', { session: who.salesA })).status, 200);
  assert.equal((await app.call('GET', `/api/admin/tickets/${other}`, { session: who.salesB })).status, 200);
});

test('the refunds of a rep are their own clients\' and the unassigned ones\', with no 403 on the way in', { skip }, async () => {
  assert.deepEqual(await refundIds('salesA'), ['rf-sub-r-none', 'rf-sub-r-sales-a']);
  assert.deepEqual(await refundIds('salesB'), ['rf-sub-r-both', 'rf-sub-r-none', 'rf-sub-r-sales-b']);
  assert.deepEqual(await refundIds('collection'), ['rf-sub-r-both', 'rf-sub-r-cs', 'rf-sub-r-none']);
  assert.deepEqual(await refundIds('reception'), ['rf-sub-r-none']);
  assert.equal((await refundIds('admin')).length, 5, 'the administration keeps every refund');
  assert.equal((await refundIds('support')).length, 5, 'and so does support');
});
