'use strict';
/**
 * 23 Nov 2026, the owner: customer service (role SUPPORT) sees «اللايفات», makes a live, announces it — on the site only too («إشعار على الموقع بس») — and opens a refund request for a client
 * (deciding the refund stays with the accounts). Real MariaDB, over HTTP, as a SUPPORT account with no saved grid. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-cs-lives-it';
let pool; let app; let support;
let liveId;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, is_active, created_at) VALUES ('sub-csl-1', ?, 'عميلة', '1019700041', 'sub-csl-1@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 1, UTC_TIMESTAMP())", [T]);
  // A refund rests on a booking (7 Dec 2026).
  await pool.query("INSERT IGNORE INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('course-csl-1', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES ('en-csl-1', ?, 'sub-csl-1', 'course-csl-1', 'active', 'full', NOW())", [T]);
  app = await startApp(pool);
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-csl-support', role: 'SUPPORT', name: 'خدمة العملاء' });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const call = (method, path, body) => app.call(method, path, { session: support, body });

test('customer service opens the lives list and the audience counts', { skip }, async () => {
  assert.equal((await call('GET', '/api/admin/live-streams')).status, 200);
  assert.equal((await call('GET', '/api/admin/live-streams/reach?everyone=1')).status, 200);
  const me = await call('GET', '/api/auth/me');
  assert.equal(me.status, 200, me.text);
  assert.ok(me.body.permissions.includes('manage_lives'), 'the lives screen is in its grid');
});

test('customer service makes a live and announces it on the site only', { skip }, async () => {
  const when = new Date(Date.now() + 86400000).toISOString();
  const made = await call('POST', '/api/admin/live-streams', { title: 'لايف خدمة العملاء', platform: 'ZOOM', visibility: 'ALL_SUBSCRIBERS', scheduled_at: when, duration_minutes: 60, stream_url: 'https://example.test/live', notice: { channels: 'site' } });
  assert.equal(made.status, 200, made.text);
  liveId = made.body.id;
  assert.ok(liveId);
  const again = await call('POST', `/api/admin/live-streams/${liveId}/announce`, { notice: { channels: 'site' } });
  assert.equal(again.status, 200, again.text);
  const [[row]] = await pool.query('SELECT announced_channels FROM live_streams WHERE id = ?', [liveId]);
  assert.equal(row.announced_channels, 'site', 'announced on the site only');
  const bad = await call('POST', `/api/admin/live-streams/${liveId}/announce`, { notice: { channels: 'sms' } });
  assert.equal(bad.status, 400);
  assert.equal((await call('POST', `/api/admin/live-streams/${liveId}/cancel`, {})).status, 200, 'and cancels it');
});

test('customer service opens a refund request for a client; deciding it is the accounts\'', { skip }, async () => {
  const res = await call('POST', '/api/admin/refund-requests/by-admin', { subscriber_id: 'sub-csl-1', amount: 100, currency: 'EGP', reason: 'العميلة طلبت الاسترداد', course_item: 'course-csl-1', refund_method: 'كاش' });
  assert.equal(res.status, 200, res.text);
  const decide = await call('PUT', `/api/admin/finance/refunds/${res.body.id}`, { status: 'APPROVED' });
  assert.equal(decide.status, 403);
});
