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

/**
 * The course or track a certificate is for — its name and its id — over the alias `cr` with ITEM_JOINS: its own, else the name kept when the item was deleted, else what
 * its first payment names (a request a payment opened carried none, and most of those brought from the sheets carry none). 1 Dec 2026, the owner: «اسم الكورس اللى
 * محجوز عليه الشهاده مش بيظهر في حساب العميل»: eight places each read it their own way, and half of them knew no track.
 */
const ITEM_JOINS = `LEFT JOIN courses c ON c.id = cr.course_id AND c.tenant_id = cr.tenant_id
         LEFT JOIN bundles b ON b.id = COALESCE(cr.bundle_id, cr.course_id) AND b.tenant_id = cr.tenant_id`;
const firstPayment = (value, where) => `(SELECT ${value} FROM payments rp
            LEFT JOIN courses rc ON rc.id = rp.course_id AND rc.tenant_id = rp.tenant_id LEFT JOIN bundles rb ON rb.id = rp.bundle_id AND rb.tenant_id = rp.tenant_id
            WHERE rp.tenant_id = cr.tenant_id AND rp.certificate_request_id = cr.id AND rp.deleted_at IS NULL AND (${where}) ORDER BY rp.created_at, rp.id LIMIT 1)`;
const ITEM_ID_SQL = `COALESCE(cr.course_id, cr.bundle_id, ${firstPayment('COALESCE(rp.course_id, rp.bundle_id)', 'rp.course_id IS NOT NULL OR rp.bundle_id IS NOT NULL')})`;
const PAYMENT_NAME = "COALESCE(NULLIF(rc.title_ar, ''), rc.title, rb.title, NULLIF(rp.item_title, ''))";
const ITEM_NAME_SQL = `COALESCE(NULLIF(c.title_ar, ''), c.title, b.title, NULLIF(cr.item_title, ''), ${firstPayment(PAYMENT_NAME, `${PAYMENT_NAME} IS NOT NULL`)})`;
/** What was recorded on a certificate and waits for the accounts' confirmation. Not paid yet, and not nothing: it is shown beside what is paid. */
const PENDING_SQL = `(SELECT COALESCE(SUM(wp.amount), 0) FROM payments wp WHERE wp.tenant_id = cr.tenant_id AND wp.certificate_request_id = cr.id
            AND wp.deleted_at IS NULL AND wp.status = 'pending' AND UPPER(wp.currency) = UPPER(COALESCE(cr.currency, 'EGP')))`;

/**
 * «مدفوع قبل السيستم» of a certificate (1 Dec 2026): what is stored as such, and any money on the request no payment was ever tied for (it came with the old sheets, before the
 * column; api/tools/certificate-paid-before-the-system.cjs stores it). A voided or refunded payment was money of the system, so it is not read as paid before it.
 * `takenBack` is a payment returned to review in this transaction: its row no longer says it was paid.
 */
const everPaid = `(SELECT COALESCE(SUM(ep.amount), 0) FROM payments ep WHERE ep.tenant_id = cr.tenant_id AND ep.certificate_request_id = cr.id AND ep.amount > 0
            AND ep.status IN ('paid', 'confirmed', 'refunded') AND UPPER(ep.currency) = UPPER(COALESCE(cr.currency, 'EGP')))`;
const priorPaidOf = takenBack => `(cr.prior_paid + GREATEST(0, COALESCE(cr.paid_amount, 0) - cr.prior_paid - ${everPaid} - ${Number(takenBack) || 0}))`;
const PRIOR_PAID_SQL = priorPaidOf(0);

async function itemOfCertificate(db, { tenantId, requestId }) {
  const [[row]] = await db.query(`SELECT ${ITEM_ID_SQL} AS id, ${ITEM_NAME_SQL} AS title FROM certificate_requests cr ${ITEM_JOINS} WHERE cr.id = ? AND cr.tenant_id = ? LIMIT 1`, [requestId, tenantId]);
  return { id: row?.id || null, title: row?.title || null };
}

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

/**
 * The client's name as a certificate prints it (subscribers.name_ar), and every certificate of theirs not printed yet follows (4 Dec 2026, the owner: «ليه موضوع اسم
 * العميل وبيانات الشهاده مش متربط ولما بنسجله من مكان مش بيظهر في مكان اخر»): it was typed on each request apart, so a client with five requests had five names,
 * and the client's own «بيانات الشهادة» never saw it. One already printed (issued, in the warehouse, shipped, delivered) keeps the name it was printed with.
 */
async function setClientCertificateName(db, { tenantId, subscriberId, nameAr }) {
  if (!subscriberId || !nameAr) return false;
  await db.query('UPDATE subscribers SET name_ar = ? WHERE id = ? AND tenant_id = ?', [nameAr, subscriberId, tenantId]);
  await db.query("UPDATE certificate_requests SET name_ar = ? WHERE tenant_id = ? AND subscriber_id = ? AND status IN ('PENDING', 'PRICED', 'PAID', 'IN_PROGRESS', 'NOT_SENT')", [nameAr, tenantId, subscriberId]);
  return true;
}

module.exports = { DATES_JOIN, ITEM_ID_SQL, ITEM_JOINS, ITEM_NAME_SQL, NEEDS_DATA, PENDING_SQL, PRIOR_PAID_SQL, datesOfItem, itemOfCertificate, itemOfRequest, missingCertificateData, priorPaidOf, setClientCertificateName, setClientNationalId, setItemDates };
