'use strict';
// Employees' documents that have run out, or will within a month (19 Dec 2026). The expiry date was kept and read by nobody until the employee opened their own page.
// One list: the HR screen, the employee's own gaps and the notice all read it.

const { addDaysToDateOnly, cairoToday } = require('./dates');
const { writePeriodNotice } = require('./periodNotice');

const WITHIN_DAYS = 30;
const TYPE = 'document_expiry';
const TITLE = 'مستندات موظفين بتنتهي';
const dayText = value => (value instanceof Date ? value.toISOString() : String(value || '')).slice(0, 10);

/** Active employees' documents, the soonest first. A contract or an ID renewed since (a newer one of its kind, not running out sooner) is not listed. */
async function expiringDocuments(db, { tenantId, staffId = null, today = cairoToday(), within = WITHIN_DAYS }) {
  const [rows] = await db.query(
    `SELECT d.id, d.staff_id, s.name AS staff_name, d.title, d.category, DATE_FORMAT(d.expiry_date, '%Y-%m-%d') AS expiry_date
       FROM employee_documents d JOIN staff s ON s.id=d.staff_id AND s.tenant_id=d.tenant_id
      WHERE d.tenant_id=? AND d.deleted_at IS NULL AND s.is_active=1 AND s.deleted_at IS NULL AND d.expiry_date IS NOT NULL AND d.expiry_date<=?
        ${staffId ? 'AND d.staff_id=?' : ''}
        AND NOT (d.category IN ('contract','id') AND EXISTS (
          SELECT 1 FROM employee_documents n WHERE n.tenant_id=d.tenant_id AND n.staff_id=d.staff_id AND n.category=d.category AND n.id<>d.id AND n.deleted_at IS NULL
             AND n.created_at>=d.created_at AND (n.expiry_date IS NULL OR n.expiry_date>d.expiry_date)))
      ORDER BY d.expiry_date, s.name LIMIT 500`,
    [tenantId, addDaysToDateOnly(today, within), ...(staffId ? [staffId] : [])]);
  return rows.map(row => ({ ...row, expired: row.expiry_date < today, daysLeft: Math.round((Date.parse(row.expiry_date) - Date.parse(today)) / 86400000) }));
}

/** The Saturday this day's week starts on. */
const weekOf = day => addDaysToDateOnly(day, -((new Date(`${dayText(day)}T12:00:00Z`).getUTCDay() + 1) % 7));

/** Once a week: HR hears how many, and each employee hears of their own. @returns {Promise<number>} documents */
async function alertExpiringDocuments(db, { tenantId, today = cairoToday() }) {
  const rows = await expiringDocuments(db, { tenantId, today });
  if (!rows.length) return 0;
  const day = weekOf(today);
  const gone = rows.filter(row => row.expired).length;
  await writePeriodNotice(db, {
    tenantId, type: TYPE, title: TITLE, day, data: { count: rows.length, tab: 'hr' },
    message: [gone ? `${gone} مستند انتهى` : null, rows.length - gone ? `${rows.length - gone} هينتهي خلال ${WITHIN_DAYS} يوم` : null].filter(Boolean).join(' و'),
  });
  for (const staffId of new Set(rows.map(row => row.staff_id))) {
    const mine = rows.filter(row => row.staff_id === staffId);
    await writePeriodNotice(db, {
      tenantId, recipientStaffId: staffId, type: TYPE, title: 'مستند من ملفك محتاج تجديد', day, data: { count: mine.length, tab: 'staff_home' },
      message: mine.map(row => `${row.title}: ${row.expired ? 'انتهى' : 'هينتهي'} ${row.expiry_date}`).join(' — ').slice(0, 500),
    });
  }
  return rows.length;
}

module.exports = { expiringDocuments, alertExpiringDocuments, WITHIN_DAYS, TYPE };
