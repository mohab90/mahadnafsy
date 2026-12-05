'use strict';
/**
 * 5 Dec 2026, the owner: «صفحه للتقارير خاصه بالادارة فقط ... تحميل لتقرير معين مفصل ... للمبيعات والاسترداد والتحصيل والدقي والاونلاين وخدمه العملاء» and «محتاج اشوف شكل
 * الرساله اليومية ... واطورها واعدلها». The reports run over a year, the detailed ones list each payment / request / instalment; a sales rep is refused; the WhatsApp
 * message shows the parts ticked and the owner's line before anything is saved. Real MariaDB.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

// /api/admin/reports is one of the paths only the default tenant may open (middleware/legacyTenantContainment.js).
const T = 'tenant-default';
let pool; let app; let admin; let rep;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-ar', ?, 'كورس التقارير', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, phone, branch, branch_id, is_active) VALUES ('sub-ar', ?, 'AR1', 'عميلة التقارير', '01066600011', 'DAQQI', 'branch-daqqi', 1)", [T]);
  const pay = (id, day, extra = {}) => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, branch, is_installment, income_no)
     VALUES (?, ?, 'sub-ar', 'co-ar', ?, ?, 'EGP', 'COURSE', 'كاش', 'paid', ?, ?, ?, ?)`, [id, T, extra.amount || 500, extra.amount || 500, day, extra.branch || 'DAQQI', extra.installment ? 1 : 0, extra.no || null]);
  await pay('p-ar-1', '2026-02-10', { no: 71 });
  await pay('p-ar-2', '2026-11-20', { installment: true, no: 72, amount: 250 });
  await pay('p-ar-3', '2026-11-21', { branch: 'ONLINE_EGYPT', amount: 300 });
  await pool.query("INSERT INTO refund_requests (id, tenant_id, subscriber_id, amount, currency, reason, status, course_item, created_at) VALUES ('rr-ar', ?, 'sub-ar', 400, 'EGP', 'سبب', 'PENDING', 'co-ar', '2026-11-22 10:00:00')", [T]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-ar-admin', role: 'ADMIN', name: 'مديرة' });
  rep = await signInStaff(pool, app, { tenantId: T, id: 'st-ar-rep', role: 'SALES', name: 'سيلز' });
});
after(async () => { if (!ENABLED) return; await app?.close(); await pool.end().catch(() => {}); });

const run = (key, from, to, session = admin) => app.call('GET', `/api/admin/reports/run/${key}?from=${from}&to=${to}`, { session });

test('a year is a year: every payment of it, with its receipt number, and the Dokki and instalment lists are theirs only', { skip }, async () => {
  const all = await run('payments-detailed', '2025-12-06', '2026-12-05');
  assert.equal(all.status, 200, all.text);
  assert.equal(all.body.from, '2025-12-06', 'not cut to a quarter');
  assert.deepEqual(all.body.rows.map(row => row.receipt), [71, 72, '']);
  assert.equal(all.body.rows[0].item, 'كورس التقارير');
  const dokki = await run('dokki-payments', '2025-12-06', '2026-12-05');
  assert.equal(dokki.body.rows.length, 2);
  const instalments = await run('instalments-paid', '2025-12-06', '2026-12-05');
  assert.deepEqual(instalments.body.rows.map(row => row.kind), ['قسط']);
});

test('the refunds list names the client and the course; a sales rep is refused every report', { skip }, async () => {
  const refunds = await run('refunds-detailed', '2026-11-01', '2026-11-30');
  assert.equal(refunds.status, 200, refunds.text);
  assert.equal(refunds.body.rows[0].name, 'عميلة التقارير');
  assert.equal(refunds.body.rows[0].item, 'كورس التقارير');
  assert.equal(refunds.body.rows[0].status, 'مستني');
  assert.equal((await run('refunds-detailed', '2026-11-01', '2026-11-30', rep)).status, 403);
  assert.equal((await app.call('GET', '/api/admin/reports/catalog', { session: rep })).status, 403);
});

test('every report in the catalogue answers', { skip }, async () => {
  const catalog = await app.call('GET', '/api/admin/reports/catalog', { session: admin });
  for (const entry of catalog.body) {
    const res = await run(entry.key, '2026-11-01', '2026-11-30');
    assert.equal(res.status, 200, `${entry.key}: ${res.text}`);
    assert.ok(Array.isArray(res.body.rows) && res.body.columns.length, entry.key);
  }
});

test('the WhatsApp message shows the ticked parts and the owner\'s line before saving, and keeps them once saved', { skip }, async () => {
  const preview = await app.call('POST', '/api/admin/reports/whatsapp/preview', { session: admin, body: { parts: ['income', 'refunds', 'late'], note: 'سطر المدير' } });
  assert.equal(preview.status, 200, preview.text);
  assert.match(preview.body.preview, /إجمالي الدخل/);
  assert.match(preview.body.preview, /الاسترداد/);
  assert.match(preview.body.preview, /أقساط متأخرة/);
  assert.match(preview.body.preview, /📝 سطر المدير/);
  assert.doesNotMatch(preview.body.preview, /الدخل لكل فريق/);
  const saved = await app.call('PUT', '/api/admin/reports/whatsapp', { session: admin, body: { enabled: false, phones: [], hour: 21, parts: ['income', 'topCourses'], note: 'تاني' } });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(saved.body.parts, ['income', 'topCourses']);
  assert.equal(saved.body.note, 'تاني');
  const read = await app.call('GET', '/api/admin/reports/whatsapp', { session: admin });
  assert.ok(read.body.allParts.some(part => part.key === 'late'));
  assert.match(read.body.preview, /📝 تاني/);
  assert.equal((await app.call('POST', '/api/admin/reports/whatsapp/preview', { session: rep, body: {} })).status, 403);
});
