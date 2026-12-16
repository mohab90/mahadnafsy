'use strict';
// 14 Dec 2026: Brevo refused the 08:00 follow-up reminders and the daily report, because they were sent with the SMTP login as their From
// instead of the approved sender. Owner's answers the same day: stop the follow-up reminder emails to staff entirely ("لا وقف دا"), and fix
// the sender for the rest ("أيوه صلّحها"). The reminder stays in the dashboard; every other mail leaves from the configured sender.
// Runs only with DB_* (or TEST_DB_*).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
// lib/db and lib/adminShared are required below before support/http, which is where the other files get their secret from.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';

const T = 'tenant-staff-mail-it';
let pool;
let shared;
let sent = [];
let realSendMail;
let mailer;

before(async () => {
  if (!ENABLED) return;
  // The login Brevo gives, which it refuses as a From.
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = '1';
  process.env.SMTP_USER = 'a1b2c3@smtp-brevo.com';
  delete process.env.SMTP_FROM;
  ({ pool } = require('../../lib/db'));
  ({ mailer } = require('../../lib/email'));
  realSendMail = mailer.sendMail;
  mailer.sendMail = async (opts) => { sent.push(opts); return { accepted: [opts.to], rejected: [] }; };
  shared = require('../../lib/adminShared');
  await require('./support/http').ensureTenant(pool, T);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, joined_at, is_active) VALUES ('st-sm-sales', ?, 'سيلز', 'sales-rep@example.test', '01022000991', 'SALES', CURDATE(), 1)", [T]);
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, joined_at, is_active) VALUES ('st-sm-admin', ?, 'مدير', 'admin-one@example.test', '', 'ADMIN', CURDATE(), 1)", [T]);
  await pool.query(`INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, assigned_sales_id, hidden, created_at, next_follow_up_date)
    VALUES ('ld-sm-1', ?, 'ليد متابعة', '', '1022000992', 'MANUAL', 'contacted', 'ONLINE_EGYPT', 'st-sm-sales', 0, NOW(), CURDATE())`, [T]);
});

beforeEach(() => { sent = []; });

after(async () => {
  if (!ENABLED) return;
  mailer.sendMail = realSendMail;
  await pool.end().catch(() => {});
});

test('the follow-up reminder no longer emails the sales rep; the dashboard notice stays', { skip }, async () => {
  await shared.runFollowUpReminders(T);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(sent.map(mail => mail.to), [], 'no email for the follow-up');
  const [notes] = await pool.query("SELECT COUNT(*) AS n FROM notifications WHERE tenant_id=?", [T]);
  assert.ok(notes[0].n >= 1, 'the rep still sees it in the dashboard');
});

test('the daily report goes through the shared mailer, without the SMTP login as its sender', { skip }, async () => {
  await shared.sendDailyReport(T);
  const report = sent.find(mail => mail.to === 'admin-one@example.test');
  assert.ok(report, `the report reached the admin through the shared mailer: ${JSON.stringify(sent.map(m => m.to))}`);
  assert.equal(report.from, undefined, 'the sender is left to the configured one');
});
