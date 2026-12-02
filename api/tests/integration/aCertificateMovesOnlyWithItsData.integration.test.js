'use strict';
/**
 * 30 Nov 2026, the owner: «لما يكون ناقص بيانات لازم تبقي كامله الاول» and «مصدر المعلومه واحد» — a certificate goes to the authority, the warehouse or the shipping company only
 * when its English name, id and two dates are there, whichever screen typed them; «مطلوبة للشحن» in the warehouse; and the extra requests' steps and the Dokki books' count.
 * Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-cert-data-it';
// A payment's id is up to 100 characters.
const LONG = `x-bo-${'9'.repeat(90)}`;
let pool; let app; let desk; let sales;
const call = (method, route, body, session = desk) => app.call(method, route, { session, body });
const move = (id, status, shipping) => call('PATCH', `/api/admin/certificate-requests/${id}`, { status, ...(shipping ? { shipping } : {}) });
const listed = async id => (await call('GET', '/api/admin/certificate-requests?page=1')).body.rows.find(row => row.id === id);

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-md', ?, 'دبلومة', '', '', '', '', 'GENERAL', 'RECORDED', 3000)", [T]);
  for (const [id, phone, branch] of [['a', '1017870001', 'ONLINE_EGYPT'], ['b', '1017870002', 'DAQQI']]) {
    await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES (?, ?, 'صفاء محمد', ?, ?, ?)", [`md-${id}`, T, phone, branch, branch === 'DAQQI' ? 'branch-daqqi' : 'branch-online-egypt']);
    await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES (UUID(), ?, ?, 'co-md', 'active', 'full', NOW())", [T, `md-${id}`]);
  }
  const request = (id, course, status) => pool.query(
    "INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at) VALUES (?, ?, 'md-a', ?, ?, ?, 100, 100, 'EGP', ?, NOW())",
    [id, id, course, id === 'md-1' ? 'AIN_SHAMS' : 'AMERICAN_BOARD', status, T]);
  await request('md-1', 'co-md', 'IN_PROGRESS');
  await request('md-2', null, 'IN_PROGRESS');
  for (const [id, type, title, branch, sub] of [['x-c', 'CARNEH', 'كارنيه المعهد سنه', 'ONLINE_EGYPT', 'md-a'], [LONG, 'BOOK', 'كتاب الارشاد', 'ONLINE_EGYPT', 'md-a'], ['x-bd', 'BOOK', 'كتاب الارشاد', 'DAQQI', 'md-b'], ['x-bn', 'BOOK', null, 'DAQQI', 'md-b']]) {
    await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, payment_type, item_title, amount, currency, status, date, branch, created_at) VALUES (?, ?, ?, ?, ?, 100, 'EGP', 'paid', NOW(), ?, NOW())", [id, T, sub, type, title, branch]);
  }
  await pool.query("REPLACE INTO tenant_settings (id, tenant_id, section, config_json) VALUES (UUID(), ?, 'content', ?)", [T, JSON.stringify({ extra_item_pricing: JSON.stringify({ carnets: [], books: [{ id: 'bk-1', label: 'كتاب الارشاد', priceEGP: 100 }] }) })]);
  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-md', role: 'OTHER', name: 'روضة', permissions: ['manage_certificates', 'view_client_db'] });
  await pool.query("UPDATE staff SET data_scope='all' WHERE id='st-md'");
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-md-s', role: 'OTHER', name: 'سيلز', permissions: ['view_dashboard'] });
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('a certificate that lacks data goes nowhere, and the refusal names the client and what is missing', { skip }, async () => {
  for (const [status, shipping] of [['IN_WAREHOUSE'], ['SHIPPED', { address: '14 شارع التحرير الدقي', governorate: 'الجيزة', date: '2026-11-01' }]]) {
    const refused = await move('md-1', status, shipping);
    assert.equal(refused.status, 409, refused.text);
    assert.equal(refused.body.code, 'CERTIFICATE_DATA_MISSING');
    assert.match(refused.body.error, /صفاء محمد/);
    for (const word of ['الاسم بالإنجليزي', 'الرقم القومي', 'تاريخ بداية الكورس', 'تاريخ نهاية الكورس']) assert.ok(refused.body.error.includes(word), word);
  }
  assert.equal((await pool.query("SELECT status FROM certificate_requests WHERE id='md-1'"))[0][0].status, 'IN_PROGRESS');
});

test('what the client page types is what the desk shows and moves by — a request with no course included — and the desk\'s own edit shows on the client page', { skip }, async () => {
  const page = await call('GET', '/api/admin/subscribers/md-a/certificate-data');
  assert.equal(page.status, 200, page.text);
  assert.deepEqual(page.body.courses.map(course => course.courseId).sort(), ['co-md', 'md-2'], 'the course, and the request tied to none');
  const saved = await call('PUT', '/api/admin/subscribers/md-a/certificate-data', { nameEn: 'Safaa Mohamed Ali', nationalId: '29001011234567', courses: [{ courseId: 'co-md', start: '2026-01-05', end: '2026-03-05' }] });
  assert.equal(saved.status, 200, saved.text);
  const row = await listed('md-1');
  assert.deepEqual([row.nameEn, row.idNumber, row.courseStartDate, row.courseEndDate, row.missing], ['Safaa Mohamed Ali', '29001011234567', '2026-01-05', '2026-03-05', []]);
  assert.deepEqual((await listed('md-2')).missing, ['تاريخ بداية الكورس', 'تاريخ نهاية الكورس'], 'the name and the id are the client\'s: there already');
  const fixed = await call('PUT', '/api/admin/certificate-requests/md-1/client-data', { nameEn: 'Safaa M Ali', idNumber: '29001011234568', courseStartDate: '2026-01-06', courseEndDate: '2026-03-06' });
  assert.equal(fixed.status, 200, fixed.text);
  const again = (await call('GET', '/api/admin/subscribers/md-a/certificate-data')).body;
  assert.deepEqual([again.nameEn, again.nationalId, again.courses.find(course => course.courseId === 'co-md').start], ['Safaa M Ali', '29001011234568', '2026-01-06']);
  assert.equal((await listed('md-2')).idNumber, '29001011234568', 'every certificate of theirs follows');
  assert.equal((await call('PUT', '/api/admin/certificate-requests/md-1/client-data', { courseEndDate: '2025-12-01' })).status, 400, 'an end typed alone is judged against the start kept');
  assert.equal((await move('md-1', 'IN_WAREHOUSE')).status, 200);
});

test('«مطلوبة للشحن»: only in the warehouse, filtered and counted, and gone once it moves', { skip }, async () => {
  const mark = (id, wanted, session) => call('PATCH', `/api/admin/certificate-requests/${id}/wanted`, { wanted }, session);
  assert.equal((await mark('md-1', true, sales)).status, 403);
  assert.equal((await mark('md-2', true)).status, 409, 'not in the warehouse');
  assert.equal((await mark('md-1', true)).status, 200);
  const only = (await call('GET', '/api/admin/certificate-requests?page=1&statuses=IN_WAREHOUSE&wanted=1')).body;
  assert.deepEqual(only.rows.map(row => [row.id, row.wanted, row.wantedBy]), [['md-1', true, 'روضة']]);
  assert.equal((await call('GET', '/api/admin/certificate-requests/tab-counts')).body.wanted, 1);
  assert.equal((await move('md-1', 'SHIPPED', { address: '14 شارع التحرير الدقي', governorate: 'الجيزة', date: '2026-11-01' })).status, 200);
  assert.equal((await listed('md-1')).wanted, false);
  await pool.query("INSERT INTO warehouse_sheet_certificates (id, tenant_id, sheet, sheet_row, client_name, status, match_status) VALUES ('md-w', ?, 'LOCAL', 1, 'عميل', 'IN_WAREHOUSE', 'UNMATCHED')", [T]);
  assert.equal((await call('PATCH', '/api/admin/warehouse-certificates/md-w/wanted', { wanted: true })).status, 200);
  assert.deepEqual((await call('GET', '/api/admin/warehouse-certificates?wanted=1')).body.rows.map(row => row.id), ['md-w']);
  assert.equal((await call('PATCH', '/api/admin/warehouse-certificates/md-w/status', { status: 'DELIVERED' })).status, 200);
  assert.equal((await call('GET', '/api/admin/warehouse-certificates?wanted=1')).body.total, 0);
});

test('a carnet moves only with the client\'s photo; a Dokki book is at the branch, never shipped; both keep who and when, and a shipped one is on the company\'s sheet', { skip }, async () => {
  const step = (id, stage, extra = {}) => call('PATCH', `/api/admin/extra-requests/${id}/stage`, { stage, ...extra });
  const rows = async () => new Map((await call('GET', '/api/admin/extra-requests')).body.map(row => [row.id, row]));
  const first = await rows();
  assert.deepEqual([first.get('x-c').stage, first.get('x-bd').stage, first.get(LONG).stage], ['new', 'at_branch', 'new']);
  assert.deepEqual(first.get('x-bd').stages, ['at_branch', 'delivered']);
  const noPhoto = await step('x-c', 'PRINTING');
  assert.equal(noPhoto.status, 409); assert.equal(noPhoto.body.code, 'PHOTO_MISSING');
  await pool.query("UPDATE subscribers SET personal_photo_url='https://drive.google.com/file/d/abcdefghijkl/view' WHERE id='md-a'");
  for (const stage of ['PRINTING', 'OFFICE']) assert.equal((await step('x-c', stage)).status, 200, stage);
  assert.equal((await step('x-c', 'SHIPPED')).status, 400, 'the address is needed');
  assert.equal((await step('x-c', 'SHIPPED', { shipping: { address: '14 شارع التحرير الدقي', governorate: 'الجيزة', date: '2026-11-02' } })).status, 200);
  assert.equal((await step('x-bd', 'SHIPPED')).status, 400, 'a Dokki book is not shipped');
  const moved = (await rows()).get('x-c');
  assert.deepEqual([moved.stage, moved.governorate, moved.lastChange.status, moved.lastChange.by], ['shipped', 'الجيزة', 'shipped', 'روضة']);
  const sheet = (await call('GET', '/api/admin/certificate-requests/shipping?state=shipped')).body.rows.find(row => row.kind === 'extra');
  assert.deepEqual([sheet.id, sheet.course], ['x-c', 'كارنيه المعهد سنه']);
  assert.equal((await call('PATCH', '/api/admin/extra-requests/x-c/stage', { stage: 'DELIVERED' }, sales)).status, 403);
});

test('the Dokki count: what was counted less the copies handed over since, each off its own book', { skip }, async () => {
  const stock = async () => (await call('GET', '/api/admin/extra-requests/book-stock')).body.books[0];
  assert.equal((await stock()).left, null, 'nothing counted yet');
  assert.equal((await call('PUT', '/api/admin/extra-requests/book-stock/bk-1', { counted: -1 })).status, 400);
  assert.equal((await call('PUT', '/api/admin/extra-requests/book-stock/bk-1', { counted: 10 })).status, 200);
  await pool.query("UPDATE dokki_book_stock SET counted_at = NOW() - INTERVAL 1 MINUTE WHERE tenant_id=?", [T]);
  const step = (id, stage, extra = {}) => call('PATCH', `/api/admin/extra-requests/${id}/stage`, { stage, ...extra });
  assert.equal((await step('x-bd', 'DELIVERED')).status, 200);
  assert.deepEqual([(await stock()).out, (await stock()).left], [1, 9]);
  assert.equal((await step('x-bn', 'DELIVERED')).body.code, 'BOOK_REQUIRED', 'a book with no name is taken off none');
  assert.equal((await step('x-bn', 'DELIVERED', { itemLabel: 'كتاب الارشاد' })).status, 200);
  assert.equal((await stock()).left, 8);
  assert.equal((await step('x-bd', 'AT_BRANCH')).status, 200, 'undone');
  assert.equal((await stock()).left, 9, 'the copy is back');
  assert.equal((await step(LONG, 'DELIVERED')).status, 200);
  assert.equal((await stock()).left, 9, 'an online book is not the branch\'s');
});

// 2 Dec 2026, the owner: «يسال هو مصري ولا لاء عشان يظهر هو المطلوب رقم قومي ولا رقم جواز وهويه». The answer is the client's nationality, and the number is held to it.
test('the certificate data asks the nationality first: an Egyptian gives 14 digits, anyone else a passport or residence number', { skip }, async () => {
  const put = body => call('PUT', '/api/admin/subscribers/md-b/certificate-data', { nameEn: 'Safaa Mohamed Ali', courses: [], ...body });
  assert.equal((await put({ nationality: 'MARTIAN', nationalId: 'A1234567' })).status, 400);
  assert.equal((await put({ nationality: 'EGYPTIAN', nationalId: 'A1234567' })).status, 400, 'a passport is not an Egyptian national id');
  const foreign = await put({ nationality: 'SAUDI_RESIDENT', nationalId: 'a1234567' });
  assert.equal(foreign.status, 200, foreign.text);
  const read = (await call('GET', '/api/admin/subscribers/md-b/certificate-data')).body;
  assert.deepEqual([read.nationality, read.nationalId, read.egyptian], ['SAUDI_RESIDENT', 'A1234567', false]);
  const egyptian = await put({ nationality: 'EGYPTIAN', nationalId: '29502021234561' });
  assert.equal(egyptian.status, 200, egyptian.text);
  assert.equal((await call('GET', '/api/admin/subscribers/md-b/certificate-data')).body.nationality, 'EGYPTIAN');
});
