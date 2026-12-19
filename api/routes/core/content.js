'use strict';
const { isCollectionJob } = require('../../constants/permissions');

const express = require('express');
const router = express.Router();
const logger = require('../../lib/logger');
const { pool } = require('../../lib/db');
const { DEFAULT_ACCESS_MONTHS, grantCourseSelections, grantCourseEntitlement, revokeCourseEntitlement } = require('../../lib/entitlements');
const { financialRecordMatches, resolveFinancialScope } = require('../../lib/financialScope');
const { logLeadEvent } = require('../../lib/crm');
const { canBookAnyClient } = require('../../lib/bookingAccess');
const { sanitize } = require('../../lib/helpers');
const { DEFAULT_TENANT_ID } = require('../../lib/tenantScope');
const { requireAuth, requireAdminOrStaff, requirePermission, requireAnyPermission } = require('../../middleware/auth');
const { requireClientInScope } = require('../../lib/clientFileScope');

// «تفاصيل الكورس» from the client's row (26 Nov 2026, the owner: «زر تفاصيل الكورس وتعديل سعر الكورس منه خليه مفتوح عن حازم … واي حاجه
// مفتوحه عنده خلي صلاحيتها كامله»): the manager job (Hazem) changes a client's price, currency and course access from the client screens
// he holds (view_subscribers), without the accounts (manage_financial) the owner took away from him. Every other job is unchanged.
const managerWithClientsOr = guard => (req, res, next) => {
  const role = String(req.staffRecord?.role || '').toLowerCase();
  if (role === 'manager' && require('../../constants/permissions').hasPermission(req.staffRecord, 'view_subscribers')) return next();
  return guard(req, res, next);
};
const { requireDeleteRight } = require('../../lib/deleteRights');
const { itemBalances, balanceFor, itemKey, setAgreedPrice, setPriorPaid } = require('../../lib/agreedPrice');
const { moneyOf } = require('../../lib/itemMoney');
const { clientMoney } = require('../../lib/clientMoney');
const { PRIOR_PAID_SQL } = require('../../lib/certificateData');
const { setCertificatePriorPaid } = require('../../lib/certificatePayments');
const { cairoDayStartUtc, isValidDateOnly } = require('../../lib/dates');
const { isCourseManager, removeClientCourse, transferClientCourse, upgradeClientCourse } = require('../../lib/clientCourseActions');
const { actorName } = require('../../lib/clientHistory');
const { changeClientCurrency } = require('../../lib/clientCurrency');
const { getFxSnapshot } = require('../../lib/finance');
const { ensureFreshFx, fxStaleError } = require('../../lib/fxRefresh');
const { uuidv4 } = require('../../lib/id');

// The same row-level rule the money screens use: the managers see everyone,
// a branch manager only their branch, collection and customer service only the
// clients assigned to them.
async function scopedSubscriber(req, subscriberId, tenantId) {
  const [[subscriber]] = await pool.query(
    `SELECT id, name, lead_id, branch_id, assigned_cs_id, assigned_sales_id
       FROM subscribers WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1`,
    [subscriberId, tenantId]);
  if (!subscriber) return { status: 404, error: 'العميل غير موجود' };
  let scope;
  try {
    scope = resolveFinancialScope(req, { allowAssigned: true });
  } catch (error) {
    return { status: error.status || 403, error: 'العميل ده خارج نطاقك' };
  }
  if (!financialRecordMatches(scope, subscriber)) return { status: 403, error: 'العميل ده خارج نطاقك' };
  return { subscriber };
}

// The only non-duplicate responsibility retained from the old content router.
// Manual enrollment is tenant-scoped and atomic; payment-driven enrollment is
// handled by the payment workflow instead.
// GET + PUT /api/admin/subscribers/:id/course-access — how long this one
// customer keeps each of their courses.
//
// The course sets the default length; this is where it is overridden for a
// person: extend someone who asked for more time, shorten one who should not
// still have it, or clear the date to make their copy permanent. Without it
// the duration would be a policy with no exceptions, which is not how the
// institute actually works.
router.get('/api/admin/subscribers/:id/course-access', requireAuth, requireAdminOrStaff, requirePermission('view_subscribers'), requireClientInScope, async (req, res) => {
  try {
    const tenantId = req.tenantId || DEFAULT_TENANT_ID;
    const [rows] = await pool.query(
      `SELECT e.id, e.course_id, e.bundle_id, b.title AS bundle_title,
              e.enrolled_at, e.expiry_date, e.access_type, e.status,
              e.lecture_limit,
              (SELECT COUNT(*) FROM course_lectures cl
                WHERE cl.course_id = e.course_id AND cl.is_published = 1) AS lecture_count,
              (SELECT COALESCE(SUM(cl.duration_seconds), 0) FROM course_lectures cl
                WHERE cl.course_id = e.course_id AND cl.is_published = 1) AS total_seconds,
              (SELECT COUNT(*) FROM lecture_completions lp
                WHERE lp.subscriber_id = e.subscriber_id AND lp.course_id = e.course_id
                  AND (lp.progress_pct >= 90 OR lp.completed_at IS NOT NULL)) AS watched_count,
              c.price_egp,
              c.title, c.title_ar, c.access_months
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id AND c.tenant_id = e.tenant_id
         LEFT JOIN bundles b ON b.id = e.bundle_id AND b.tenant_id = e.tenant_id
        WHERE e.subscriber_id = ? AND e.tenant_id = ? AND c.deleted_at IS NULL AND e.status <> 'removed'
        ORDER BY e.enrolled_at DESC`,
      [req.params.id, tenantId]);
    // The money for what they bought — the course, or the track it came in —
    // by the same balance every screen shows (lib/agreedPrice.js). It summed
    // payments on the course alone, so a course bought in a track read paid 0,
    // and compared an EGP total with a price in the payment's own currency.
    const balances = await itemBalances(pool, { tenantId, subscriberId: req.params.id });
    res.json(rows.map(r => {
      const item = itemKey({ courseId: r.course_id, bundleId: r.bundle_id });
      const money = balanceFor(balances, item) || { currency: 'EGP', expected: Number(r.price_egp) || 0, paid: 0, priorPaid: 0, remaining: Number(r.price_egp) || 0 };
      return {
      enrollmentId: r.id,
      courseId: r.course_id,
      title: r.title_ar || r.title,
      enrolledAt: r.enrolled_at,
      expiresAt: r.expiry_date,
      courseDefaultMonths: Number(r.access_months) > 0 ? r.access_months : DEFAULT_ACCESS_MONTHS,
      accessType: r.access_type,
      item: money.item || item, // a course inside a track the client holds is the track's line (lib/agreedPrice.js balanceFor)
      itemTitle: r.bundle_id ? (r.bundle_title || r.title_ar || r.title) : (r.title_ar || r.title),
      currency: money.currency,
      expected: money.expected,
      paid: money.paid,
      priorPaid: money.priorPaid,
      remaining: money.remaining,
      lectureCount: Number(r.lecture_count) || 0,
      watchedCount: Number(r.watched_count) || 0,
      totalMinutes: Math.round((Number(r.total_seconds) || 0) / 60),
      lectureLimit: r.access_type === 'limited' ? (Number(r.lecture_limit) || 0) : null,
      status: r.status,
      };
    }));
  } catch (e) { logger.error("[course-access]", e.message); res.status(500).json({ error: "Internal server error" }); }
});

// manage_courses means "author the catalogue", and only the online manager
// holds it. Changing how many videos one customer may watch is not authoring
// anything — it is the access that customer paid for, so it belongs with the
// money. The unified client page already showed these buttons to the
// collection manager, who then got «Permission denied: manage_courses»:
// the screen offered an action the server refused.
// «زر صلاحية الكورسات وتفاصيل الكورسات مينفعش يظهر للتحصيل ابدا … تغيير سعر
// الكورس بيتم من الحسابات او الادارة فقط». By role, not by grid: two collection
// officers hold manage_financial, which these routes ask for.
const refuseCollection = (req, res, message) => {
  if (!req.isSuperAdmin && isCollectionJob(req.staffRecord?.role)) {
    res.status(403).json({ error: message, code: 'COLLECTION_NOT_ALLOWED' });
    return true;
  }
  return false;
};

router.put('/api/admin/subscribers/:id/course-access/:enrollmentId', requireAuth, requireAdminOrStaff, managerWithClientsOr(requireAnyPermission('manage_financial', 'confirm_transfers')), async (req, res) => {
  if (refuseCollection(req, res, 'صلاحية الكورسات مش من شغل التحصيل')) return;
  try {
    const tenantId = req.tenantId || DEFAULT_TENANT_ID;
    const { expiresAt, addMonths, lectureLimit, fullAccess, enrolledAt } = req.body || {};
    const scoped = await scopedSubscriber(req, req.params.id, tenantId);
    if (!scoped.subscriber) return res.status(scoped.status).json({ error: scoped.error });
    const [[enrolment]] = await pool.query(
      'SELECT id, course_id, expiry_date FROM enrollments WHERE id=? AND subscriber_id=? AND tenant_id=? LIMIT 1',
      [req.params.enrollmentId, req.params.id, tenantId]);
    if (!enrolment) return res.status(404).json({ error: 'التسجيل غير موجود' });

    // How many lectures they may watch, or all of them. A decision the desk
    // makes and signs — the payment path only ever raises it, this may lower it.
    if (fullAccess === true || lectureLimit !== undefined) {
      const full = fullAccess === true || lectureLimit === null;
      const limit = full ? null : Math.round(Number(lectureLimit));
      if (!full && !(limit >= 1)) return res.status(400).json({ error: 'عدد المحاضرات لازم يكون 1 أو أكتر' });
      await pool.query(
        "UPDATE enrollments SET access_type=?, lecture_limit=?, updated_at=NOW() WHERE id=? AND tenant_id=?",
        [full ? 'full' : 'limited', limit, enrolment.id, tenantId]);
      await pool.query(
        `INSERT INTO entitlement_events
         (id,tenant_id,enrollment_id,subscriber_id,course_id,event_type,source,actor,meta_json)
         VALUES (?,?,?,?,?,'granted','desk_edit',?,?)`,
        [uuidv4(), tenantId, enrolment.id, req.params.id, enrolment.course_id,
          req.staffRecord?.id || req.user?.email || null,
          JSON.stringify({ accessType: full ? 'full' : 'limited', lectureLimit: limit })]);
      return res.json({ ok: true });
    }

    // When they subscribed — a Cairo day, stored as its start.
    if (enrolledAt !== undefined) {
      if (!isValidDateOnly(enrolledAt)) return res.status(400).json({ error: 'تاريخ غير صالح' });
      await pool.query('UPDATE enrollments SET enrolled_at=?, updated_at=NOW() WHERE id=? AND tenant_id=?',
        [cairoDayStartUtc(enrolledAt), enrolment.id, tenantId]);
      return res.json({ ok: true });
    }

    // Three ways to say it, because all three are things staff actually ask
    // for: add months to whatever is there, set an exact date, or clear it.
    if (Number(addMonths)) {
      const months = Math.trunc(Number(addMonths));
      await pool.query(
        `UPDATE enrollments SET expiry_date = DATE_ADD(COALESCE(expiry_date, NOW()), INTERVAL ? MONTH)
          WHERE id=? AND tenant_id=?`, [months, enrolment.id, tenantId]);
    } else if (expiresAt === null || expiresAt === '') {
      await pool.query('UPDATE enrollments SET expiry_date = NULL WHERE id=? AND tenant_id=?', [enrolment.id, tenantId]);
    } else if (expiresAt) {
      const parsed = new Date(expiresAt);
      // A date box takes a six-digit year: «20266» parsed, and its ISO form
      // («+020266-…») reached the database as a 500 three times on 5–6 Oct.
      const year = parsed.getUTCFullYear();
      if (!Number.isFinite(parsed.getTime()) || year < 2000 || year > 2100) {
        return res.status(400).json({ error: 'تاريخ غير صالح — راجع السنة' });
      }
      await pool.query('UPDATE enrollments SET expiry_date = ? WHERE id=? AND tenant_id=?',
        [parsed.toISOString().slice(0, 19).replace('T', ' '), enrolment.id, tenantId]);
    } else {
      return res.status(400).json({ error: 'حدد تاريخ أو عدد شهور' });
    }

    const [[updated]] = await pool.query(
      'SELECT expiry_date FROM enrollments WHERE id=? AND tenant_id=?', [enrolment.id, tenantId]);
    res.json({ ok: true, expiresAt: updated?.expiry_date ?? null });
  } catch (e) { logger.error("[course-access-update]", e.message); res.status(500).json({ error: "Internal server error" }); }
});

// GET /api/admin/clients/:id/money — what the client owes and has paid, for every item (lib/clientMoney.js): the courses and tracks they hold, each certificate and
// the extras, with the catalogue price, the agreed price and where it came from, paid, paid before the system and what is left. The client's page, the payment
// dialog and the lists all read this one answer. Never cached: a screen that opened an hour ago must not be told an hour-old price.
router.get('/api/admin/clients/:id/money', requireAuth, requireAdminOrStaff, requirePermission('manage_payments'), async (req, res) => {
  try {
    const tenantId = req.tenantId || DEFAULT_TENANT_ID;
    // Customer service and the Dokki desk book any client (lib/bookingAccess.js): they read what that client owes before they take a payment.
    if (!canBookAnyClient(req)) {
      const scoped = await scopedSubscriber(req, req.params.id, tenantId);
      if (!scoped.subscriber) return res.status(scoped.status).json({ error: scoped.error });
    }
    const money = await clientMoney(pool, { tenantId, subscriberId: req.params.id });
    if (!money) return res.status(404).json({ error: 'العميل غير موجود' });
    res.set('Cache-Control', 'no-store');
    res.json(money);
  } catch (e) { logger.error('[client-money]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// PUT /api/admin/subscribers/:id/item-money — the total price of one item they
// bought (a course, or 'bundle:<id>'), and «مدفوع قبل السيستم». The price is
// written on every payment for it and on the client (lib/agreedPrice.js), so
// the online table, the payment dialog, the receipt and the collections list
// all read the new number.
router.put('/api/admin/subscribers/:id/item-money', requireAuth, requireAdminOrStaff, managerWithClientsOr(requirePermission('manage_financial')), async (req, res) => {
  if (refuseCollection(req, res, 'سعر الكورس بيتغير من الحسابات أو الإدارة بس')) return;
  const conn = await pool.getConnection();
  try {
    const tenantId = req.tenantId || DEFAULT_TENANT_ID;
    const item = String(req.body?.item || '').trim();
    if (!item) return res.status(400).json({ error: 'حدد الكورس' });
    const scoped = await scopedSubscriber(req, req.params.id, tenantId);
    if (!scoped.subscriber) return res.status(scoped.status).json({ error: scoped.error });
    // A certificate's own (1 Dec 2026, «cert:<request>»): the same gate, the request's one writer. Its price is the certificates' desk's.
    const certificateId = item.startsWith('cert:') ? item.slice(5) : null;
    if (certificateId) {
      const [[request]] = await pool.query(
        `SELECT cr.id, ${PRIOR_PAID_SQL} AS prior FROM certificate_requests cr WHERE cr.id=? AND cr.subscriber_id=? AND cr.tenant_id=? LIMIT 1`, [certificateId, req.params.id, tenantId]);
      if (!request) return res.status(404).json({ error: 'طلب الشهادة مش موجود' });
      if (req.body?.priorPaid === undefined) return res.status(400).json({ error: 'اكتب المدفوع قبل السيستم' });
      const added = Math.round((Number(req.body.priorPaid) || 0) - Number(request.prior));
      const [recent] = added > 0 && req.body?.confirmNotRecorded !== true ? await pool.query(
        `SELECT id FROM payments WHERE tenant_id=? AND certificate_request_id=? AND deleted_at IS NULL AND status IN ('paid','pending') AND ROUND(amount)=?
            AND created_at >= NOW() - INTERVAL 2 DAY LIMIT 1`, [tenantId, certificateId, added]) : [[]];
      if (recent.length) {
        return res.status(409).json({
          error: `الـ${added.toLocaleString('en-US')} دي متسجلة دفعة على الشهادة من قريب. «مدفوع قبل السيستم» للفلوس اللي اتدفعت قبل ما نسجّل دفعاتها هنا بس — لو اتكتبت تاني هتتحسب مرتين.`,
          code: 'PRIOR_PAID_LOOKS_RECORDED',
        });
      }
      await conn.beginTransaction();
      const result = await setCertificatePriorPaid(conn, { tenantId, requestId: certificateId, amount: req.body.priorPaid, actor: actorName(req) });
      await conn.commit();
      return res.json({ ok: true, item, paid: result.paid, priorPaid: Number(req.body.priorPaid), status: result.status });
    }
    const bundleId = item.startsWith('bundle:') ? item.slice(7) : null;
    const courseId = bundleId ? null : item;
    // «مدفوع قبل السيستم» is money that was never recorded here. On 7 Oct a 700
    // was recorded as a payment and, 25 seconds later, typed in again as paid
    // before the system: the course read 1,400 paid of 2,800 where 700 was. An
    // amount added here that matches what was recorded on the course in the
    // last two days is asked about first.
    if (req.body?.priorPaid !== undefined && req.body?.confirmNotRecorded !== true) {
      const held = await moneyOf(pool, { tenantId, subscriberId: req.params.id });
      const added = Math.round((Number(req.body.priorPaid) || 0) - (Number(held.priorPaid[item]) || 0));
      if (added > 0) {
        const [recent] = await pool.query(
          `SELECT amount FROM payments
            WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status='paid' AND amount > 0
              AND ${bundleId ? 'bundle_id=?' : 'course_id=? AND bundle_id IS NULL'}
              AND created_at >= NOW() - INTERVAL 2 DAY`,
          [tenantId, req.params.id, bundleId || courseId]);
        const amounts = recent.map(row => Math.round(Number(row.amount) || 0));
        const sum = amounts.reduce((total, amount) => total + amount, 0);
        if (amounts.includes(added) || (amounts.length > 1 && sum === added)) {
          return res.status(409).json({
            error: `الـ${added.toLocaleString('en-US')} دي متسجلة دفعة على السيستم من قريب. «مدفوع قبل السيستم» للفلوس اللي اتدفعت قبل ما نسجّل دفعاتها هنا بس — لو اتكتبت تاني هتتحسب مرتين.`,
            code: 'PRIOR_PAID_LOOKS_RECORDED',
          });
        }
      }
    }
    await conn.beginTransaction();
    if (req.body?.expected !== undefined) {
      // The price is in the item's own currency; the change goes to the client's history (who, old price, new price).
      const line = balanceFor(await itemBalances(conn, { tenantId, subscriberId: req.params.id }), item);
      await setAgreedPrice(conn, {
        tenantId, subscriberId: req.params.id, courseId, bundleId, price: req.body.expected, actor: actorName(req), explicit: true, currency: line?.currency || 'EGP',
      });
    }
    if (req.body?.priorPaid !== undefined) {
      await setPriorPaid(conn, { tenantId, subscriberId: req.params.id, courseId, bundleId, amount: req.body.priorPaid });
    }
    await conn.commit();
    const balances = await itemBalances(pool, { tenantId, subscriberId: req.params.id });
    res.json({ ok: true, ...(balanceFor(balances, item) || {}) });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[item-money]', e.message);
    res.status(e?.statusCode || 500).json({ error: e?.statusCode ? e.message : 'Internal server error' });
  } finally { conn.release(); }
});

// POST /api/admin/subscribers/:id/currency — move an online client to جنيه، ريال or دولار and, with `convert`, turn
// their agreed prices and «مدفوع قبل السيستم» into it at the system's rate (lib/clientCurrency.js). `dryRun` answers
// with what would change and writes nothing, for the panel to ask before it does. Money, so item-money's gate.
router.post('/api/admin/subscribers/:id/currency', requireAuth, requireAdminOrStaff, managerWithClientsOr(requirePermission('manage_financial')), async (req, res) => {
  if (refuseCollection(req, res, 'عملة العميل بتتغير من الحسابات أو الإدارة بس')) return;
  const tenantId = req.tenantId || DEFAULT_TENANT_ID;
  const scoped = await scopedSubscriber(req, req.params.id, tenantId).catch(() => ({ status: 500, error: 'Internal server error' }));
  if (!scoped.subscriber) return res.status(scoped.status).json({ error: scoped.error });
  const conn = await pool.getConnection();
  try {
    const convert = req.body?.convert !== false;
    // The rate of each foreign currency involved must be usable — configured and not older than FX_MAX_AGE_HOURS, as for
    // a payment (lib/fxRefresh.js); one gone stale is fetched afresh first. Converting a client's money by a guess
    // or by an old rate is refused, not done quietly.
    const rates = convert ? async currencies => {
      let snapshot = null;
      for (const currency of currencies.filter(code => code !== 'EGP')) {
        const fresh = await ensureFreshFx(tenantId, currency);
        if (!fresh.usable) throw fxStaleError(currency, fresh.snapshot);
        snapshot = fresh.snapshot;
      }
      return (snapshot || await getFxSnapshot(tenantId)).rates;
    } : null;
    await conn.beginTransaction();
    const result = await changeClientCurrency(conn, {
      tenantId, subscriberId: req.params.id, currency: req.body?.currency, convert, dryRun: req.body?.dryRun === true, rates, actor: actorName(req),
    });
    if (req.body?.dryRun === true) await conn.rollback(); else await conn.commit();
    res.json({ ok: true, dryRun: req.body?.dryRun === true, ...result });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[client-currency]', e.message);
    res.status(e?.statusCode || 500).json({ error: e?.statusCode ? e.message : 'Internal server error', ...(e?.code ? { code: e.code } : {}) });
  } finally { conn.release(); }
});

// «التقسيط يقفل بتحديد من التحصيل أو خدمة العملاء» — closing a course on a
// client who stopped paying, and opening it again.
//
// Instalment access is already proportional: paying a third of the price opens
// a third of the lectures. What had no way back was the other direction — a
// client who stops paying keeps whatever they had reached, and no screen took
// it away. revokeCourseEntitlement and grantCourseEntitlement sat in the
// library with no route and no button between them.
//
// manage_subscribers is the gate because collection and customer service are
// the two desks that find out a client has stopped paying, and they are the
// two roles that hold it — manage_financial, which the buttons above use,
// excludes customer service.
//
// Deliberately a decision somebody makes and signs, not a nightly job: an
// overdue instalment is a phone call before it is a lock. And it is not final —
// the next instalment recorded against the course grants it again through the
// ordinary payment path, which is the right answer when non-payment was the
// reason it closed.
router.post('/api/admin/subscribers/:id/course-access', requireAuth, requireAdminOrStaff, requirePermission('grant_course_access'), async (req, res) => {
  // Collection used to be one of the two desks this was for; the owner took
  // course access off collection altogether (28 Sep).
  if (refuseCollection(req, res, 'قفل وفتح الكورسات مش من شغل التحصيل')) return;
  try {
    const tenantId = req.tenantId || DEFAULT_TENANT_ID;
    const courseId = String(req.body?.courseId || '').trim();
    const action = String(req.body?.action || '').trim().toLowerCase();
    const reason = sanitize(String(req.body?.reason || ''), 300).trim();
    if (!courseId) return res.status(400).json({ error: 'حدد الكورس' });
    if (action !== 'close' && action !== 'open') {
      return res.status(400).json({ error: 'الإجراء لازم يكون قفل أو فتح' });
    }
    if (action === 'close' && !reason) {
      return res.status(400).json({ error: 'اكتب سبب قفل الكورس — بيتسجل في ملف العميل' });
    }

    const [[subscriber]] = await pool.query(
      `SELECT id, name, lead_id, branch_id, assigned_cs_id, assigned_sales_id
         FROM subscribers WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1`,
      [req.params.id, tenantId]);
    if (!subscriber) return res.status(404).json({ error: 'العميل غير موجود' });

    // The same row-level rule the money screens use: the managers see everyone,
    // a branch manager only their branch, collection and customer service only
    // the clients assigned to them. Without it manage_subscribers would let any
    // of them close a course for a client who is not theirs.
    let scope;
    try {
      scope = resolveFinancialScope(req, { allowAssigned: true });
    } catch (error) {
      return res.status(error.status || 403).json({ error: 'العميل ده خارج نطاقك', code: error.code || 'OUT_OF_SCOPE' });
    }
    if (!financialRecordMatches(scope, subscriber)) {
      return res.status(403).json({ error: 'العميل ده خارج نطاقك', code: 'OUT_OF_SCOPE' });
    }

    const [[enrolment]] = await pool.query(
      `SELECT id, status, access_type, lecture_limit FROM enrollments
        WHERE tenant_id=? AND subscriber_id=? AND course_id=? LIMIT 1`,
      [tenantId, subscriber.id, courseId]);
    if (!enrolment) return res.status(404).json({ error: 'العميل مش مشترك في الكورس ده' });

    const actor = req.staffRecord?.id || req.user?.id || null;
    const actorName = req.staffRecord?.name || req.user?.name || '';
    let result;
    if (action === 'close') {
      result = await revokeCourseEntitlement({
        tenantId, subscriberId: subscriber.id, courseId,
        source: 'desk_hold', actor, reason,
      });
    } else {
      // Give back exactly what was taken. The access type and lecture count are
      // named explicitly so the proportional arithmetic does not recompute a
      // smaller number — lectures published since they paid would otherwise
      // shrink the share they had already been given.
      const limited = enrolment.access_type === 'limited';
      result = await grantCourseEntitlement({
        tenantId, subscriberId: subscriber.id, courseId,
        accessType: limited ? 'limited' : 'full',
        lectureLimit: limited ? (Number(enrolment.lecture_limit) || 1) : null,
        branchId: subscriber.branch_id || null,
        source: 'desk_release', actor,
      });
    }

    // entitlement_events already holds the machine record. This is the human
    // one: collection works out of the client's timeline, and a course that
    // went quiet has to say there who closed it and what for.
    if (subscriber.lead_id) {
      await logLeadEvent(
        subscriber.lead_id,
        action === 'close' ? 'course_access_closed' : 'course_access_opened',
        action === 'close'
          ? `تم قفل الوصول للكورس — ${reason}`
          : `تم فتح الوصول للكورس مرة تانية${reason ? ` — ${reason}` : ''}`,
        { courseId, actor, actorName, reason: reason || null },
        tenantId);
    }

    res.json({
      ok: true,
      action,
      changed: !!result?.changed,
      status: action === 'close' ? 'revoked' : 'active',
    });
  } catch (e) {
    logger.error('[course-access-state]', e.message);
    res.status(e?.statusCode || 500).json({ error: e?.statusCode ? e.message : 'Internal server error' });
  }
});

// «خلي في امكانيه للمديرين بمسح كورس عميل كورس لعميل مش العميل كله» and
// «تحويل لكورس محدد عند العميل» — lib/clientCourseActions.js. The reason is
// required on a deletion for the same reason as on a lock: it is what the
// client's history will say.
const courseActionRoute = (action, run) => async (req, res) => {
  const role = String(req.staffRecord?.role || '').toLowerCase();
  // An upgrade is part of taking a payment, and whoever records payments makes
  // it (manage_payments, on the route); deleting and moving are the managers'.
  if (action !== 'upgrade' && !isCourseManager(req) && !(action === 'transfer' && role === 'accountant')) {
    return res.status(403).json({ error: action === 'remove' ? 'مسح كورس من عميل للمديرين بس' : 'تحويل الكورس للمديرين والحسابات بس', code: 'MANAGERS_ONLY' });
  }
  const tenantId = req.tenantId || DEFAULT_TENANT_ID;
  const reason = sanitize(String(req.body?.reason || ''), 300).trim();
  if (action === 'remove' && !reason) return res.status(400).json({ error: 'اكتب سبب مسح الكورس — بيتسجل في ملف العميل' });
  const scoped = await scopedSubscriber(req, req.params.id, tenantId).catch(() => ({ status: 500, error: 'Internal server error' }));
  if (!scoped.subscriber) return res.status(scoped.status).json({ error: scoped.error });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const body = req.body || {};
    const result = await run(conn, { tenantId, subscriber: scoped.subscriber, reason, actor: actorName(req), body });
    await conn.commit();
    res.json({ ok: true, ...result });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error(`[course-${action}]`, e.message);
    res.status(e?.statusCode || 500).json({ error: e?.statusCode ? e.message : 'Internal server error' });
  } finally { conn.release(); }
};

// «مسح كورس من عميل» is a deletion, so it is the managers' AND the owner's
// list's: «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
router.post('/api/admin/subscribers/:id/course-remove', requireAuth, requireAdminOrStaff, requirePermission('manage_subscribers'), requireDeleteRight,
  courseActionRoute('remove', (conn, args) => removeClientCourse(conn, { ...args, item: args.body.item })));

router.post('/api/admin/subscribers/:id/course-transfer', requireAuth, requireAdminOrStaff, requirePermission('manage_subscribers'),
  courseActionRoute('transfer', (conn, args) => transferClientCourse(conn, {
    ...args, item: args.body.item, toItem: args.body.toItem, price: args.body.price ?? null,
  })));

// «عند حجز او دفع … تكمله يعني العميل يحول الكورس الصغير لمسار»: the booking
// dialog calls this, then records the payment on the track.
router.post('/api/admin/subscribers/:id/course-upgrade', requireAuth, requireAdminOrStaff, requirePermission('manage_payments'),
  courseActionRoute('upgrade', (conn, args) => upgradeClientCourse(conn, {
    ...args, item: args.body.item, toItem: args.body.toItem, price: args.body.price ?? null,
  })));

// Same permission, same reason: enrolling a customer and setting their video
// count is a client action, not a catalogue one.
router.post('/api/admin/enrollments', requireAuth, requireAdminOrStaff, requirePermission('manage_financial'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const tenantId = req.tenantId || req.user?.tenant_id || 'tenant-default';
    const { subscriber_id, course_id, bundle_id, access_level, lecture_limit } = req.body || {};
    if (!subscriber_id || (!course_id && !bundle_id) || (course_id && bundle_id)) {
      return res.status(400).json({ error: 'subscriber_id and exactly one of course_id or bundle_id required' });
    }
    await conn.beginTransaction();
    transactionStarted = true;
    const result = await grantCourseSelections({
      tenantId,
      subscriberId: subscriber_id,
      selections: [{
        courseId: bundle_id ? `bundle:${bundle_id}` : course_id,
        accessType: access_level,
        lectureLimit: lecture_limit,
      }],
      source: 'manual_enrollment',
      actor: req.user?.email || req.staffRecord?.name || 'admin',
    }, conn);
    if (!result.courseIds.length) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Course or bundle has no available courses' });
    }
    await conn.commit();
    transactionStarted = false;
    res.json({ ok: true, enrolledCourseIds: result.courseIds });
  } catch (error) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[admin-enrollment]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

module.exports = router;
