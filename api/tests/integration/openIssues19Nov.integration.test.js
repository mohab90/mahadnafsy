'use strict';
/**
 * 19 Nov 2026 (the open issues of the second-phase report):
 *   - a lead's contacts logged in the same minute come back in the order they were saved, so the newest is the last (the notes column showed the oldest);
 *   - a lead whose payment waits for the manager reads «مهتم بالحجز», not «جديد», and a lead further along is left where it is.
 * Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-open-19nov-it';
let pool;

async function clean() {
  for (const table of ['lead_timeline', 'communications', 'leads']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT INTO leads (id, tenant_id, name, phone, source, status, branch, hidden) VALUES ('ld-1', ?, 'ليد أول', '10100000001', 'website', 'new', 'OTHER', 0), ('ld-2', ?, 'ليد تاني', '10100000002', 'website', 'interested', 'OTHER', 0), ('ld-3', ?, 'ليد تالت', '10100000003', 'website', 'contacted', 'OTHER', 0)", [T, T, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('contacts logged in the same minute come back oldest first, so the last of the list is the newest', { skip }, async () => {
  const { communicationsByLead } = require('../../lib/leadRepository');
  // The ids are random, so only the time they were saved can tell the three apart.
  await pool.query(`INSERT INTO communications (id, tenant_id, lead_id, type, date, notes, created_at) VALUES
    ('zz-9', ?, 'ld-1', 'call', '2026-11-10 12:00:00', 'الأول', '2026-11-10 12:00:01'),
    ('aa-1', ?, 'ld-1', 'call', '2026-11-10 12:00:00', 'التاني', '2026-11-10 12:00:30'),
    ('mm-5', ?, 'ld-1', 'call', '2026-11-10 12:00:00', 'الأخير', '2026-11-10 12:00:59')`, [T, T, T]);
  const list = (await communicationsByLead({ tenantId: T, leadIds: ['ld-1'] })).get('ld-1');
  assert.deepEqual(list.map(item => item.notes), ['الأول', 'التاني', 'الأخير']);
  // Only the newest ones are kept when the list is cut.
  const cut = (await communicationsByLead({ tenantId: T, leadIds: ['ld-1'], limitPerLead: 2 })).get('ld-1');
  assert.deepEqual(cut.map(item => item.notes), ['التاني', 'الأخير']);
});

test('a lead whose payment waits for review leaves «جديد», and one further along stays where it is', { skip }, async () => {
  const { markLeadPaymentSent } = require('../../lib/leadState');
  const first = await markLeadPaymentSent({ tenantId: T, leadId: 'ld-1', actor: 'تحصيل', requestId: 'rq-1', db: pool });
  assert.equal(first.toStatus, 'interested_booking');
  const [[row]] = await pool.query("SELECT status FROM leads WHERE tenant_id=? AND id='ld-1'", [T]);
  assert.equal(row.status, 'interested_booking');
  assert.equal(await markLeadPaymentSent({ tenantId: T, leadId: 'ld-2', db: pool }), null, 'an «interested» lead is not moved back');
  const third = await markLeadPaymentSent({ tenantId: T, leadId: 'ld-3', db: pool });
  assert.equal(third.toStatus, 'interested_booking', 'a contacted lead moves up');
  assert.equal(await markLeadPaymentSent({ tenantId: T, leadId: 'ld-missing', db: pool }), null);
});

test('a round with no usable day shows its first lecture\'s weekday, and one with no lecturer name shows the lecturer of its id', { skip }, async () => {
  const { roundDayName, instructorNamesFor } = require('../../lib/daqqiSchedule');
  assert.equal(roundDayName('الثلاثاء', '2026-11-18'), 'الثلاثاء', 'a real weekday is kept as written');
  assert.equal(roundDayName('', '2026-11-18'), 'الأربعاء');
  assert.equal(roundDayName('?????', '2026-11-15'), 'الأحد');
  assert.equal(roundDayName('', ''), '');
  await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES ('st-lect', ?, 'د. المحاضر', 'lect@open.t', '01000000009', 'instructor', 1, '2025-01-01')", [T]);
  try {
    const names = await instructorNamesFor(pool, T, [
      { instructor_id: 'st-lect', instructor_name: '' }, { instructor_id: 'st-lect', instructor_name: '  ' }, { instructor_id: 'st-other', instructor_name: 'بالاسم' }, { instructor_id: null, instructor_name: '' },
    ]);
    assert.equal(names.get('st-lect'), 'د. المحاضر');
    assert.equal(names.has('st-other'), false, 'a round that names its lecturer is not looked up');
    assert.equal((await instructorNamesFor(pool, T, [{ instructor_id: 'st-lect', instructor_name: 'مكتوب' }])).size, 0);
  } finally { await pool.query("DELETE FROM staff WHERE tenant_id=?", [T]); }
});
