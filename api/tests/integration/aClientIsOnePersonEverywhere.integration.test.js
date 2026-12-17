'use strict';
/**
 * 2 Dec 2026, the owner: «اسم العميل لو غيرته كل مكان يتغير فيه ومدفوعاته وشهاداته وكل شئ لازم يكون مترابط 100%». A client's name and number changed once — on the client, on the lead's
 * card, by a booking, by the client themself — are read back changed from every table and every screen that shows them; and a merge of leads leaves nothing on the hidden card.
 * Real MariaDB, over HTTP. Only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInCustomer, signInStaff } = require('./support/http');
const T = 'tenant-default'; const S = 'sub-one'; const L = 'lead-one';
let pool; let app; let admin; let sales; let customer;
const one = async (sql, params = []) => (await pool.query(sql, params))[0][0];
const COPIES = [['leads', 'id', L, 'name', 'phone'], ['orders', 'id', 'ord-one', 'customer_name', 'customer_phone'], ['consultations', 'id', 'con-one', 'client_name', 'client_phone'],
  ['inbox_threads', 'id', 'th-one', 'contact_name'], ['inbox_conversations', 'id', 'ic-one', 'contact_name'], ['support_tickets', 'id', 'tk-one', 'subscriber_name'], ['daqqi_attendees', 'subscriber_id', S, 'name', 'phone'],
  ['users', 'id', 'u-sub-one', 'name', 'phone'], ['certificate_requests', 'id', 'cr-one', 'name_ar'], ['subscribers', 'id', S, 'name_ar']];
const tail = value => String(value || '').replace(/\D/g, '').slice(-9);
async function everyCopyIs(name, phone, where) {
  for (const [table, key, id, nameColumn, phoneColumn] of COPIES) {
    const row = await one(`SELECT ${nameColumn} AS n${phoneColumn ? `, ${phoneColumn} AS p` : ''} FROM ${table} WHERE tenant_id=? AND ${key}=?`, [T, id]);
    assert.equal(row.n, name, `${where}: ${table}.${nameColumn}`);
    if (phoneColumn && phone) assert.equal(tail(row.p), tail(phone), `${where}: ${table}.${phoneColumn}`);
  }
  // every screen that shows the client
  const get = async url => { const res = await app.call('GET', url, { session: admin }); assert.equal(res.status, 200, `${url} ${res.text}`); return res.body; };
  const rowsOf = body => (Array.isArray(body) ? body : body.rows || body.data || []);
  const code = (await one('SELECT client_code AS c FROM subscribers WHERE id=?', [S])).c;
  const shown = {
    'the client\'s file': (await get(`/api/staff/client/${code}`)).data.name,
    'the clients\' list': rowsOf(await get('/api/staff/subscribers?paged=1&view=active&limit=100')).find(r => r.id === S)?.name,
    'the administration\'s list': rowsOf(await get('/api/admin/subscribers')).find(r => r.id === S)?.name,
    'the payments': rowsOf(await get('/api/admin/payments?limit=100')).find(r => r.id === 'pay-one')?.subscriberName,
    'the certificates': rowsOf(await get('/api/admin/certificate-requests')).find(r => r.id === 'cr-one')?.subscriberName,
    'the orders': rowsOf(await get('/api/admin/orders')).find(r => r.id === 'ord-one')?.customer_name,
    'the picker': rowsOf(await get(`/api/staff/client-picker?id=${S}`))[0]?.name,
    'their account': (await app.call('GET', '/api/me/subscriber', { session: customer })).body.name,
  };
  for (const [screen, value] of Object.entries(shown)) assert.equal(value, name, `${where}: ${screen}`);
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-one', role: 'ADMIN' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-one-sales', role: 'SALES' });
  customer = await signInCustomer(pool, app, { tenantId: T, id: S, name: 'سارة أحمد علي', phone: '1066611001' });
  await pool.query("UPDATE users SET phone='1066611001' WHERE id='u-sub-one'");
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, assigned_sales_id, hidden, created_at) VALUES (?, ?, 'سارة أحمد علي', '', '1066611001', 'MANUAL', 'converted', 'ONLINE_EGYPT', 'st-one-sales', 0, NOW())", [L, T]);
  await pool.query("UPDATE subscribers SET lead_id=?, name_ar=name, client_code='C990001', branch='ONLINE_EGYPT', branch_id='branch-online-egypt', assigned_sales_id='st-one-sales', client_status='active' WHERE id=?", [L, S]);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-one', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  // Paid: an order that only opened a payment page is on no list (lib/waitingReview.js, 17 Dec 2026), and this one is here to carry the name.
  await pool.query("INSERT INTO orders (id, tenant_id, subscriber_id, type, item_id, item_title, amount, currency, status, payment_method, customer_name, customer_email, customer_phone, created_at) VALUES ('ord-one', ?, ?, 'COURSE', 'co-one', 'كورس', 100, 'EGP', 'paid', 'paymob', 'سارة أحمد علي', '', '1066611001', NOW())", [T, S]);
  await pool.query("INSERT INTO consultations (id, tenant_id, branch_id, client_name, client_phone, session_type, session_date, status, subscriber_id, created_at) VALUES ('con-one', ?, 'branch-other', 'سارة أحمد علي', '1066611001', 'INDIVIDUAL', NOW(), 'PENDING', ?, NOW())", [T, S]);
  await pool.query("INSERT INTO inbox_threads (id, tenant_id, platform, contact_key, subscriber_id, contact_name) VALUES ('th-one', ?, 'whatsapp', '201066611001', ?, 'سارة أحمد علي')", [T, S]);
  await pool.query("INSERT INTO inbox_conversations (id, tenant_id, channel, contact_name, linked_subscriber_id) VALUES ('ic-one', ?, 'whatsapp', 'سارة أحمد علي', ?)", [T, S]);
  await pool.query("INSERT INTO support_tickets (id, tenant_id, subscriber_id, subscriber_name, subject, status, created_at) VALUES ('tk-one', ?, ?, 'سارة أحمد علي', 'مشكلة', 'open', NOW())", [T, S]);
  await pool.query("INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, time_slot, start_date) VALUES ('rd-one', ?, 'R-ONE', 'co-one', 'محاضر', '', 'saturday', 'MORNING', '2026-12-01')", [T]);
  await pool.query("INSERT INTO daqqi_attendees (round_id, subscriber_id, tenant_id, name, phone, booked_at) VALUES ('rd-one', ?, ?, 'سارة أحمد علي', '1066611001', NOW())", [S, T]);
  await pool.query("INSERT INTO certificate_requests (id, certificate_code, subscriber_id, course_id, type, status, price, paid_amount, currency, tenant_id, requested_at, name_ar) VALUES ('cr-one', 'CODE-ONE', ?, 'co-one', 'AIN_SHAMS', 'PRICED', 800, 0, 'EGP', ?, NOW(), 'سارة أحمد علي')", [S, T]);
  await pool.query("INSERT INTO payments (id, tenant_id, subscriber_id, course_id, date, payment_no, amount, currency, amount_egp, payment_type, payment_method, status) VALUES ('pay-one', ?, ?, 'co-one', NOW(), 896001, 100, 'EGP', 100, 'COURSE', 'خزنة', 'paid')", [T, S]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES ('en-one', ?, ?, 'co-one', 'active', 'full', NOW())", [T, S]);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('changed on the client: everywhere', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: S, name: 'سارة محمد حسن', phone: '01066611002', changedFields: ['name', 'phone'] } });
  assert.equal(res.status, 200, res.text);
  await everyCopyIs('سارة محمد حسن', '1066611002', 'the client');
});
test('changed on the lead\'s card by whoever may: everywhere; a rep is refused and nothing moves', { skip }, async () => {
  const card = (session, name) => app.call('POST', '/api/admin/leads', { session, body: { id: L, name, phone: '01066611002', status: 'converted', source: 'MANUAL' } });
  const refused = await card(sales, 'اسم السيلز');
  assert.deepEqual([refused.status, refused.body?.code], [403, 'CLIENT_IDENTITY_LOCKED'], refused.text);
  const res = await card(admin, 'سارة محمود سالم');
  assert.equal(res.status, 200, res.text);
  await everyCopyIs('سارة محمود سالم', '1066611002', 'the lead');
});
test('changed by a booking: everywhere', { skip }, async () => {
  const { applyBookingIdentity } = require('../../lib/bookingIdentity');
  const conn = await pool.getConnection();
  try { await applyBookingIdentity(conn, { tenantId: T, subscriberId: S, identity: { nameAr: 'سارة كمال فهمي', nameEn: null, nationalId: null } }); } finally { conn.release(); }
  require('../../lib/db').invalidate?.();
  await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: S, notes: 'x', changedFields: ['notes'] } });
  await everyCopyIs('سارة كمال فهمي', '1066611002', 'a booking');
});
test('changed by the client: everywhere', { skip }, async () => {
  const res = await app.call('PUT', '/api/auth/update-profile', { session: customer, body: { name: 'سارة كمال عثمان' } });
  assert.equal(res.status, 200, res.text);
  await everyCopyIs('سارة كمال عثمان', '1066611002', 'the client themself');
});
test('a number another account signs in with is not taken; the sign-in number is proven again', { skip }, async () => {
  assert.equal((await one("SELECT phone_verified_at AS v FROM users WHERE id='u-sub-one'")).v, null);
  await pool.query("INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active) VALUES ('u-taken', ?, 'taken@example.test', '1066611009', 'x', 'تاني', 'user', 1)", [T]);
  await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: S, phone: '01066611009', changedFields: ['phone'] } });
  assert.equal(tail((await one("SELECT phone AS p FROM users WHERE id='u-sub-one'")).p), tail('1066611002'));
  assert.equal(tail((await one("SELECT phone AS p FROM users WHERE id='u-taken'")).p), tail('1066611009'));
});
test('the tool that aligns the copies made before: counts first, then writes', { skip }, async () => {
  await pool.query("UPDATE orders SET customer_name='اسم قديم' WHERE id='ord-one'");
  const tool = (...extra) => require('node:child_process').spawnSync(process.execPath, [require('node:path').join(__dirname, '..', '..', 'tools', 'sync-client-identity.cjs'), T, ...extra], { env: process.env, encoding: 'utf8', cwd: require('node:os').tmpdir() });
  const dry = tool();
  assert.ok(dry.stdout.includes('orders: 1'), dry.stdout + dry.stderr);
  assert.equal((await one("SELECT customer_name AS n FROM orders WHERE id='ord-one'")).n, 'اسم قديم');
  assert.equal(tool('--apply').status, 0);
  assert.equal((await one("SELECT customer_name AS n FROM orders WHERE id='ord-one'")).n, 'سارة كمال عثمان');
});
test('a merge leaves nothing on the hidden card, and every table that names a lead is in it', { skip }, async () => {
  const { RELATIONS, mergeLeads, unmergeLead } = require('../../lib/leadMerge');
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, hidden, created_at) VALUES ('lead-two', ?, 'مكرر', '', '1066611077', 'MANUAL', 'new', 'ONLINE_EGYPT', 0, NOW())", [T]);
  await pool.query("INSERT INTO inbox_threads (id, tenant_id, platform, contact_key, lead_id, contact_name) VALUES ('th-two', ?, 'messenger', 'psid-two', 'lead-two', 'مكرر')", [T]);
  await mergeLeads({ tenantId: T, targetId: L, sourceIds: ['lead-two'], actor: 'it' });
  assert.equal((await one("SELECT lead_id AS l FROM inbox_threads WHERE id='th-two'")).l, L);
  assert.equal((await one('SELECT name FROM leads WHERE id=?', [L])).name, 'سارة كمال عثمان');
  await unmergeLead({ tenantId: T, sourceId: 'lead-two', actor: 'it' });
  assert.equal((await one("SELECT lead_id AS l FROM inbox_threads WHERE id='th-two'")).l, 'lead-two');
  const [named] = await pool.query("SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND COLUMN_NAME IN ('lead_id','linked_lead_id','related_lead_id')");
  const known = new Set([...RELATIONS.map(([table]) => table), 'wa_web_chats', 'social_contact_adds', 'lead_merge_audit', 'backfill_305_lead_phones']);
  const [views] = await pool.query("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='VIEW'");
  assert.deepEqual(named.map(row => row.t).filter(table => !known.has(table) && !views.some(view => view.t === table)), []);
});
test('an account that registers an interest with somebody else\'s number writes nothing of theirs', { skip }, async () => {
  const other = await signInCustomer(pool, app, { tenantId: T, id: 'sub-stranger', name: 'غريب', phone: '1066611055' });
  const before = await one('SELECT name, email, phone, source, hidden FROM leads WHERE id=?', [L]);
  await app.call('POST', '/api/me/register-interest', { session: other, body: { name: 'اسم مسروق', phone: before.phone, source: 'x' } });
  assert.deepEqual({ ...(await one('SELECT name, email, phone, source, hidden FROM leads WHERE id=?', [L])) }, { ...before });
});
test('a client with no number learns it wherever it is learned, and one who has a number keeps it', { skip }, async () => {
  const { fillClientPhone } = require('../../lib/clientIdentityCopies');
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, branch, hidden, created_at) VALUES ('lead-np', ?, 'بلا رقم', '', NULL, 'messenger_inbound', 'converted', 'ONLINE_EGYPT', 0, NOW())", [T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, lead_id, created_at) VALUES ('sub-np', ?, 'بلا رقم', NULL, 'ONLINE_EGYPT', 'lead-np', NOW())", [T]);
  await require('../../lib/pageAudience').capturePhone(pool, { tenantId: T, leadId: 'lead-np', text: 'رقمي 01066611066' });
  assert.equal(tail((await one("SELECT phone AS p FROM subscribers WHERE id='sub-np'")).p), '066611066');
  assert.equal(tail((await one("SELECT phone AS p FROM leads WHERE id='lead-np'")).p), '066611066');
  assert.equal(await fillClientPhone(pool, { tenantId: T, where: 'id=?', params: ['sub-np'], phone: '01066611067' }), null);
  assert.equal(await fillClientPhone(pool, { tenantId: 'another', where: 'id=?', params: ['sub-np'], phone: '01066611067' }), null);
  // A Messenger visitor who writes a number another lead already holds, in another spelling, gets no second card of that number.
  await pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, created_at) VALUES ('lead-msg', ?, 'زائر ماسنجر', NULL, 'messenger_inbound', 'new', 1, NOW())", [T]);
  assert.equal(await require('../../lib/pageAudience').capturePhone(pool, { tenantId: T, leadId: 'lead-msg', text: 'ده رقمي +201066611066' }), '');
  assert.equal((await one("SELECT phone AS p FROM leads WHERE id='lead-msg'")).p, null);
});
test('the e-mail changed on the client is the e-mail of their orders, consultations, tickets and lead; an empty one blanks nothing', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: S, email: 'sara.new@example.test', changedFields: ['email'] } });
  assert.equal(res.status, 200, res.text);
  for (const [table, key, id, column] of [['orders', 'id', 'ord-one', 'customer_email'], ['consultations', 'id', 'con-one', 'client_email'], ['support_tickets', 'id', 'tk-one', 'subscriber_email'], ['leads', 'id', L, 'email']]) {
    assert.equal((await one(`SELECT ${column} AS e FROM ${table} WHERE ${key}=?`, [id])).e, 'sara.new@example.test', `${table}.${column}`);
  }
  const { followClientIdentity } = require('../../lib/clientIdentityCopies');
  await pool.query("UPDATE subscribers SET email=NULL WHERE id=?", [S]);
  await followClientIdentity(pool, { tenantId: T, subscriberId: S, before: { email: 'sara.new@example.test' } });
  assert.equal((await one("SELECT customer_email AS e FROM orders WHERE id='ord-one'")).e, 'sara.new@example.test');
});

test('an account the client row does not point at is renamed with it when it holds the old name, and only then (9 Dec 2026)', { skip }, async () => {
  await pool.query("INSERT INTO subscribers (id, tenant_id, client_code, name, email, phone, is_active) VALUES ('sub-loose', ?, 'C990077', 'منى القديمة', 'loose@x.test', '1066611077', 1)", [T]);
  await pool.query("INSERT INTO users (id, tenant_id, email, name, password_hash, role, is_active) VALUES ('u-loose', ?, 'loose@x.test', 'منى القديمة', 'x', 'user', 1)", [T]);
  const rename = name => app.call('POST', '/api/admin/subscribers', { session: admin, body: { id: 'sub-loose', name, changedFields: ['name'] } });
  const res = await rename('منى الجديدة');
  assert.equal(res.status, 200, res.text);
  assert.equal((await one("SELECT name FROM users WHERE id='u-loose'")).name, 'منى الجديدة');
  // The rule alone (the save also links accounts, after which they always follow): one holding another name is left alone.
  await new Promise(resolve => setTimeout(resolve, 300));
  await pool.query("UPDATE subscribers SET firebase_uid=NULL, name='منى الأخيرة' WHERE id='sub-loose'");
  await pool.query("UPDATE users SET name='اسم تاني' WHERE id='u-loose'");
  await require('../../lib/clientIdentityCopies').followClientIdentity(pool, { tenantId: T, subscriberId: 'sub-loose', before: { name: 'منى الجديدة' } });
  assert.equal((await one("SELECT name FROM users WHERE id='u-loose'")).name, 'اسم تاني');
});

test('a client\'s new number another lead holds in another spelling stays off their lead; a free one is kept in the leads\' shape (10 Dec 2026)', { skip }, async () => {
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, hidden, created_at) VALUES ('lead-dup', ?, 'هدى', '', '1066611088', 'MANUAL', 'converted', 0, NOW()), ('lead-holder', ?, 'ليد تاني', '', '1066611099', 'MANUAL', 'new', 0, NOW())", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, lead_id, created_at) VALUES ('sub-dup', ?, 'هدى', '201066611099', 'ONLINE_EGYPT', 'lead-dup', NOW())", [T]);
  const { followClientIdentity } = require('../../lib/clientIdentityCopies');
  await followClientIdentity(pool, { tenantId: T, subscriberId: 'sub-dup', before: { phone: '1066611088' } });
  assert.equal((await one("SELECT phone AS p FROM leads WHERE id='lead-dup'")).p, '1066611088', 'the held number, written 2010… on the client and 10… on the other lead');
  await pool.query("UPDATE subscribers SET phone='201066611095' WHERE id='sub-dup'");
  await followClientIdentity(pool, { tenantId: T, subscriberId: 'sub-dup', before: { phone: '201066611099' } });
  assert.equal((await one("SELECT phone AS p FROM leads WHERE id='lead-dup'")).p, '1066611095');
});

test('a merge keeps the kept card\'s seller whole, even one named by name only (10 Dec 2026)', { skip }, async () => {
  const { mergeLeads } = require('../../lib/leadMerge');
  await pool.query("INSERT INTO leads (id, tenant_id, name, email, phone, source, status, assigned_sales_id, assigned_sales_name, hidden, created_at) VALUES ('lead-keep', ?, 'رشا', '', '1066611071', 'MANUAL', 'converted', NULL, 'walid', 0, NOW()), ('lead-gone', ?, 'رشا', '', '201066611071', 'MANUAL', 'new', 'st-one-sales', 'سيلز تاني', 0, NOW())", [T, T]);
  await mergeLeads({ tenantId: T, targetId: 'lead-keep', sourceIds: ['lead-gone'] });
  const kept = await one("SELECT assigned_sales_id AS id, assigned_sales_name AS name FROM leads WHERE id='lead-keep'");
  assert.deepEqual({ ...kept }, { id: null, name: 'walid' });
});
