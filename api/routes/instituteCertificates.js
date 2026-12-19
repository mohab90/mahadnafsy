'use strict';

// «شهادات المعهد» (8 Oct 2026): the certificate every client who paid 90% of a
// course has (lib/instituteCertificates.js), and its printed copy's way to them.
// The desk that works the certificates: manage_certificates.

const express = require('express');
const { REQUEST_NAME_EN_SOURCE_SQL, REQUEST_NAME_EN_SQL, certificateCourse, effectiveCertificate, isEnglish, missingForCertificate } = require('../lib/certificateEnglish');
const { setClientEnglishName } = require('../lib/clientEnglishName');
const { fillAutoEnglishNames, fillAutoEnglishNamesSoon, nameSource } = require('../lib/englishNameAuto');
const { completeCourse } = require('../lib/courseCompletion');
const { formLayout } = require('../lib/certificateHtml');
const { getTenantSetting, setTenantSetting } = require('../lib/tenantSettings');
const router = express.Router();
const logger = require('../lib/logger');
const { pool } = require('../lib/db');
const { requireAuth, requireAdminOrStaff, requireAnyPermission, requirePermission } = require('../middleware/auth');
const { signerName } = require('../lib/staffNames');
const { logClientEvent } = require('../lib/clientHistory');
const { DELIVERY_STAGES, sweepInstituteCertificates } = require('../lib/instituteCertificates');
const { hasPaidAnythingFor } = require('../lib/coursePaid');
const { wasRequestedByBranch } = require('../lib/dokkiCertificateRequests');
const { checkAddress, checkShipping } = require('../lib/certificateShipping');
const { dateOnlyInTimeZone } = require('../lib/dates');

const desk = [requireAuth, requireAdminOrStaff, requirePermission('manage_certificates')];
// Whoever prints a certificate from the client's page records the print: the certificates desk, collection, customer service.
const printers = [requireAuth, requireAdminOrStaff, requireAnyPermission('manage_certificates', 'manage_financial', 'manage_subscribers')];
const STAGE_AR = {
  READY: 'جاهزة', PRINTED: 'اتطبعت', AT_BRANCH: 'في الفرع', SHIPPED: 'في الشحن', DELIVERED: 'العميل استلم', RETURNED: 'مرتجع',
};
// The list is served a page at a time (17 Nov 2026, 18 Nov: «أقصى 50 شهادة»): the server filters, counts over everything and cuts the page, so the screen stays light.
const PAGE_SIZE = 50;
const instituteFilters = query => {
  const where = []; const params = [];
  const stage = String(query.stage || '').toUpperCase();
  if (stage) { where.push("COALESCE(cc.delivery_status, 'READY') = ?"); params.push(stage); }
  if (query.printed === 'yes') where.push('cc.printed_at IS NOT NULL'); else if (query.printed === 'no') where.push('cc.printed_at IS NULL');
  if (query.downloaded === 'yes') where.push('cc.downloaded_at IS NOT NULL'); else if (query.downloaded === 'no') where.push('cc.downloaded_at IS NULL');
  const branch = String(query.branch || '').toUpperCase().replace(/[^A-Z_]/g, '');
  if (branch) { where.push('s.branch = ?'); params.push(branch); }
  const q = String(query.q || '').trim().slice(0, 80);
  if (q) {
    const like = `%${q.replace(/[%_]/g, ch => `\\${ch}`)}%`;
    where.push("(s.name LIKE ? OR s.name_en LIKE ? OR s.phone LIKE ? OR s.client_code LIKE ? OR cc.certificate_code LIKE ? OR COALESCE(c.title_ar, c.title, b.title, cc.item_title) LIKE ?)");
    params.push(like, like, like, like, like, like);
  }
  if (query.scope === 'dokki' && query.round) {
    if (query.round === 'none') where.push('cc.round_id IS NULL'); else { where.push('cc.round_id = ?'); params.push(String(query.round).slice(0, 64)); }
  }
  return { sql: where.length ? ` AND ${where.join(' AND ')}` : '', params };
};

// The Dokki round a Dokki client's certificate belongs to: the round the branch asked for it from (lib/dokkiCertificateRequests.js keeps the certificate's id on the
// request's item), else the client's latest Dokki round of that course, else his latest Dokki round. One per certificate, for a query that aliases it as cc0.
const ROUND_OF_CERTIFICATE_SQL = `COALESCE(
  (SELECT r.round_id FROM dokki_certificate_request_items i JOIN dokki_certificate_requests r ON r.id = i.request_id AND r.tenant_id = i.tenant_id
    WHERE i.tenant_id = cc0.tenant_id AND i.subscriber_id = cc0.subscriber_id AND i.completion_id = cc0.id ORDER BY r.requested_at DESC LIMIT 1),
  (SELECT a.round_id FROM daqqi_attendees a JOIN daqqi_rounds dr0 ON dr0.id = a.round_id AND dr0.tenant_id = a.tenant_id AND dr0.branch = 'DAQQI'
    WHERE a.tenant_id = cc0.tenant_id AND a.subscriber_id = cc0.subscriber_id ORDER BY (dr0.course_id = cc0.course_id) DESC, dr0.start_date DESC, dr0.code DESC LIMIT 1))`;

/**
 * Which certificates a list shows. «شهادات معهد الأونلاين»: the online clients only. «شهادات المعهد للدقي» (25 Nov 2026, «بنفس طريقه عرض شهادات معهد الاونلاين لكن كل
 * مجموعه عملاء قبلهم رقم الروند بتاعتهم»): the Dokki clients', each with its round (cc.round_id, dr), ordered round by round. `from` takes the tenant as its one parameter.
 */
function listScope(scope) {
  const joins = `JOIN subscribers s ON s.id = cc.subscriber_id AND s.tenant_id = cc.tenant_id AND s.deleted_at IS NULL
         LEFT JOIN courses c ON c.id = cc.course_id AND c.tenant_id = cc.tenant_id
         LEFT JOIN bundles b ON b.id = cc.course_id AND b.tenant_id = cc.tenant_id`;
  if (scope === 'dokki') {
    return {
      from: `FROM (SELECT cc0.*, ${ROUND_OF_CERTIFICATE_SQL} AS round_id FROM course_completions cc0
               JOIN subscribers s0 ON s0.id = cc0.subscriber_id AND s0.tenant_id = cc0.tenant_id AND s0.branch = 'DAQQI'
              WHERE cc0.tenant_id = ? AND cc0.status = 'active' AND cc0.deleted_at IS NULL) cc
         ${joins}
         LEFT JOIN daqqi_rounds dr ON dr.id = cc.round_id AND dr.tenant_id = cc.tenant_id
         LEFT JOIN courses rc ON rc.id = dr.course_id AND rc.tenant_id = dr.tenant_id
        WHERE 1 = 1`,
      roundColumns: "cc.round_id, dr.code AS round_code, dr.start_date AS round_start, COALESCE(NULLIF(rc.title_ar, ''), rc.title) AS round_course",
      order: 'dr.start_date IS NULL, dr.start_date DESC, dr.code DESC, cc.round_id, s.name, cc.completed_at DESC',
    };
  }
  return {
    from: `FROM course_completions cc
         ${joins}
        WHERE cc.tenant_id = ? AND cc.status = 'active' AND cc.deleted_at IS NULL
          -- A Dokki client's (and a Tagamoa client's) institute certificate is the branch's own («شهادات المعهد للدقي»).
          AND COALESCE(s.branch, '') NOT IN (${scope === 'all' ? "'TAGAMOA'" : "'DAQQI', 'TAGAMOA'"})`,
    roundColumns: 'NULL AS round_id, NULL AS round_code, NULL AS round_start, NULL AS round_course',
    // A client's certificates together, in the place of their newest (30 Nov 2026).
    order: 'MAX(cc.completed_at) OVER (PARTITION BY cc.subscriber_id) DESC, cc.subscriber_id, cc.completed_at DESC',
  };
}

router.get('/api/admin/institute-certificates', ...desk, async (req, res) => {
  try {
    // 29 Nov 2026, «تاب شهادات المعهد يبقي جواه الكل واونلاين والدقي»: 'all' is the online clients' and Dokki's together (the stopped Tagamoa branch stays out).
    const scopeName = ['dokki', 'all'].includes(req.query.scope) ? req.query.scope : 'online';
    const scope = listScope(scopeName);
    const filter = instituteFilters({ ...req.query, scope: scopeName });
    const base = scope.from;
    const [[total]] = await pool.query(`SELECT COUNT(*) AS n ${base}${filter.sql}`, [req.tenantId, ...filter.params]);
    const [[all]] = await pool.query(`SELECT COUNT(*) AS n, COALESCE(SUM(cc.downloaded_at IS NOT NULL), 0) AS downloaded, COALESCE(SUM(cc.printed_at IS NOT NULL), 0) AS printed ${base}`, [req.tenantId]);
    const [stages] = await pool.query(`SELECT COALESCE(cc.delivery_status, 'READY') AS stage, COUNT(*) AS n ${base} GROUP BY 1`, [req.tenantId]);
    const [branchRows] = await pool.query(`SELECT DISTINCT s.branch AS branch ${base}`, [req.tenantId]);
    // Dokki: every round that holds a certificate, with how many (the round filter), and how many each holds under the filters set (the group's header).
    const [roundRows] = scopeName === 'dokki'
      ? await pool.query(`SELECT cc.round_id, MAX(dr.code) AS code, MAX(dr.start_date) AS start_date, MAX(COALESCE(NULLIF(rc.title_ar, ''), rc.title)) AS course, COUNT(*) AS n
                            ${base} GROUP BY cc.round_id ORDER BY MAX(dr.start_date) IS NULL, MAX(dr.start_date) DESC, MAX(dr.code) DESC`, [req.tenantId])
      : [[]];
    const [shownByRound] = scopeName === 'dokki' && filter.sql
      ? await pool.query(`SELECT cc.round_id, COUNT(*) AS n ${base}${filter.sql} GROUP BY cc.round_id`, [req.tenantId, ...filter.params])
      : [roundRows];
    const pages = Math.max(1, Math.ceil(Number(total.n) / PAGE_SIZE));
    const page = Math.min(Math.max(1, Number.parseInt(req.query.page, 10) || 1), pages);
    const [rows] = await pool.query(
      `SELECT ${scope.roundColumns}, cc.id, cc.certificate_code, cc.completed_at, cc.delivery_status, cc.delivery_updated_at, cc.delivery_updated_by,
              cc.downloaded_at, cc.download_count, cc.printed_at, cc.printed_by, cc.print_count, cc.shipping_address, cc.shipping_governorate, cc.shipped_at,
              cc.cert_name_en, ${REQUEST_NAME_EN_SQL} AS request_name_en, ${REQUEST_NAME_EN_SOURCE_SQL} AS request_name_en_source, cc.cert_course_en, cc.cert_duration, cc.cert_trainer,
              s.id AS subscriber_id, s.name AS subscriber_name, s.name_en, s.name_en_source, s.name_en_auto, s.phone, s.client_code, s.branch,
              s.national_id, s.personal_photo_url, s.id_photo_url, s.qualification_photo_url,
              COALESCE(NULLIF(c.title_ar, ''), c.title, b.title, cc.item_title) AS course_title, COALESCE(c.title, b.title, cc.item_title) AS course_title_main,
              COALESCE(c.title_en, b.title_en, cc.item_title_en) AS course_title_en, COALESCE(c.hours, b.hours, cc.item_hours) AS hours_count,
              ((b.id IS NOT NULL AND c.id IS NULL) OR (b.id IS NULL AND c.id IS NULL AND cc.item_is_track = 1)) AS is_track,
              (SELECT u.name FROM users u WHERE u.id = c.instructor_id AND u.tenant_id = cc.tenant_id LIMIT 1) AS instructor_name
         ${base}${filter.sql}
        ORDER BY ${scope.order} LIMIT ? OFFSET ?`, [req.tenantId, ...filter.params, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    const items = rows.map(row => {
      // What the certificate prints: the desk's change on it, else the client's file and the course.
      const printed = effectiveCertificate({
        cert_name_en: row.cert_name_en, name_en: row.name_en, request_name_en: row.request_name_en,
        cert_course_en: row.cert_course_en, course_title_en: row.course_title_en, course_title: row.course_title_main,
        cert_duration: row.cert_duration, hours: row.hours_count,
        cert_trainer: row.cert_trainer, instructor_name: row.instructor_name,
      });
      return {
      id: row.id, code: row.certificate_code, issuedAt: row.completed_at,
      status: row.delivery_status || 'READY', statusAt: row.delivery_updated_at, statusBy: row.delivery_updated_by,
      downloadedAt: row.downloaded_at, downloads: Number(row.download_count) || 0,
      printedAt: row.printed_at, printedBy: row.printed_by || null, printCount: Number(row.print_count) || 0, isTrack: Boolean(Number(row.is_track)),
      shippingAddress: row.shipping_address || null, governorate: row.shipping_governorate || null, shippedAt: row.shipped_at ? dateOnlyInTimeZone(new Date(row.shipped_at)) : null,
      subscriberId: row.subscriber_id, subscriberName: row.subscriber_name || '', nameEn: row.name_en || null,
      phone: row.phone || '', clientCode: row.client_code || null, branch: row.branch || null, courseTitle: row.course_title || '',
      // The certificate prints in English only: what is missing before it can be printed.
      courseTitleEn: printed.course,
      missing: missingForCertificate({ nameEn: row.cert_name_en || row.name_en || row.request_name_en, courseTitleEn: row.cert_course_en || row.course_title_en, courseTitle: row.course_title_main }),
      nationalId: row.national_id || null, personalPhotoUrl: row.personal_photo_url || null, idPhotoUrl: row.id_photo_url || null, qualificationPhotoUrl: row.qualification_photo_url || null,
      // What is printed on it, and what the desk changed on this certificate (null = as the sources say).
      printed,
      edits: { nameEn: row.cert_name_en || null, courseEn: row.cert_course_en || null, duration: row.cert_duration || null, trainer: row.cert_trainer || null },
      // Dokki only: the round the certificate is grouped under (null = no Dokki round found for the client).
      round: row.round_id ? { id: row.round_id, code: row.round_code || '', courseTitle: row.round_course || '' } : null,
      // «ترجمة تلقائية» / «إدخال موظف» / «طلب العميل» beside the name (lib/englishNameAuto.js); null = from before the source was kept.
      nameEnSource: nameSource({
        certNameEn: row.cert_name_en, nameEn: row.name_en, nameEnSource: row.name_en_source, nameEnAuto: row.name_en_auto,
        requestNameEn: row.request_name_en, requestNameEnSource: row.request_name_en_source,
      }),
      };
    });
    // A client on this page with no English name anywhere gets one made in the background; the next load shows it with its «ترجمة تلقائية» mark.
    const unnamed = items.filter(item => !item.printed.name).map(item => item.subscriberId);
    if (unnamed.length) fillAutoEnglishNamesSoon(pool, { tenantId: req.tenantId, subscriberIds: unnamed });
    const shown = new Map(shownByRound.map(row => [row.round_id || 'none', Number(row.n)]));
    res.json({
      rows: items, total: Number(total.n), page, pages, pageSize: PAGE_SIZE,
      counts: { all: Number(all.n), downloaded: Number(all.downloaded), printed: Number(all.printed), byStage: Object.fromEntries(stages.map(row => [row.stage, Number(row.n)])) },
      branches: branchRows.map(row => row.branch).filter(Boolean),
      ...(scopeName === 'dokki' ? {
        rounds: roundRows.map(row => ({
          id: row.round_id || 'none', code: row.code || '', courseTitle: row.course || '', startDate: row.start_date ? dateOnlyInTimeZone(new Date(row.start_date)) : null,
          count: Number(row.n), shown: shown.get(row.round_id || 'none') || 0,
        })),
      } : {}),
    });
  } catch (e) { logger.error('[institute-certificates/list]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «أي شهادة اتطبعت في المعهد لازم يظهر عليها علامة إنها اتطبعت»: the desk calls this when it prints (the full design or the form), so the
// mark is the desk's own and the client's downloads (downloaded_at) stay a separate mark. A certificate still «جاهزة» becomes «اتطبعت».
router.post('/api/admin/institute-certificates/:id/printed', ...printers, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[row]] = await conn.query(
      `SELECT cc.id, cc.subscriber_id, cc.delivery_status, COALESCE(NULLIF(c.title_ar, ''), c.title, b.title, cc.item_title) AS course_title
         FROM course_completions cc
         LEFT JOIN courses c ON c.id = cc.course_id AND c.tenant_id = cc.tenant_id
         LEFT JOIN bundles b ON b.id = cc.course_id AND b.tenant_id = cc.tenant_id
        WHERE cc.id = ? AND cc.tenant_id = ? AND cc.status = 'active' AND cc.deleted_at IS NULL LIMIT 1 FOR UPDATE`, [req.params.id, req.tenantId]);
    if (!row) { await conn.rollback(); return res.status(404).json({ error: 'الشهادة مش موجودة' }); }
    const by = signerName(req);
    await conn.query(
      `UPDATE course_completions
          SET printed_at = NOW(), printed_by = ?, print_count = print_count + 1,
              delivery_updated_at = IF(delivery_status = 'READY', NOW(), delivery_updated_at),
              delivery_updated_by = IF(delivery_status = 'READY', ?, delivery_updated_by),
              delivery_status = IF(delivery_status = 'READY', 'PRINTED', delivery_status)
        WHERE id = ? AND tenant_id = ?`, [by, by, row.id, req.tenantId]);
    await logClientEvent(conn, {
      tenantId: req.tenantId, subscriberId: row.subscriber_id, action: 'institute_certificate', actor: by,
      label: `اتطبعت شهادة «${row.course_title || 'الكورس'}» (${String(req.body?.mode) === 'form' ? 'على النموذج الجاهز' : 'بالتصميم الكامل'})`,
    });
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[institute-certificates/printed]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

// «مكان الطباعة على النموذج الجاهز … تثبيت بمقاسات معينة»: the measurements (cm from the top of the sheet) are the institute's, saved once
// for every computer — the name, the course, the training hours under it and the code — and every print on the form uses them.
router.get('/api/admin/institute-certificates/layout', ...printers, async (req, res) => {
  try {
    const saved = await getTenantSetting('certificate_form_layout', { tenantId: req.tenantId, fallback: {} });
    res.json({ layout: formLayout(saved || {}), defaults: formLayout({}), saved: Boolean(saved && Object.keys(saved).length) });
  } catch (e) { logger.error('[institute-certificates/layout]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.put('/api/admin/institute-certificates/layout', requireAuth, requireAdminOrStaff, requirePermission('issue_certificates'), async (req, res) => {
  try {
    const body = req.body || {};
    for (const key of ['nameTop', 'courseTop', 'hoursTop', 'codeTop']) {
      const cm = Number(body[key]);
      if (!Number.isFinite(cm) || cm < 3 || cm > 28) return res.status(400).json({ error: 'كل مقاس لازم يكون بين 3 و28 سم من أعلى الورقة', code: 'LAYOUT_RANGE' });
    }
    const layout = formLayout(body);
    await setTenantSetting('certificate_form_layout', layout, { tenantId: req.tenantId });
    res.json({ ok: true, layout });
  } catch (e) { logger.error('[institute-certificates/layout:put]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «زر اسمه إضافة شهادة بيقدر يختار عميل من الموجودة بالبحث ويظهر كورساته ويطبعله شهادة»: what a client holds — the courses (enrolled, seated in a
// Dokki round or paid for) and the tracks — and whether each already has its certificate.
router.get('/api/admin/institute-certificates/client/:subscriberId/items', ...desk, async (req, res) => {
  try {
    const [[client]] = await pool.query(
      'SELECT id, name, name_en, client_code FROM subscribers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL LIMIT 1', [req.params.subscriberId, req.tenantId]);
    if (!client) return res.status(404).json({ error: 'العميل مش موجود' });
    const [courses] = await pool.query(
      `SELECT c.id, COALESCE(NULLIF(c.title_ar, ''), c.title) AS title FROM courses c
         WHERE c.tenant_id = ? AND c.deleted_at IS NULL AND (
           c.id IN (SELECT e.course_id FROM enrollments e WHERE e.tenant_id = c.tenant_id AND e.subscriber_id = ? AND e.status = 'active' AND e.course_id IS NOT NULL)
           OR c.id IN (SELECT r.course_id FROM daqqi_attendees da JOIN daqqi_rounds r ON r.id = da.round_id AND r.tenant_id = da.tenant_id
                        WHERE da.tenant_id = c.tenant_id AND da.subscriber_id = ?)
           OR c.id IN (SELECT p.course_id FROM payments p WHERE p.tenant_id = c.tenant_id AND p.subscriber_id = ? AND p.status = 'paid'
                        AND p.deleted_at IS NULL AND p.course_id IS NOT NULL AND p.bundle_id IS NULL))
         ORDER BY title`, [req.tenantId, client.id, client.id, client.id]);
    const [tracks] = await pool.query(
      `SELECT b.id, b.title FROM bundles b
         WHERE b.tenant_id = ? AND b.deleted_at IS NULL AND (
           b.id IN (SELECT e.bundle_id FROM enrollments e WHERE e.tenant_id = b.tenant_id AND e.subscriber_id = ? AND e.status = 'active' AND e.bundle_id IS NOT NULL)
           OR b.id IN (SELECT p.bundle_id FROM payments p WHERE p.tenant_id = b.tenant_id AND p.subscriber_id = ? AND p.status = 'paid'
                        AND p.deleted_at IS NULL AND p.bundle_id IS NOT NULL))
         ORDER BY b.title`, [req.tenantId, client.id, client.id]);
    const [held] = await pool.query(
      'SELECT id, course_id, certificate_code, status FROM course_completions WHERE tenant_id = ? AND subscriber_id = ? AND deleted_at IS NULL', [req.tenantId, client.id]);
    const heldBy = new Map(held.map(row => [row.course_id, { id: row.id, code: row.certificate_code, status: row.status }]));
    res.json({
      client: { id: client.id, name: client.name || '', nameEn: client.name_en || '', clientCode: client.client_code || null },
      items: [
        ...tracks.map(row => ({ kind: 'track', id: row.id, title: row.title, certificate: heldBy.get(row.id) || null })),
        ...courses.map(row => ({ kind: 'course', id: row.id, title: row.title, certificate: heldBy.get(row.id) || null })),
      ],
    });
  } catch (e) { logger.error('[institute-certificates/items]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Issued by hand: the same function as the hourly sweep, minus its payment rule when the desk says so (force) — the desk answers for it.
router.post('/api/admin/institute-certificates', requireAuth, requireAdminOrStaff, requirePermission('issue_certificates'), async (req, res) => {
  try {
    const subscriberId = String(req.body?.subscriberId || '').trim();
    const courseId = String(req.body?.courseId || '').trim();
    const bundleId = String(req.body?.bundleId || '').trim();
    if (!subscriberId || (!courseId && !bundleId)) return res.status(400).json({ error: 'اختار العميل والكورس أو المسار', code: 'CERT_ITEM_REQUIRED' });
    // A Dokki client's institute certificate comes from the branch's request (tab «شهادات المعهد للدقي»), not from here (15 Nov 2026).
    const [[client]] = await pool.query('SELECT branch_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, req.tenantId]);
    if (client?.branch_id === 'branch-daqqi' && !(await wasRequestedByBranch(pool, { tenantId: req.tenantId, subscriberId, courseId: courseId || bundleId }))) {
      return res.status(409).json({ error: 'عميل الدقي شهادته بتتطلب من فرع الدقي (شهادات المعهد للدقي) — مش من هنا', code: 'DOKKI_CERT_VIA_BRANCH' });
    }
    const force = req.body?.force === true;
    if (force) {
      // 14 Nov 2026, «ازاي في شهادات مرفوعة ومش مدفوع منها أي جزء؟»: the desk may issue short of the 90%, never for a client who paid nothing; and a tenant that
      // wants full payment before any certificate (content «certificates.full_payment_before_issue», off by default) has no forced one at all.
      const content = await getTenantSetting('content', { tenantId: req.tenantId, fallback: {} });
      if (/^(1|true|on|yes)$/i.test(String(content?.['certificates.full_payment_before_issue'] ?? ''))) {
        return res.status(409).json({ error: 'الشهادة بتتطلع بعد السداد بس — العميل لسه مكمّلش الدفع، مينفعش تتضاف بالقوة', code: 'CERT_FULL_PAYMENT_REQUIRED' });
      }
      if (!await hasPaidAnythingFor(pool, { tenantId: req.tenantId, subscriberId, courseId: courseId || null, bundleId: bundleId || null })) {
        return res.status(409).json({ error: 'العميل ده ماتدفعش منه أي مبلغ على الكورس أو المسار — مينفعش تتطلع له شهادة قبل ما يدفع', code: 'CERT_NOTHING_PAID' });
      }
    }
    let result;
    try {
      result = await completeCourse({
        tenantId: req.tenantId, subscriberId, courseId: courseId || bundleId, bundleId: bundleId || null, actor: signerName(req),
        requireFullProgress: false, requireEnrollment: false, sendEmail: false, requirePayment: !force,
        reason: `أضافتها الإدارة يدوياً${force ? ' بدون شرط الدفع' : ''}`,
      });
    } catch (error) {
      if (error.statusCode === 409 && /Paid tenant enrollment is required/.test(error.message)) {
        return res.status(409).json({ error: 'العميل لسه مدفعش 90% من سعرها — تصدرها برضه؟', code: 'PAYMENT_SHORT' });
      }
      throw error;
    }
    const id = result.id;
    if (id) await pool.query('UPDATE course_completions SET deleted_at = NULL, deleted_by = NULL WHERE id = ? AND tenant_id = ?', [id, req.tenantId]);
    await logClientEvent(pool, {
      tenantId: req.tenantId, subscriberId, action: 'institute_certificate', actor: signerName(req),
      label: result.alreadyCompleted ? 'اتفتحت شهادة المعهد الموجودة' : `اتضافت شهادة معهد يدوياً${force ? ' بدون شرط الدفع' : ''}`,
    }).catch(() => {});
    res.json({ ok: true, id, code: result.certificate_code, alreadyHad: Boolean(result.alreadyCompleted) });
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    logger.error('[institute-certificates/add]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// «ترجمة الأسماء الناقصة» (25 Nov 2026): an English name made now for the clients given (or every certificate holder) who have none — AI, else the table.
router.post('/api/admin/certificate-names/auto', requireAuth, requireAdminOrStaff, requirePermission('issue_certificates'), async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.subscriberIds) ? req.body.subscriberIds : null;
    res.json({ ok: true, filled: await fillAutoEnglishNames(pool, { tenantId: req.tenantId, subscriberIds: ids, limit: 200 }) });
  } catch (e) { logger.error('[certificate-names/auto]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «تحديث القائمة»: the hourly sweep, now.
router.post('/api/admin/institute-certificates/sync', requireAuth, requireAdminOrStaff, requirePermission('issue_certificates'), async (req, res) => {
  try {
    // A big backlog outlives the request (45 s on 40,000 payments, answered «timed out» while it went on): after 20 s it is told as running, and goes on.
    let timer;
    const issued = await Promise.race([sweepInstituteCertificates(req.tenantId), new Promise(resolve => { timer = setTimeout(() => resolve(null), 20_000); })]);
    clearTimeout(timer);
    res.json({ ok: true, issued: issued ?? 0, ...(issued === null ? { running: true } : {}) });
  } catch (e) { logger.error('[institute-certificates/sync]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «زر تعديل للاسم او المدة او اي حاجه تخص الشهادة»: a change to THIS certificate. An empty
// field goes back to «as the sources say». The name and the course stay English only, the
// duration too.
// A name or a course name typed here where the client's file, or the course, has none yet is
// theirs too (QA items 10 and 62): kept on this certificate only, every other certificate,
// request and payment screen of the client, and every other student of the course, asked for
// it again. A name the system guessed counts as none. Where the file or the course already has
// one, the change stays this certificate's.
router.put('/api/admin/institute-certificates/:id/edit', requireAuth, requireAdminOrStaff, requirePermission('issue_certificates'), async (req, res) => {
  const field = (key, max) => {
    const text = String(req.body?.[key] ?? '').replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, max) : null;
  };
  const edit = { cert_name_en: field('nameEn', 160), cert_course_en: field('courseEn', 255), cert_duration: field('duration', 80), cert_trainer: field('trainer', 160) };
  for (const [key, label] of [['cert_name_en', 'الاسم'], ['cert_course_en', 'اسم الكورس'], ['cert_duration', 'المدة']]) {
    if (edit[key] && (!isEnglish(edit[key]) && !(key === 'cert_duration' && !/[\u0600-\u06FF]/.test(edit[key])))) {
      return res.status(400).json({ error: `${label} على الشهادة لازم يتكتب بالإنجليزي فقط`, code: 'CERT_ENGLISH_ONLY' });
    }
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[row]] = await conn.query(
      'SELECT id, subscriber_id, course_id FROM course_completions WHERE id = ? AND tenant_id = ? AND status = \'active\' LIMIT 1 FOR UPDATE', [req.params.id, req.tenantId]);
    if (!row) { await conn.rollback(); return res.status(404).json({ error: 'الشهادة مش موجودة' }); }
    const [[client]] = await conn.query('SELECT name_en, name_en_source FROM subscribers WHERE id = ? AND tenant_id = ? LIMIT 1', [row.subscriber_id, req.tenantId]);
    // A name the system made from the Arabic (lib/englishNameAuto.js) is no one's: the one the desk types replaces it.
    const nameForClient = edit.cert_name_en && (!isEnglish(client?.name_en) || client?.name_en_source === 'auto');
    let courseForAll = false;
    if (edit.cert_course_en) {
      for (const table of ['courses', 'bundles']) {
        const [[item]] = await conn.query(`SELECT id, title, title_en FROM ${table} WHERE id = ? AND tenant_id = ? LIMIT 1`, [row.course_id, req.tenantId]);
        if (!item) continue;
        if (!certificateCourse(item)) {
          await conn.query(`UPDATE ${table} SET title_en = ? WHERE id = ? AND tenant_id = ?`, [edit.cert_course_en, item.id, req.tenantId]);
          courseForAll = true;
        }
        break;
      }
    }
    await conn.query(
      'UPDATE course_completions SET cert_name_en=?, cert_course_en=?, cert_duration=?, cert_trainer=? WHERE id=? AND tenant_id=?',
      [edit.cert_name_en, courseForAll ? null : edit.cert_course_en, edit.cert_duration, edit.cert_trainer, row.id, req.tenantId]);
    // The client's file, their certificate requests and this certificate then read the one name (lib/clientEnglishName.js).
    if (nameForClient) await setClientEnglishName(conn, { tenantId: req.tenantId, subscriberId: row.subscriber_id, nameEn: edit.cert_name_en });
    await logClientEvent(conn, {
      tenantId: req.tenantId, subscriberId: row.subscriber_id, action: 'institute_certificate', actor: signerName(req),
      label: 'اتعدّلت بيانات شهادة المعهد قبل الطباعة',
    });
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[institute-certificates/edit]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

// «العنوان والمحافظة», kept before it is shipped: «في الشحن» then asks for nothing (29 Nov 2026).
router.patch('/api/admin/institute-certificates/:id/address', requireAuth, requireAdminOrStaff, requirePermission('issue_certificates'), async (req, res) => {
  try {
    const checked = checkAddress(req.body, dateOnlyInTimeZone());
    if (!checked.ok) return res.status(400).json({ error: checked.error, code: checked.code });
    const [result] = await pool.query("UPDATE course_completions SET shipping_address=?, shipping_governorate=? WHERE id=? AND tenant_id=? AND status='active'",
      [checked.address, checked.governorate, req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'الشهادة مش موجودة' });
    res.json({ ok: true });
  } catch (e) { logger.error('[institute-certificates/address]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.patch('/api/admin/institute-certificates/:id/status', requireAuth, requireAdminOrStaff, requirePermission('issue_certificates'), async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  if (!DELIVERY_STAGES.includes(status)) return res.status(400).json({ error: 'حالة غير معروفة' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[row]] = await conn.query(
      `SELECT cc.id, cc.subscriber_id, cc.delivery_status, cc.shipping_address, cc.shipping_governorate, cc.shipped_at,
              COALESCE(NULLIF(c.title_ar, ''), c.title, cc.item_title) AS course_title
         FROM course_completions cc LEFT JOIN courses c ON c.id = cc.course_id AND c.tenant_id = cc.tenant_id
        WHERE cc.id = ? AND cc.tenant_id = ? AND cc.status = 'active' LIMIT 1 FOR UPDATE`, [req.params.id, req.tenantId]);
    if (!row) { await conn.rollback(); return res.status(404).json({ error: 'الشهادة مش موجودة' }); }
    const sets = ['delivery_status=?', 'delivery_updated_at=NOW()', 'delivery_updated_by=?'];
    const params = [status, signerName(req)];
    // «في الشحن» (25 Nov 2026): as the additional certificates since 439 — the address, the governorate and the day it went to the shipping company, and the
    // certificate is on «شركة الشحن»'s sheet from then (lib/certificateShipping.js).
    let shippedTo = '';
    if (status === 'SHIPPED') {
      const shipping = req.body?.shipping && typeof req.body.shipping === 'object' ? req.body.shipping : {};
      const checked = checkShipping(shipping, { address: row.shipping_address, governorate: row.shipping_governorate, day: row.shipped_at ? dateOnlyInTimeZone(new Date(row.shipped_at)) : null }, dateOnlyInTimeZone());
      if (!checked.ok) { await conn.rollback(); return res.status(400).json({ error: checked.error, code: checked.code }); }
      sets.push('shipping_address=?', 'shipping_governorate=?', 'shipped_at=?', 'delivered_at=NULL');
      params.push(checked.address, checked.governorate, checked.sentOn);
      shippedTo = ` — ${checked.governorate}`;
    }
    if (status === 'DELIVERED' && row.delivery_status !== 'DELIVERED') sets.push('delivered_at=NOW()');
    await conn.query(`UPDATE course_completions SET ${sets.join(', ')} WHERE id=? AND tenant_id=?`, [...params, row.id, req.tenantId]);
    await logClientEvent(conn, {
      tenantId: req.tenantId, subscriberId: row.subscriber_id, action: 'institute_certificate', actor: signerName(req),
      label: `شهادة المعهد «${row.course_title || 'الكورس'}»: ${STAGE_AR[status]}${shippedTo}`,
    });
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[institute-certificates/status]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

module.exports = router;
