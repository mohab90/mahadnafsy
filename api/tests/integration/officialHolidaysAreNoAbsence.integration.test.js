'use strict';
/**
 * 13 Dec 2026, the owner (decision 4): «احنا الاجازات الجمعه فقط من كل أسبوع ٣ أيام عيد الفطر ٤ أيام عيد الاضحي يوم شم النسيم أول يوم رمضان فقط كدا».
 * HR enters each year's first day (lib/officialHolidays.js); nobody is absent on a holiday — not by the fingerprint sheet, not by the daily job — an absence
 * a machine marked on one before it was entered goes, and one HR typed stays. Nothing else can be entered. Real MariaDB over HTTP; runs only with DB_*.
 *
 *   Eid al-Fitr entered as 20 Mar 2026: the 20th (a Friday), 21st and 22nd.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-holidays-it';
let pool; let app; let admin; let eidId;
const rowOf = async (staffId, date) => (await pool.query(
  'SELECT status, source FROM attendance_logs WHERE tenant_id=? AND staff_id=? AND date=?', [T, staffId, date]))[0][0] || null;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-hol-admin', role: 'ADMIN', name: 'المدير' });
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at, biometric_user_no, base_salary) VALUES
       ('st-hol-a', ?, 'موظفة أ', 'hol-a@x.t', '1017700091', 'SALES', 1, '2025-01-01', '9201', 6000)`, [T]);
  await pool.query(
    `INSERT INTO hr_policy_versions (id, tenant_id, version, weekend_days_json, effective_from, free_day_per_month, weekend_overtime_days)
     VALUES ('pol-hol-1', ?, 1, '[5]', '2020-01-01', 0, 1)`, [T]);
  for (const day of [0, 1, 2, 3, 4, 6]) {
    await pool.query('INSERT INTO work_schedules (id, tenant_id, staff_id, day_of_week, is_off_day) VALUES (UUID(), ?, ?, ?, 0)', [T, 'st-hol-a', day]);
  }
  await pool.query(
    `INSERT INTO attendance_logs (id, tenant_id, staff_id, date, status, notes, source) VALUES
       ('al-hol-1', ?, 'st-hol-a', '2026-03-21', 'ABSENT', 'غياب تلقائي — لم يُسجَّل حضور ولا إجازة', 'AUTO_ABSENCE'),
       ('al-hol-2', ?, 'st-hol-a', '2026-03-22', 'ABSENT', 'غياب بإيد HR', 'MANUAL_ENTRY')`, [T, T]);
});

after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

test('Eid al-Fitr is entered by its first day and covers three days; a machine absence on it goes, one HR typed stays', { skip }, async () => {
  const res = await app.call('POST', '/api/admin/hr/official-holidays', { session: admin, body: { kind: 'EID_FITR', firstDay: '2026-03-20' } });
  assert.equal(res.status, 200, res.text);
  eidId = res.body.holiday.id;
  assert.deepEqual(res.body.holiday.days, ['2026-03-20', '2026-03-21', '2026-03-22']);
  assert.equal(res.body.holiday.absencesCleared, 1);
  assert.equal(await rowOf('st-hol-a', '2026-03-21'), null);
  assert.deepEqual(await rowOf('st-hol-a', '2026-03-22'), { status: 'ABSENT', source: 'MANUAL_ENTRY' });
  const list = await app.call('GET', '/api/admin/hr/official-holidays?year=2026', { session: admin });
  assert.equal(list.status, 200, list.text);
  assert.deepEqual(list.body.holidays.map(holiday => [holiday.kind, holiday.label, holiday.days.length]), [['EID_FITR', 'عيد الفطر', 3]]);
  assert.deepEqual(list.body.kinds.map(kind => [kind.key, kind.days]), [['EID_FITR', 3], ['EID_ADHA', 4], ['SHAM_NESSIM', 1], ['RAMADAN_FIRST', 1]]);
});

test('nothing but the four is a holiday, and each is entered once a year', { skip }, async () => {
  const october = await app.call('POST', '/api/admin/hr/official-holidays', { session: admin, body: { kind: 'OCTOBER_6', firstDay: '2026-10-06' } });
  assert.equal(october.status, 400, october.text);
  assert.equal(october.body.code, 'HOLIDAY_KIND_UNKNOWN');
  const again = await app.call('POST', '/api/admin/hr/official-holidays', { session: admin, body: { kind: 'EID_FITR', firstDay: '2026-03-21' } });
  assert.equal(again.status, 409, again.text);
  assert.equal(again.body.code, 'HOLIDAY_EXISTS');
});

test('the daily job marks nobody absent on a holiday, and still does on a working day', { skip }, async () => {
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('hr_auto_absence', { enabled: true }, { tenantId: T });
  const { markAutoAbsences } = require('../../lib/autoAbsence');
  const onEid = await markAutoAbsences({ pool, tenantId: T, date: '2026-03-21' });
  assert.equal(onEid.marked, 0);
  assert.equal(await rowOf('st-hol-a', '2026-03-21'), null);
  const working = await markAutoAbsences({ pool, tenantId: T, date: '2026-03-24' });
  assert.equal(working.marked, 1);
});

test('the fingerprint sheet judges no holiday day absent; a holiday worked is overtime', { skip }, async () => {
  const { importAttendanceMonth } = require('../../lib/attendanceImport');
  const punches = [{ bioNo: '9201', date: '2026-03-23', time: '10:58' }, { bioNo: '9201', date: '2026-03-23', time: '18:35' },
    { bioNo: '9201', date: '2026-03-21', time: '12:00' }, { bioNo: '9201', date: '2026-03-21', time: '16:00' }];
  await importAttendanceMonth(pool, { tenantId: T, month: '2026-03', punches, today: '2026-04-05' });
  const worked = (await pool.query("SELECT status, overtime_days FROM attendance_logs WHERE tenant_id=? AND staff_id='st-hol-a' AND date='2026-03-21'", [T]))[0][0];
  assert.deepEqual([worked.status, Number(worked.overtime_days)], ['PRESENT', 1]);
  assert.equal(await rowOf('st-hol-a', '2026-03-20'), null);
  assert.deepEqual(await rowOf('st-hol-a', '2026-03-22'), { status: 'ABSENT', source: 'MANUAL_ENTRY' }, 'a day HR typed stays');
  assert.equal((await rowOf('st-hol-a', '2026-03-23')).status, 'PRESENT');
  assert.equal((await rowOf('st-hol-a', '2026-03-24')).status, 'ABSENT');
});

test('the month\'s screen shows a holiday nobody worked by its name, and it can be taken off', { skip }, async () => {
  const res = await app.call('GET', '/api/admin/hr/attendance/st-hol-a?month=3&year=2026', { session: admin });
  assert.equal(res.status, 200, res.text);
  const twentieth = res.body.find(row => String(row.date).slice(0, 10) === '2026-03-20');
  assert.deepEqual([twentieth.status, twentieth.notes], ['WEEKLY_OFF', 'إجازة رسمية: عيد الفطر']);
  const gone = await app.call('DELETE', `/api/admin/hr/official-holidays/${eidId}`, { session: admin });
  assert.equal(gone.status, 200, gone.text);
  const list = await app.call('GET', '/api/admin/hr/official-holidays?year=2026', { session: admin });
  assert.deepEqual(list.body.holidays, []);
});
