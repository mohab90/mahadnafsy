'use strict';

/**
 * One source for what a certificate states (30 Nov 2026, the owner: «مصدر المعلومه مش واحد … ناس ممكن تدخل البيانات ومتتحفظش او متسمعش في شيت الشهادات»):
 *   the English name   subscribers.name_en            written by lib/clientEnglishName.js
 *   the id             subscribers.national_id        written by setClientNationalId
 *   the course's dates client_course_dates (459)      written by setItemDates, one row per client and item
 * Every screen that types one of them writes it there, and every list, sheet and dialog reads it from there. The columns of the same name on a request
 * (id_number, name_en) are what it holds only while it is tied to no client; course_start_date / course_end_date on requests and enrolments are not read any more.
 */

const { certificateName } = require('./certificateEnglish');

/** What a request's dates are kept under: its track, else its course, else (no item is known) the request itself. SQL over the alias `cr`, and the same of a row. */
const ITEM_OF_REQUEST_SQL = 'COALESCE(cr.bundle_id, cr.course_id, cr.id)';
const itemOfRequest = row => row.bundle_id || row.course_id || row.id;
const DATES_JOIN = `LEFT JOIN client_course_dates ccd ON ccd.tenant_id = cr.tenant_id AND ccd.subscriber_id = COALESCE(cr.subscriber_id, '') AND ccd.item_id = ${ITEM_OF_REQUEST_SQL}`;

/** The dates of one item of one client. An empty one is left as it is. */
async function setItemDates(db, { tenantId, subscriberId, itemId, start = null, end = null, actor = null }) {
  if (!itemId || (!start && !end)) return false;
  await db.query(
    `INSERT INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE start_date = COALESCE(VALUES(start_date), start_date), end_date = COALESCE(VALUES(end_date), end_date), updated_by = VALUES(updated_by)`,
    [tenantId, subscriberId || '', itemId, start || null, end || null, actor ? String(actor).slice(0, 160) : null]);
  return true;
}

async function datesOfItem(db, { tenantId, subscriberId, itemId }) {
  const [[row]] = await db.query('SELECT start_date, end_date FROM client_course_dates WHERE tenant_id = ? AND subscriber_id = ? AND item_id = ? LIMIT 1',
    [tenantId, subscriberId || '', itemId]);
  return { start: row?.start_date || null, end: row?.end_date || null };
}

/** The client's id: theirs, and every request of theirs follows. A number another client holds throws (ER_DUP_ENTRY is the caller's 409 too). */
async function setClientNationalId(db, { tenantId, subscriberId, nationalId }) {
  if (!subscriberId || !nationalId) return false;
  const [[other]] = await db.query('SELECT name, client_code FROM subscribers WHERE tenant_id = ? AND national_id = ? AND id <> ? AND deleted_at IS NULL LIMIT 1',
    [tenantId, nationalId, subscriberId]);
  if (other) {
    throw Object.assign(new Error(`الرقم القومي ده متسجل لعميل تاني: ${other.name || ''}${other.client_code ? ` (${other.client_code})` : ''}`),
      { statusCode: 409, status: 409, code: 'NATIONAL_ID_TAKEN' });
  }
  await db.query('UPDATE subscribers SET national_id = ? WHERE id = ? AND tenant_id = ?', [nationalId, subscriberId, tenantId]);
  await db.query('UPDATE certificate_requests SET id_number = ? WHERE tenant_id = ? AND subscriber_id = ?', [nationalId, tenantId, subscriberId]);
  return true;
}

/** What a certificate still lacks, in Arabic: it goes to the authority, the warehouse or the shipping company only when nothing is. */
function missingCertificateData({ nameEn, idNumber, nationality, start, end }) {
  const missing = [];
  if (!certificateName(nameEn)) missing.push('الاسم بالإنجليزي');
  if (!String(idNumber || '').trim()) missing.push(!nationality || String(nationality).toUpperCase() === 'EGYPTIAN' ? 'الرقم القومي' : 'رقم الهوية');
  if (!start) missing.push('تاريخ بداية الكورس');
  if (!end) missing.push('تاريخ نهاية الكورس');
  return missing;
}

/** The moves that need the data complete: the three stages of the work, and any move that skips them straight from before the work started. */
const NEEDS_DATA = new Set(['IN_PROGRESS', 'IN_WAREHOUSE', 'SHIPPED']);

module.exports = { DATES_JOIN, NEEDS_DATA, datesOfItem, itemOfRequest, missingCertificateData, setClientNationalId, setItemDates };
