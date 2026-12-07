'use strict';
/**
 * 3 Dec 2026, the owner: a new Dokki client is «موظف الدقي اللي سجّله» — the employee who registered them is their officer, by every path that makes a client
 * (a booking for someone new, the client form). Before, a Dokki client went to nobody. A test account, and the owner's own login, leave them unassigned;
 * an online client still follows the collection rules. Over HTTP, real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-dokki-owner-it';
const GRANTS = ['view_subscribers', 'manage_subscribers', 'manage_payments', 'view_leads', 'manage_leads'];
let pool; let app; let desk; let tester;

const officerOf = async phone => (await pool.query('SELECT assigned_cs_id FROM subscribers WHERE tenant_id=? AND phone=?', [T, phone]))[0][0]?.assigned_cs_id ?? null;
const book = (session, phone, branch = 'DAQQI') => app.call('POST', '/api/admin/subscriber-payments', { session, body: {
  client: { nameAr: 'عميل الدقي الجديد', phoneConfirmed: true }, subscriber: { name: 'عميل', phone, branch },
  payment: { paymentType: 'course', courseId: 'co-dk', amount: 100, currency: 'EGP', paymentMethod: 'خزنة الدقي', status: 'pending', date: new Date().toISOString().slice(0, 10), note: phone } } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT IGNORE INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-dk', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-dk-desk', role: 'RECEPTION_DAQQI', name: 'موظف الدقي', dataScope: 'all', branchId: 'branch-daqqi', permissions: GRANTS });
  tester = await signInStaff(pool, app, { tenantId: T, id: 'st-dk-test', role: 'RECEPTION_DAQQI', name: 'حساب تجربة', dataScope: 'all', branchId: 'branch-daqqi', permissions: GRANTS });
  await pool.query("UPDATE staff SET is_test=1 WHERE id='st-dk-test'");
});
after(async () => {
  if (!ENABLED) return;
  for (const table of ['payments', 'subscribers', 'courses']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('a booking for a new Dokki client gives them to the employee who registered them', { skip }, async () => {
  const booked = await book(desk, '01077700101');
  assert.equal(booked.status, 200, booked.text);
  assert.equal(await officerOf('1077700101'), 'st-dk-desk');
});

test('the client form does the same for a new Dokki client', { skip }, async () => {
  const made = await app.call('POST', '/api/admin/subscribers', { session: desk, body: { name: 'عميل من الفورم', phone: '01077700102', branch: 'DAQQI' } });
  assert.equal(made.status, 200, made.text);
  assert.equal(await officerOf('1077700102'), 'st-dk-desk');
});

test('a test account registering a Dokki client leaves them unassigned', { skip }, async () => {
  const booked = await book(tester, '01077700103');
  assert.equal(booked.status, 200, booked.text);
  assert.equal(await officerOf('1077700103'), null);
});

test('saving a Dokki client without a branch in the form keeps the branch and its id together (7 Dec 2026: the id went to Online Egypt)', { skip }, async () => {
  const made = await app.call('POST', '/api/admin/subscribers', { session: desk, body: { name: 'عميل يتعدل', phone: '01077700104', branch: 'DAQQI' } });
  assert.equal(made.status, 200, made.text);
  const [[row]] = await pool.query('SELECT id FROM subscribers WHERE tenant_id=? AND phone=?', [T, '1077700104']);
  const saved = await app.call('POST', '/api/admin/subscribers', { session: desk, body: { id: row.id, name: 'عميل يتعدل', phone: '01077700104', notes: 'تعديل' } });
  assert.equal(saved.status, 200, saved.text);
  const [[after]] = await pool.query('SELECT branch, branch_id FROM subscribers WHERE id=?', [row.id]);
  assert.deepEqual({ ...after }, { branch: 'DAQQI', branch_id: 'branch-daqqi' });
});
