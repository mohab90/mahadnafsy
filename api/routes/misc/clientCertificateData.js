'use strict';

// «بيانات الشهادة»: the button on every client's page for collection and customer
// service — the client's English name, national id, and the dates each of their
// courses ran. «اي عميل في صفحته لازم يكون في زر بيظهر للتحصيل وخدمة العملاء اسمه
// بيانات الشهادة يقدر يدخل فيه اسم العميل بالانجليزي وتاريخ الكورس البداية والنهاية
// والرقم القومي» (13 Oct 2026).
//
//   GET /api/admin/subscribers/:id/certificate-data
//   PUT /api/admin/subscribers/:id/certificate-data
//
// The name and the id are the CLIENT's (subscribers.name_en / national_id), so every
// certificate — the institute's free one, a board's, an attestation — reads them from
// one place; the dates are the client's for that course or track (client_course_dates, lib/certificateData.js),
// the same row the certificates desk reads and writes.

const express = require('express');
const { pool } = require('../../lib/db');
const logger = require('../../lib/logger');
const { requireAuth, requireAdminOrStaff } = require('../../middleware/auth');
const { ANOTHER_REPS, isCertificateDataRep, repMayWrite, requireCertificateDataWriter } = require('../../lib/certificateDataAccess');
const { financialRecordMatches, resolveFinancialScope } = require('../../lib/financialScope');
const { checkArabicName, checkEnglishName, checkNationalId } = require('../../lib/bookingIdentity');
const { actorName, logClientEvent } = require('../../lib/clientHistory');
const { setClientCertificateName, setClientNationalId, setItemDates } = require('../../lib/certificateData');
const { trackOfCourseMap } = require('../../lib/trackCertificates');
const { setClientEnglishName } = require('../../lib/clientEnglishName');
const { dateOnlyInTimeZone, safeDateOnly } = require('../../lib/dates');

const router = express.Router();
// The desk and the accounts, and the sales and collection reps on their own or nobody's clients (lib/certificateDataAccess.js).
const GUARD = [requireAuth, requireAdminOrStaff, requireCertificateDataWriter];
const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
// A DATE column is a calendar day as it stands; a DATETIME is UTC, read as the institute's day in Cairo.
const calendarDay = value => (value ? safeDateOnly(value) || null : null);
const cairoDay = value => (value ? dateOnlyInTimeZone(new Date(value)) : null);

async function loadSubscriber(req, db = pool, lock = false) {
  const [[row]] = await db.query(
    `SELECT id, name, name_ar, name_en, national_id, nationality, client_code, branch_id, assigned_cs_id, assigned_sales_id, lead_id,
            personal_photo_url, id_photo_url, qualification_photo_url
       FROM subscribers WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [req.tenantId, req.params.id]);
  if (!row) return { status: 404, error: 'العميل مش موجود' };
  if (isCertificateDataRep(req)) return (await repMayWrite(db, req, row)) ? { row } : { status: 403, error: ANOTHER_REPS };
  let scope;
  try { scope = resolveFinancialScope(req, { allowAssigned: true }); } catch { scope = null; }
  if (!scope || !financialRecordMatches(scope, row)) return { status: 403, error: 'العميل ده خارج نطاق صلاحياتك' };
  return { row };
}

/** The Arabic name the dialog shows: the client's own, else the latest typed on one of their certificates. */
const shownCertificateName = async (db, tenantId, row) => row.name_ar || (await db.query(
  "SELECT name_ar FROM certificate_requests WHERE tenant_id = ? AND subscriber_id = ? AND NULLIF(name_ar, '') IS NOT NULL ORDER BY requested_at DESC LIMIT 1", [tenantId, row.id]))[0][0]?.name_ar || '';

const isEgyptian = row => !row.nationality || String(row.nationality).toUpperCase() === 'EGYPTIAN';
const NATIONALITIES = ['EGYPTIAN', 'NON_EGYPTIAN_EGYPT', 'SAUDI_RESIDENT', 'INTERNATIONAL'];
/** The nationality sent: null when none was, false when it is not one of the four. */
const chosenNationality = value => {
  if (value === undefined || value === null || value === '') return null;
  const upper = String(value).trim().toUpperCase();
  return NATIONALITIES.includes(upper) ? upper : false;
};

router.get('/api/admin/subscribers/:id/certificate-data', ...GUARD, async (req, res) => {
  try {
    const found = await loadSubscriber(req);
    if (found.error) return res.status(found.status).json({ error: found.error });
    const { row } = found;
    const [courses] = await pool.query(
      `SELECT e.course_id, ccd.start_date AS course_start_date, ccd.end_date AS course_end_date, e.enrolled_at, e.completed_at,
              COALESCE(NULLIF(c.title_ar, ''), c.title) AS title, c.title_en,
              (SELECT MIN(dr.start_date) FROM daqqi_attendees da
                 JOIN daqqi_rounds dr ON dr.id = da.round_id AND dr.tenant_id = da.tenant_id
                WHERE da.tenant_id = e.tenant_id AND da.subscriber_id = e.subscriber_id AND dr.course_id = e.course_id) AS round_start
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id AND c.tenant_id = e.tenant_id AND c.deleted_at IS NULL
         LEFT JOIN client_course_dates ccd ON ccd.tenant_id = e.tenant_id AND ccd.subscriber_id = e.subscriber_id AND ccd.item_id = e.course_id
        WHERE e.tenant_id = ? AND e.subscriber_id = ? AND e.course_id IS NOT NULL AND e.status = 'active'
        ORDER BY e.enrolled_at DESC`,
      [req.tenantId, row.id]);
    // A course held through a track is certified as the track; and a request tied to no course keeps its dates itself. Both are offered here, so what the
    // certificates desk asks for can be typed on the client's page too.
    const trackOf = await trackOfCourseMap(pool, { tenantId: req.tenantId, subscriberId: row.id });
    const trackIds = [...new Set(trackOf.values())];
    const [tracks] = trackIds.length ? await pool.query(
      `SELECT b.id AS course_id, b.title, ccd.start_date AS course_start_date, ccd.end_date AS course_end_date FROM bundles b
         LEFT JOIN client_course_dates ccd ON ccd.tenant_id = b.tenant_id AND ccd.subscriber_id = ? AND ccd.item_id = b.id
        WHERE b.tenant_id = ? AND b.id IN (?)`, [row.id, req.tenantId, trackIds]) : [[]];
    const [loose] = await pool.query(
      `SELECT COALESCE(cr.bundle_id, cr.course_id, cr.id) AS course_id, COALESCE(NULLIF(c.title_ar, ''), c.title, b.title, cr.item_title, NULLIF(cr.custom_name, ''), cr.type) AS title,
              MAX(ccd.start_date) AS course_start_date, MAX(ccd.end_date) AS course_end_date
         FROM certificate_requests cr
         LEFT JOIN courses c ON c.id = cr.course_id AND c.tenant_id = cr.tenant_id
         LEFT JOIN bundles b ON b.id = cr.bundle_id AND b.tenant_id = cr.tenant_id
         LEFT JOIN client_course_dates ccd ON ccd.tenant_id = cr.tenant_id AND ccd.subscriber_id = cr.subscriber_id AND ccd.item_id = COALESCE(cr.bundle_id, cr.course_id, cr.id)
        WHERE cr.tenant_id = ? AND cr.subscriber_id = ? GROUP BY 1, 2`, [req.tenantId, row.id]);
    const listed = new Set([...courses, ...tracks].map(item => String(item.course_id)));
    const others = [...tracks.map(item => ({ ...item, title: `مسار: ${item.title}` })),
      ...loose.filter(item => !listed.has(String(item.course_id))).map(item => ({ ...item, title: `شهادة: ${item.title || ''}` }))];
    res.json({
      id: row.id, name: row.name, clientCode: row.client_code || null,
      // The name as the certificates print it (4 Dec 2026): the client's own, else the latest typed on one of their certificates.
      nameAr: await shownCertificateName(pool, req.tenantId, row),
      nameEn: row.name_en || '', nationalId: row.national_id || '', nationality: row.nationality || null, egyptian: isEgyptian(row),
      courses: [...others, ...courses].map(course => ({
        courseId: course.course_id, title: course.title || '', titleEn: course.title_en || (others.includes(course) ? course.title : null),
        start: calendarDay(course.course_start_date), end: calendarDay(course.course_end_date),
        // What the system knows when nobody typed it: the Dokki round, else the enrolment; the end, once completed.
        suggestedStart: calendarDay(course.round_start) || cairoDay(course.enrolled_at),
        suggestedEnd: cairoDay(course.completed_at),
      })),
    });
  } catch (error) {
    logger.error('[certificate-data/get]', error.message);
    res.status(500).json({ error: 'تعذّر قراءة بيانات الشهادة' });
  }
});

router.put('/api/admin/subscribers/:id/certificate-data', ...GUARD, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const body = req.body || {};
    await conn.beginTransaction();
    const found = await loadSubscriber(req, conn, true);
    if (found.error) { await conn.rollback(); return res.status(found.status).json({ error: found.error }); }
    const { row } = found;

    const english = checkEnglishName(body.nameEn);
    if (!english.ok) { await conn.rollback(); return res.status(400).json({ error: english.error, code: 'NAME_EN_INVALID' }); }
    // The Arabic name as the certificates print it: sent only when typed, and the client's certificates not printed yet follow (lib/certificateData.js).
    const typedArabic = String(body.nameAr ?? '').trim();
    // The name the dialog showed and got back untouched is not judged nor written (an old two-word name must not stop the English name or the dates).
    const arabic = typedArabic && typedArabic !== String(await shownCertificateName(conn, req.tenantId, row)).trim() ? checkArabicName(typedArabic) : { ok: true, value: null };
    if (!arabic.ok) { await conn.rollback(); return res.status(400).json({ error: arabic.error.replace('اسم العميل بالعربي', 'الاسم على الشهادة'), code: 'NAME_AR_INVALID' }); }
    // «مصري ولا لاء» (2 Dec 2026): the answer is the client's nationality, and it decides what the number is held to.
    const nationality = chosenNationality(body.nationality);
    if (nationality === false) { await conn.rollback(); return res.status(400).json({ error: 'اختار جنسية العميل', code: 'NATIONALITY_INVALID' }); }
    if (nationality && nationality !== row.nationality) {
      await conn.query('UPDATE subscribers SET nationality=? WHERE id=? AND tenant_id=?', [nationality, row.id, req.tenantId]);
      row.nationality = nationality;
    }
    // The dialog sends back the id it was given: one stored before today's rule (or a non-Egyptian's passport filed as Egyptian) is not judged again, so adding the
    // English name never fails on a number nobody touched.
    const unchangedId = String(body.nationalId ?? '').replace(/[\s-]/g, '') === String(row.national_id || '').replace(/[\s-]/g, '');
    const id = unchangedId ? { ok: true, value: null } : checkNationalId(body.nationalId, { egyptian: isEgyptian(row) });
    if (!id.ok) { await conn.rollback(); return res.status(400).json({ error: id.error, code: 'NATIONAL_ID_INVALID' }); }
    const dates = [];
    for (const course of Array.isArray(body.courses) ? body.courses : []) {
      const start = isDate(course.start) ? String(course.start) : null;
      const end = isDate(course.end) ? String(course.end) : null;
      if (start && end && end < start) {
        await conn.rollback();
        return res.status(400).json({ error: 'تاريخ نهاية الكورس قبل تاريخ بدايته', code: 'COURSE_DATES_INVALID' });
      }
      if (course.courseId && (start || end)) dates.push({ courseId: String(course.courseId), start, end });
    }

    // The desk is SETTING these (unlike a booking, which only fills blanks): what is typed replaces, once, where every screen reads it (lib/certificateData.js).
    await setClientNationalId(conn, { tenantId: req.tenantId, subscriberId: row.id, nationalId: id.value });
    for (const date of dates) {
      await setItemDates(conn, { tenantId: req.tenantId, subscriberId: row.id, itemId: date.courseId, start: date.start, end: date.end, actor: actorName(req) });
    }
    if (english.value) await setClientEnglishName(conn, { tenantId: req.tenantId, subscriberId: row.id, nameEn: english.value });
    if (arabic.value) await setClientCertificateName(conn, { tenantId: req.tenantId, subscriberId: row.id, nameAr: arabic.value });
    await logClientEvent(conn, {
      tenantId: req.tenantId, subscriberId: row.id, action: 'certificate_data', actor: actorName(req),
      label: `بيانات الشهادة${arabic.value ? ` · الاسم: ${arabic.value}` : ''}${english.value ? ` · ${english.value}` : ''}${id.value ? (isEgyptian(row) ? ' · الرقم القومي' : ' · رقم الجواز/الهوية') : ''}${dates.length ? ` · تواريخ ${dates.length} كورس` : ''}`,
    });
    await conn.commit();
    res.json({ ok: true });
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'الرقم القومي ده متسجل لعميل تاني', code: 'NATIONAL_ID_TAKEN' });
    if (error?.code === 'NATIONAL_ID_TAKEN') return res.status(409).json({ error: error.message, code: error.code });
    logger.error('[certificate-data/put]', error.message);
    res.status(500).json({ error: 'تعذّر حفظ بيانات الشهادة' });
  } finally { conn.release(); }
});

module.exports = router;
