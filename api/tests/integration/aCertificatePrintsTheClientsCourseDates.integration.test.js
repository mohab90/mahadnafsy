'use strict';
/**
 * QA report, 12 Dec 2026, item 64: a course's dates are kept per client and course (client_course_dates), written by the payment
 * dialog and the client's page, but the institute's certificate read only its own two columns. Dates typed with the payment never
 * printed. The certificate now prints its own dates when the desk set them, else the client's.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const TENANT = 'tenant-certdates-it';
let pool; let publicRouter;

const page = async code => {
  const layer = publicRouter.stack.find(item => item.route?.path === '/api/completions/:code/certificate' && item.route.methods.get);
  const res = {
    statusCode: 200, sent: null, headers: {},
    status(value) { this.statusCode = value; return this; }, json(payload) { this.sent = payload; return this; },
    send(payload) { this.sent = payload; return this; }, type() { return this; }, set() { return this; }, setHeader(key, value) { this.headers[key] = value; },
  };
  const handlers = layer.route.stack.map(entry => entry.handle);
  await handlers[handlers.length - 1]({ params: { code }, query: { staff: '1' }, headers: {}, ip: '1', get: () => undefined }, res, () => {});
  assert.equal(res.statusCode, 200, String(res.sent).slice(0, 300));
  return String(res.sent);
};

async function clean() {
  for (const table of ['client_course_dates', 'course_completions', 'subscribers', 'courses']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [TENANT]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  publicRouter = require('../../routes/public');
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [TENANT, TENANT]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, title_en, title_ar, description, short_description, instructor, thumbnail, category, type,
                          price_egp, price_sar, price_usd, orig_price_egp, orig_price_sar, orig_price_usd, rating, students, duration, level, hours, sort_order)
     VALUES ('c-cd-1', ?, 'دبلومة', 'Clinical Psychology Diploma', 'دبلومة', 'd', 's', 'x', 't', 'GENERAL', 'RECORDED', 0, 0, 0, 0, 0, 0, 0, 0, '', '', 40, 0)`, [TENANT]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, name_en, phone, client_code) VALUES ('s-cd-1', ?, 'منى', 'mona ahmed', '1018000881', 'C-CD-1'), ('s-cd-2', ?, 'سارة', 'sara adel', '1018000882', 'C-CD-2'), ('s-cd-3', ?, 'هبة', 'heba ali', '1018000883', 'C-CD-3')", [TENANT, TENANT, TENANT]);
  // 1: no dates on the certificate, the client's typed with the payment. 2: both, the certificate's own win. 3: none at all.
  await pool.query(`INSERT INTO course_completions (id, tenant_id, subscriber_id, course_id, certificate_code, status, cert_start_date, cert_end_date) VALUES
    ('cc-cd-1', ?, 's-cd-1', 'c-cd-1', 'CERT-CD-1', 'active', NULL, NULL),
    ('cc-cd-2', ?, 's-cd-2', 'c-cd-1', 'CERT-CD-2', 'active', '2026-03-01', '2026-04-30'),
    ('cc-cd-3', ?, 's-cd-3', 'c-cd-1', 'CERT-CD-3', 'active', NULL, NULL)`, [TENANT, TENANT, TENANT]);
  await pool.query(`INSERT INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date, updated_by) VALUES
    (?, 's-cd-1', 'c-cd-1', '2026-09-01', '2026-11-30', 'payment'),
    (?, 's-cd-2', 'c-cd-1', '2026-09-01', '2026-11-30', 'payment')`, [TENANT, TENANT]);
});
after(async () => { if (!ENABLED) return; await clean(); await pool.end(); });

test("dates typed with the payment print on the certificate", { skip }, async () => {
  const html = await page('CERT-CD-1');
  assert.match(html, /completed 40 training hours from [^<]*2026 to [^<]*2026/);
  assert.match(html, /Sep/);
});

test("dates the desk set on the certificate itself still win", { skip }, async () => {
  const html = await page('CERT-CD-2');
  assert.match(html, /completed 40 training hours from [^<]*Mar[^<]* to [^<]*Apr/);
});

test("with no dates anywhere, the year is printed as before", { skip }, async () => {
  assert.match(await page('CERT-CD-3'), /completed 40 training hours in \d{4}</);
});
