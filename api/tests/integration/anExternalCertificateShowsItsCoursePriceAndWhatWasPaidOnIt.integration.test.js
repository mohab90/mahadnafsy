'use strict';
/**
 * 23 Nov 2026, the owner: beside each external certificate the desk sees the price of the course it is requested for — that course only — and what the client has paid towards it. The
 * server works it out (the course's agreed price and its item balance): the certificate's own money is never part of it. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-cert-money-it';
let pool; let app; let desk;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  for (const id of ['x', 'y']) {
    await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [`co-cm-${id}`, T, `كورس ${id}`]);
  }
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('sub-cm-1', ?, 'عميلة كاملة الاسم', '01019700051', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  const pay = (id, course, amount, type, extra = '') => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, status, payment_type, payment_method, date, branch, branch_id, course_expected, created_at ${extra ? ', certificate_request_id' : ''})
     VALUES (?, ?, 'sub-cm-1', ?, ?, ?, 'EGP', 'paid', ?, 'كاش', NOW(), 'ONLINE_EGYPT', 'branch-online-egypt', 1000, NOW() ${extra ? ', ?' : ''})`, extra ? [id, T, course, amount, amount, type, extra] : [id, T, course, amount, amount, type]);
  await pay('cm-p-x', 'co-cm-x', 800, 'COURSE');            // 800 of the 1,000 course «x»
  await pay('cm-p-y', 'co-cm-y', 300, 'COURSE');            // another course of the same client: never part of «x»'s figure
  await pool.query(
    `INSERT INTO certificate_requests (id, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id) VALUES ('cm-r-x', 'sub-cm-1', 'co-cm-x', 'INSTITUTE', 'PAID', 500, 500, 'EGP', ?)`, [T]);
  await pay('cm-p-cert', 'co-cm-x', 500, 'CERTIFICATE', 'cm-r-x'); // the certificate's own money
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-cm-admin', role: 'ADMIN', name: 'المسئولة' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('the list gives the course\'s price and what was paid on it, without the certificate\'s money or another course\'s', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/certificate-requests?page=1&era=new', { session: desk });
  assert.equal(res.status, 200, res.text);
  const row = res.body.rows.find(item => item.id === 'cm-r-x');
  assert.ok(row?.coursePaid, 'the request names a course, so its course figures are given');
  assert.equal(row.coursePaid.price, 1000, 'the price of «x» only');
  assert.equal(row.coursePaid.paid, 800, 'what was paid on «x»: not the 500 of the certificate, not the 300 of «y»');
  assert.equal(row.coursePaid.percent, 80);
  assert.equal(row.paid, 500, 'the certificate\'s own money stays its own line');
});

test('the card draws both figures from the server\'s answer', { skip: false }, () => {
  const card = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'cert-requests', 'CertRequestCard.tsx'), 'utf8');
  assert.match(card, /data-testid="cert-course-money"/);
  // 29 Nov 2026, the redesigned row: «الكورس: 40% (1,200 من 3,000)».
  assert.ok(card.includes('({num(row.coursePaid.paid)} من {num(row.coursePaid.price)})'));
});
