'use strict';
/**
 * 16 Nov 2026 full test: a client rings customer service to book a consultation and the desk had no «حجز استشارة لعميل». The route that takes a booking from the desk holds it to the
 * rules of every booking: a real phone, an active therapist, a day that has not passed. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const { cairoToday } = require('../../lib/dates');

// Consultations are among the routes still held to the first institute (middleware/legacyTenantContainment.js).
const T = 'tenant-default';
let pool; let app; let support;

const dayFrom = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO therapists (id, tenant_id, name, specialty, image, is_active, is_consultation_enabled, price_egp) VALUES
       ('th-cs-1', ?, 'د. منى', 'نفسي', '', 1, 1, 400), ('th-cs-off', ?, 'د. بعيد', 'نفسي', '', 1, 0, 400)`, [T, T]);
  app = await startApp(pool);
  support = await signInStaff(pool, app, { tenantId: T, id: 'st-cs-support', role: 'SUPPORT', name: 'خدمة العملاء' });
});
after(async () => {
  if (!ENABLED) return;
  await pool.query("DELETE FROM consultations WHERE tenant_id=? AND therapist_id IN ('th-cs-1', 'th-cs-off')", [T]).catch(() => {});
  await pool.query("DELETE FROM therapists WHERE tenant_id=? AND id IN ('th-cs-1', 'th-cs-off')", [T]).catch(() => {});
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const book = body => app.call('POST', '/api/admin/consultations', {
  session: support, body: { clientName: 'عميلة الاستشارة', clientPhone: '01066660001', therapistId: 'th-cs-1', sessionDate: dayFrom(2), sessionType: 'individual', ...body },
});

test('customer service books a consultation for a client', { skip }, async () => {
  const res = await book({});
  assert.equal(res.status, 200, res.text);
  const [[row]] = await pool.query('SELECT status, client_name, amount FROM consultations WHERE id=?', [res.body.id]);
  assert.equal(row.status, 'PENDING');
  assert.equal(Number(row.amount), 400, 'the therapist\'s own price when none is typed');
});

test('a wrong phone, a therapist who does not give consultations and a day that has passed are refused', { skip }, async () => {
  const phone = await book({ clientPhone: '0102' });
  assert.equal(phone.status, 400, phone.text);
  assert.equal(phone.body.code, 'PHONE_INVALID');
  const off = await book({ therapistId: 'th-cs-off' });
  assert.equal(off.status, 404, off.text);
  const past = await book({ sessionDate: dayFrom(-3) });
  assert.equal(past.status, 400, past.text);
  assert.equal(past.body.code, 'SESSION_DATE_PAST');
  assert.ok(cairoToday());
});
