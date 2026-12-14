'use strict';
/**
 * 1 Dec 2026, the owner: an existing client's name, phone and second phone are changed by customer service and the administration only. Every other role is refused with a message,
 * whichever path it takes; the same values sent again pass, with the rest of the save; a new client and a lead are as they were; a rep's booking never renames the client.
 * Over HTTP, real MariaDB. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');
const T = 'tenant-identity-it';
const OTHERS = ['SALES', 'COLLECTION', 'RECEPTION_DAQQI', 'ACCOUNTANT'];
const ALLOWED = ['ADMIN', 'MANAGER', 'SUPPORT', 'ONLINE_MANAGER', 'SALES_COLLECTION_MANAGER', 'DAQQI_MANAGER'];
const GRANTS = ['view_subscribers', 'manage_subscribers', 'manage_payments', 'view_leads', 'manage_leads'];
let pool; let app; const as = {};
const client = async () => (await pool.query("SELECT name, name_ar, phone, phone2, notes FROM subscribers WHERE id='sub-id'"))[0][0];
const save = (role, body) => app.call('POST', '/api/admin/subscribers', { session: as[role], body: { id: 'sub-id', branch: 'DAQQI', ...body } });

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES ('co-id', ?, 'كورس', '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [T]);
  app = await startApp(pool);
  for (const role of [...ALLOWED, ...OTHERS]) as[role] = await signInStaff(pool, app, { tenantId: T, id: `st-${role}`.slice(0, 30), role, dataScope: 'all', branchId: role.includes('DAQQI') ? 'branch-daqqi' : null, permissions: GRANTS });
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, phone2, branch, branch_id, is_active, created_at) VALUES ('sub-id', ?, 'منى علي', '1099988001', '1099988002', 'DAQQI', 'branch-daqqi', 1, NOW())", [T]);
});
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

for (const role of OTHERS) {
  test(`${role}: a different name or number is refused, the same ones pass with the rest of the save`, { skip }, async () => {
    const before = await client();
    for (const change of [{ name: 'اسم تاني', phone: before.phone }, { name: before.name, phone: '01099988777' }, { name: before.name, phone: before.phone, phone2: '01099988778' }]) {
      const whole = await save(role, change);
      assert.deepEqual([whole.status, whole.body.code], [403, 'CLIENT_IDENTITY_LOCKED'], `${JSON.stringify(change)} ${whole.text}`);
      const partial = await save(role, { ...change, changedFields: Object.keys(change) });
      assert.equal(partial.status, 403);
    }
    assert.match((await save(role, { name: 'اسم تاني', changedFields: ['name'] })).body.error, /خدمة العملاء أو الإدارة/);
    assert.deepEqual(await client(), before);
    const same = await save(role, { name: ' منى  علي ', phone: '+20 1099988001', phone2: '01099988002', notes: `ملاحظة ${role}` });
    assert.equal(same.status, 200, same.text);
    const now = await client();
    assert.deepEqual([now.name, now.phone, now.phone2, now.notes], ['منى علي', before.phone, before.phone2, `ملاحظة ${role}`]);
    const other = await save(role, { notes: `تانية ${role}`, changedFields: ['notes'] });
    assert.equal(other.status, 200, other.text);
    assert.equal((await client()).notes, `تانية ${role}`);
  });
}

for (const role of ALLOWED) {
  test(`${role} changes the name and the numbers`, { skip }, async () => {
    const res = await save(role, { name: `منى ${role}`, phone: '01099988011', phone2: '01099988012', changedFields: ['name', 'phone', 'phone2'] });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual([(await client()).name, (await client()).phone2], [`منى ${role}`, '01099988012'.replace(/^0/, '')].map((v, i) => (i ? require('../../lib/phoneNumber').toIdentity('01099988012') : v)));
    await pool.query("UPDATE subscribers SET name='منى علي', phone='1099988001', phone2='1099988002' WHERE id='sub-id'");
  });
}

const book = (role, client_, extra = {}) => app.call('POST', '/api/admin/subscriber-payments', { session: as[role], body: {
  ...extra, client: client_, payment: { paymentType: 'course', courseId: 'co-id', amount: 100, currency: 'EGP', paymentMethod: 'خزنة الدقي', status: 'pending', date: new Date(Date.now() - 3 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }), note: `${role} ${Math.random()}`, sameDayTwinConfirmed: true } } });

test('a rep\'s booking for an existing client neither renames the client nor is stopped by their name; customer service\'s does rename', { skip }, async () => {
  const booked = await book('SALES', { nameAr: 'هند سعيد محمود', phoneConfirmed: true }, { subscriber_id: 'sub-id' });
  assert.equal(booked.status, 200, booked.text);
  assert.equal((await client()).name, 'منى علي');
  const short = await book('SALES', { nameAr: 'منى علي', phoneConfirmed: true }, { subscriber_id: 'sub-id' });
  assert.equal(short.status, 200, short.text);
  assert.equal((await book('SUPPORT', { nameAr: 'منى', phoneConfirmed: true }, { subscriber_id: 'sub-id' })).body.code, 'NAME_AR_REQUIRED', 'whoever may name them is still asked for the whole name');
  const named = await book('SUPPORT', { nameAr: 'منى علي حسن', phoneConfirmed: true }, { subscriber_id: 'sub-id' });
  assert.equal(named.status, 200, named.text);
  assert.equal((await client()).name, 'منى علي حسن');
});

test('a new client is recorded by a rep as before, with their name and numbers', { skip }, async () => {
  const made = await app.call('POST', '/api/admin/subscribers', { session: as.SALES, body: { name: 'عميل جديد', phone: '01099988050', branch: 'DAQQI' } });
  assert.equal(made.status, 200, made.text);
  const booked = await book('SALES', { nameAr: 'كريم سعيد محمود', phoneConfirmed: true }, { subscriber: { name: 'كريم', phone: '01099988060', branch: 'DAQQI' } });
  assert.equal(booked.status, 200, booked.text);
  const [[row]] = await pool.query("SELECT name FROM subscribers WHERE tenant_id=? AND name_ar='كريم سعيد محمود'", [T]);
  assert.equal(row.name, 'كريم سعيد محمود');
});
