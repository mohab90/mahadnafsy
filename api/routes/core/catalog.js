'use strict';
const { paymentEgpSql } = require('../../lib/paymentEgp');
const logger = require('../../lib/logger');
const { announceLiveStream, noticeOptions } = require('../../lib/liveStreams');
const { onConsultationCompleted } = require('../../lib/consultationCompletion');
const crypto   = require('crypto');
const express  = require('express');
const router   = express.Router();
const { uuidv4 } = require('../../lib/id');

const { pool, cacheInvalidate } = require('../../lib/db');
const { syncOnlineTiersFromColumns } = require('../../lib/priceTiers');
const { mailer, sendEmail, htmlEmail } = require('../../lib/email');
const { sendWhatsApp } = require('../../lib/whatsapp');
const { tryJson, sanitize, parseLimit, parseOffset, validate } = require('../../lib/helpers');
const { COURSE_COLS, mapCourse, mapBundle, mapTherapist, getNextClientCode, mapQuiz, LIVE_STREAM_COLS, mapLiveStream } = require('../../lib/mappers');
const { createNotification } = require('../../lib/notification');
const { logPaymentAudit, logFinancialAudit, postJournalEntry, _paymentAccountCode, _expenseAccountCode, toEgp } = require('../../lib/finance');
const { assertWritable } = require('../../lib/periodLock');
const { logLeadEvent } = require('../../lib/crm');
const { reconvertLeadOfRestoredClient, reopenLeadOfArchivedClient } = require('../../lib/leadState');
const { actorName, logClientEvent } = require('../../lib/clientHistory');
const { removePayment } = require('../../lib/paymentRemoval');
const { signerName } = require('../../lib/staffNames');
const { requireDeleteRight, canDeleteMoneyRecords } = require('../../lib/deleteRights');
const { MAX_CUSTOMER_DEVICES, clearCustomerDevices, listCustomerDevices } = require('../../lib/customerDevices');
const { enqueueEmailSequence } = require('../../lib/emailSequence');
const { ADMIN_EMAILS, ADMIN_UIDS, requireAuth, requireAdmin, requireSuperAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission } = require('../../middleware/auth');
const { requireClientInScope } = require('../../lib/clientFileScope');
const { paymobLimiter, whatsappSendLimiter, publicLimiter, contactLimiter } = require('../../middleware/rateLimits');
const { safeDateOnly } = require('../../lib/dates');
const { isString, validateBody } = require('../../middleware/validate');
const { textValue, numberValue, urlValue, sendFieldError } = require('../../lib/inputFields');
const { integrationStatus, createMeeting, deleteMeeting } = require('../../lib/meetingProvider');
const { getNextSalesRep } = require('../../lib/leadAssignment');
const { branchIdForBranch } = require('../../lib/branches');
const { normalizeQuizDefinition } = require('../../lib/quizValidation');
const { phoneIdentityClause } = require('../../lib/leadMatching');
const { certificateImpact, deleteCatalogItem } = require('../../lib/catalogItemDelete');
const { anonymizeSubscriber } = require('../../lib/privacyService');
const { closeClientPlans } = require('../../lib/planFollowsMoney');
const { writeAuditEvent } = require('../../lib/auditTrail');

// ── Initialize extra tables on startup ───────────────────────────────────────
// ── Initialize extra tables on startup ───────────────────────────────────────
// Schema for core/catalog tables is owned by numbered migrations.


// Archiving a customer disables their sign-in account, and restoring re-enables
// it. Both need the same rule for "which account is this customer's", and
// getting it wrong in either direction is a live fault:
//
//   - Matching on email alone left every customer who signed up with a
//     WhatsApp number holding an active account after being archived.
//   - Matching on role='user' alone missed the 17 customer accounts stored as
//     role='client'.
//   - Matching too widely would disable a colleague: 4 accounts linked to a
//     subscriber record are staff, and archiving someone's customer record
//     must never take away their staff sign-in.
//
// So: the account this subscriber is actually linked to (by uid, or by email
// when there is one), carrying a customer role, and never one that also exists
// in the staff table.
const CUSTOMER_ROLES = ['user', 'client', 'student'];

function customerAccountMatch(sub) {
  const email = sub.email ? String(sub.email).toLowerCase().trim() : null;
  const arms = [];
  const params = [];
  if (email) { arms.push('LOWER(TRIM(u.email))=?'); params.push(email); }
  if (sub.firebase_uid) { arms.push('u.id=?'); params.push(sub.firebase_uid); }
  if (!arms.length) return null;
  // The tenant predicate is deliberately left to the caller and written out in
  // each query, so `u.tenant_id=?` appears in the statement itself. Folded in
  // here it was invisible to the tenant-scope scanner, which then read both
  // UPDATEs as unscoped writes to `users`.
  return {
    sql: `u.role IN (${CUSTOMER_ROLES.map(() => '?').join(',')})
            AND (${arms.join(' OR ')})
            AND NOT EXISTS (
              SELECT 1 FROM staff st
               WHERE st.tenant_id=u.tenant_id
                 AND (st.firebase_uid=u.id OR LOWER(TRIM(st.email))=LOWER(TRIM(u.email))))`,
    params: (tenantId) => [tenantId, ...CUSTOMER_ROLES, ...params],
  };
}

// ── DELETE endpoints for basic entities ───────────────────────────────────────
// Preserve payments, orders, enrollments and audit history. "Delete" is an archive/deactivation operation; legal erasure remains a separate workflow.
async function archiveSubscriber(conn, req, sub) {
  await conn.query(
    'UPDATE subscribers SET is_active=0, deleted_at=NOW(), updated_at=NOW() WHERE id=? AND tenant_id=?',
    [sub.id, req.tenantId]
  );
  await reopenLeadOfArchivedClient({ tenantId: req.tenantId, subscriberId: sub.id, actor: req.user?.email || null, db: conn });
  // «اي حاجة تروح الارشيف لازم تحدد مين الموظف اللي عمل كدا»: the archive says who put the client there, in their history and in the archive list.
  await logClientEvent(conn, { tenantId: req.tenantId, subscriberId: sub.id, action: 'archived', label: 'أرشفة العميل', actor: actorName(req) });

  const account = customerAccountMatch(sub);
  if (account) {
    await conn.query(
      `UPDATE users u SET u.is_active=0 WHERE u.tenant_id=? AND ${account.sql}`,
      account.params(req.tenantId)
    );
  }
}

/**
 * POST /api/admin/subscribers/:id/remove  { scope: 'payments' | 'client', reason }
 *
 * 9 Dec 2026, the owner: «الحذف يسألني هحذف العميل كله ولا الدفعات بس». One transaction, all or nothing:
 *   payments   every payment of the client is taken out (voided, lib/paymentRemoval.js) and the client stays;
 *   client     the same, and then the client is archived (the delete the client file always had).
 * A payment that cannot be taken out (a refund on it, a closed month, a payroll that holds its commission) stops the whole removal and says which one and why — nothing is half done.
 * The client is the delete list's to remove (requireDeleteRight) and the money the owner's and the admin's (canDeleteMoneyRecords), as everywhere else.
 */
router.post('/api/admin/subscribers/:id/remove', requireAuth, requireAdminOrStaff, requirePermission('delete_subscribers'), requireDeleteRight, async (req, res) => {
  const scope = String(req.body?.scope || '');
  if (scope !== 'payments' && scope !== 'client') return res.status(400).json({ error: 'اختار هتحذف العميل كله ولا الدفعات بس', code: 'SCOPE_REQUIRED' });
  const reason = String(req.body?.reason || '').replace(/\s+/g, ' ').trim();
  if (!reason) return res.status(400).json({ error: 'اكتب سبب الحذف', code: 'REASON_REQUIRED' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[sub]] = await conn.query('SELECT id, email, phone, firebase_uid, deleted_at FROM subscribers WHERE id=? AND tenant_id=? FOR UPDATE', [req.params.id, req.tenantId]);
    if (!sub) { await conn.rollback(); return res.status(404).json({ error: 'العميل مش موجود', code: 'NOT_FOUND' }); }
    const [payments] = await conn.query(
      "SELECT id, amount, currency, DATE_FORMAT(date, '%Y-%m-%d') AS day FROM payments WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL ORDER BY date DESC, created_at DESC", [req.tenantId, sub.id]);
    if (payments.length && !(await canDeleteMoneyRecords(req))) { await conn.rollback(); return res.status(403).json({ error: 'مسح الدفعات للمالك والأدمن بس', code: 'MONEY_DELETE_ADMIN_ONLY' }); }
    for (const payment of payments) {
      try {
        await removePayment(conn, { tenantId: req.tenantId, paymentId: payment.id, actor: signerName(req), actorEmail: req.user?.email, reason });
      } catch (error) {
        const status = error?.statusCode || error?.status;
        const what = `دفعة ${Number(payment.amount)} ${payment.currency || 'EGP'} بتاريخ ${payment.day}`;
        await conn.rollback().catch(() => {});
        if (status && status < 500) return res.status(status).json({ error: `${what}: ${error.message} — ولا حاجة اتمسحت`, code: error.code || 'REMOVAL_REFUSED', paymentId: payment.id });
        logger.error('[remove-subscriber payment]', error);
        return res.status(500).json({ error: `تعذّر مسح ${what} — ولا حاجة اتمسحت`, code: 'REMOVAL_FAILED', paymentId: payment.id, detail: String(error?.message || '').slice(0, 200) });
      }
    }
    let archived = false;
    if (scope === 'client' && !sub.deleted_at) { await archiveSubscriber(conn, req, sub); archived = true; }
    else if (payments.length) await logClientEvent(conn, { tenantId: req.tenantId, subscriberId: sub.id, action: 'payments_removed', label: `مسح كل الدفعات (${payments.length}) — ${reason}`.slice(0, 200), actor: actorName(req) });
    await conn.commit();
    logger.info(`[remove-subscriber] scope=${scope} id=${sub.id} payments=${payments.length} tenant=${req.tenantId}`);
    res.json({ ok: true, scope, removedPayments: payments.length, archived });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[remove-subscriber]', e); res.status(500).json({ error: 'تعذّر الحذف — ولا حاجة اتمسحت', code: 'REMOVAL_FAILED', detail: String(e?.message || '').slice(0, 200) });
  } finally { conn.release(); }
});

router.delete('/api/admin/subscribers/:id', requireAuth, requireAdminOrStaff, requirePermission('delete_subscribers'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[sub]] = await conn.query(
      'SELECT id, email, phone, firebase_uid FROM subscribers WHERE id=? AND tenant_id=? FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    if (!sub) {
      await conn.rollback();
      return res.status(404).json({ error: 'Subscriber not found' });
    }

    await archiveSubscriber(conn, req, sub);
    await conn.commit();
    logger.info(`[delete-subscriber] archived id=${sub.id} tenant=${req.tenantId}`);
    res.json({ ok: true, archived: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
  finally { conn.release(); }
});
// A customer who was permanently deleted, or erased on a privacy request, is no longer in the archive: there is nobody left to restore.
const STILL_IN_ARCHIVE = "s.purged_at IS NULL AND (s.email IS NULL OR s.email NOT LIKE 'deleted-%@privacy.invalid')";

// GET /api/admin/subscribers/archived — the other half of the archive.
//
// Deleting a customer sets deleted_at and answers "تمت أرشفة العميل", but every
// list in the system filters deleted_at out, so the archive was a place things
// went and could never be looked at or brought back. Recovering a customer
// archived by mistake meant editing the database by hand.
router.get('/api/admin/subscribers/archived', requireAuth, requireAdminOrStaff, requirePermission('delete_subscribers'), async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const params = [req.tenantId];
    let where = `s.deleted_at IS NOT NULL AND ${STILL_IN_ARCHIVE}`;
    if (q) {
      where += ' AND (s.name LIKE ? OR s.email LIKE ? OR s.phone LIKE ? OR s.client_code LIKE ?)';
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    // The page first, then who archived each one and what each paid in two grouped reads over the page's ids — not two reads per row (7 Dec 2026 review, P7).
    const [rows] = await pool.query(
      `SELECT s.id, s.client_code, s.name, s.email, s.phone, s.branch, s.deleted_at, s.created_at
         FROM subscribers s
        WHERE s.tenant_id = ? AND ${where}
        ORDER BY s.deleted_at DESC
        LIMIT 500`,
      params
    );
    if (rows.length) {
      const ids = rows.map(row => row.id);
      const [[actors], [paid]] = await Promise.all([
        pool.query(
          `SELECT a.entity_id AS id, ${require('../../lib/activityIdentity').activityActorNameSql('a')} AS actor
             FROM activity_logs a WHERE a.tenant_id=? AND a.entity='subscriber' AND a.action='archived' AND a.entity_id IN (?) ORDER BY a.at ASC`,
          [req.tenantId, ids]),
        // In pounds, paid money only — refunds come off it, a payment still waiting is not paid (7 Dec 2026 review, L6).
        pool.query(
          `SELECT p.subscriber_id AS id, COALESCE(SUM(${paymentEgpSql('p')}),0) AS total
             FROM payments p WHERE p.tenant_id=? AND p.subscriber_id IN (?) AND p.deleted_at IS NULL AND p.status IN ('paid','confirmed') GROUP BY p.subscriber_id`,
          [req.tenantId, ids]),
      ]);
      const by = list => new Map(list.map(row => [row.id, row])); // oldest first, so the latest archive of a client is the one kept
      const actorOf = by(actors); const paidOf = by(paid);
      for (const row of rows) { row.archived_by = actorOf.get(row.id)?.actor ?? null; row.total_paid = paidOf.get(row.id)?.total ?? 0; }
    }
    res.json(rows);
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/subscribers/:id/restore — undo an archive.
router.post('/api/admin/subscribers/:id/restore', requireAuth, requireAdminOrStaff, requirePermission('delete_subscribers'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[sub]] = await conn.query(
      `SELECT id, name, email, firebase_uid FROM subscribers s WHERE s.id=? AND s.tenant_id=? AND s.deleted_at IS NOT NULL AND ${STILL_IN_ARCHIVE} FOR UPDATE`,
      [req.params.id, req.tenantId]
    );
    if (!sub) { await conn.rollback(); return res.status(404).json({ error: 'العميل غير موجود في الأرشيف' }); }

    await conn.query(
      'UPDATE subscribers SET is_active=1, deleted_at=NULL, updated_at=NOW() WHERE id=? AND tenant_id=?',
      [req.params.id, req.tenantId]
    );
    await reconvertLeadOfRestoredClient({ tenantId: req.tenantId, subscriberId: sub.id, actor: req.user?.email || null, db: conn });
    await logClientEvent(conn, { tenantId: req.tenantId, subscriberId: sub.id, action: 'restored', label: 'استعادة العميل من الأرشيف', actor: actorName(req) });
    // Archiving also disabled their sign-in, so restoring has to give it back
    // or the customer is listed as active and still cannot log in.
    // Exactly the rule the archive used, or the customer is restored to the
    // list and still cannot sign in.
    const account = customerAccountMatch(sub);
    if (account) {
      await conn.query(
        `UPDATE users u SET u.is_active=1 WHERE u.tenant_id=? AND ${account.sql}`,
        account.params(req.tenantId)
      );
    }
    await conn.commit();
    logger.info(`[restore-subscriber] restored id=${sub.id} tenant=${req.tenantId}`);
    res.json({ ok: true, restored: true, message: `تمت استعادة ${sub.name || 'العميل'}` });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

/**
 * POST /api/admin/subscribers/:id/purge  { reason, confirm }
 *
 * 16 Dec 2026, the owner: «تمام بس بردو عاوز يكون في مسح نهائي بعد الارشفه صلاحيه للادمن فقط».
 * Only a customer already in the archive, only an admin who is also on the delete list, and only with a reason and the
 * customer's code typed back (confirm), because it cannot be undone. Every personal field is wiped the way a privacy
 * erasure wipes it (lib/privacyService.js); what they paid stays in the boxes, the books and the reports with no name on
 * it, so no total moves. The customer leaves the archive for good, and the client history and the audit trail say who did it and why.
 */
router.post('/api/admin/subscribers/:id/purge', requireAuth, requireAdminOrStaff, requireAdmin, requireDeleteRight, async (req, res) => {
  const reason = String(req.body?.reason || '').replace(/\s+/g, ' ').trim();
  if (!reason) return res.status(400).json({ error: 'اكتب سبب المسح النهائي', code: 'REASON_REQUIRED' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[sub]] = await conn.query(
      'SELECT s.id, s.client_code, s.name, s.deleted_at, s.purged_at FROM subscribers s WHERE s.id=? AND s.tenant_id=? FOR UPDATE',
      [req.params.id, req.tenantId]);
    if (!sub || sub.purged_at) { await conn.rollback(); return res.status(404).json({ error: 'العميل مش موجود', code: 'NOT_FOUND' }); }
    if (!sub.deleted_at) { await conn.rollback(); return res.status(409).json({ error: 'المسح النهائي للعميل اللي في الأرشيف بس — أرشفه الأول', code: 'NOT_ARCHIVED' }); }
    const expected = String(sub.client_code || sub.id).trim();
    if (String(req.body?.confirm || '').trim() !== expected) {
      await conn.rollback();
      return res.status(400).json({ error: `اكتب كود العميل (${expected}) عشان تأكد المسح النهائي`, code: 'CONFIRM_MISMATCH' });
    }
    let result;
    try {
      result = await anonymizeSubscriber({ tenantId: req.tenantId, subscriberId: sub.id, actorId: req.user?.uid || req.user?.email || null, db: conn });
    } catch (error) {
      if (error.code !== 'ERASURE_BLOCKED_ACTIVE_OBLIGATIONS') throw error;
      await conn.rollback();
      return res.status(409).json({ error: 'العميل عنده طلب أو إثبات دفع أو استشارة لسه مفتوحين — اقفلهم الأول', code: error.code, obligations: error.obligations });
    }
    const actor = actorName(req);
    // Nobody is left to owe anything: the open instalments of every plan go, what was paid on them stays (lib/planFollowsMoney.js closeClientPlans). Before, a purged
    // test customer's four instalments stayed scheduled and would have read as late debt with no name (18 Dec 2026 live test).
    const closedPlans = await closeClientPlans(conn, { tenantId: req.tenantId, subscriberId: sub.id });
    await conn.query('UPDATE subscribers SET purged_at=NOW(), purged_by=? WHERE id=? AND tenant_id=?', [actor ? String(actor).slice(0, 255) : null, sub.id, req.tenantId]);
    await logClientEvent(conn, { tenantId: req.tenantId, subscriberId: sub.id, action: 'purged', label: `مسح نهائي — ${reason}${closedPlans.length ? ` · اتقفلت ${closedPlans.length} أقساط مفتوحة` : ''}`.slice(0, 2000), actor });
    await writeAuditEvent({
      action: 'subscriber_purged', entityType: 'subscriber', entityId: sub.id, severity: 'critical',
      metadata: { client_code: sub.client_code || null, reason: reason.slice(0, 500), evidence_hash: result.hash }, req, db: conn,
    });
    await conn.commit();
    logger.info(`[purge-subscriber] id=${sub.id} tenant=${req.tenantId}`);
    res.json({ ok: true, purged: true, message: `اتمسح ${sub.name || 'العميل'} نهائيًا` });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[purge-subscriber]', e); res.status(500).json({ error: 'تعذّر المسح النهائي — ولا حاجة اتمسحت', code: 'PURGE_FAILED' });
  } finally { conn.release(); }
});

// The devices a customer signs in from, two at most (lib/customerDevices.js),
// and «مسح الأجهزة» for when they change phones: the next device they sign in
// from is accepted.
async function customerUserIds(tenantId, subscriberId) {
  const [[sub]] = await pool.query(
    'SELECT id, email, firebase_uid FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, tenantId]);
  const account = sub && customerAccountMatch(sub);
  if (!account) return sub ? [] : null;
  const [users] = await pool.query(`SELECT u.id FROM users u WHERE u.tenant_id=? AND ${account.sql}`, account.params(tenantId));
  return users.map(user => user.id);
}

router.get('/api/admin/subscribers/:id/devices', requireAuth, requireAdminOrStaff, requirePermission('manage_client_devices'), requireClientInScope, async (req, res) => {
  try {
    const userIds = await customerUserIds(req.tenantId, req.params.id);
    if (!userIds) return res.status(404).json({ error: 'العميل غير موجود' });
    const devices = (await Promise.all(userIds.map(userId => listCustomerDevices(pool, { tenantId: req.tenantId, userId })))).flat();
    res.json({ devices, max: MAX_CUSTOMER_DEVICES, hasAccount: userIds.length > 0 });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.delete('/api/admin/subscribers/:id/devices', requireAuth, requireAdminOrStaff, requirePermission('manage_client_devices'), requireClientInScope, async (req, res) => {
  try {
    const userIds = await customerUserIds(req.tenantId, req.params.id);
    if (!userIds) return res.status(404).json({ error: 'العميل غير موجود' });
    let cleared = 0;
    for (const userId of userIds) cleared += await clearCustomerDevices(pool, { tenantId: req.tenantId, userId });
    logger.info(`[customer-devices] cleared ${cleared} for subscriber=${req.params.id} by=${req.user?.email || '?'}`);
    res.json({ ok: true, cleared });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.delete('/api/admin/lectures/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_lectures'), async (req, res) => {
  try { await pool.query('DELETE cl FROM course_lectures cl JOIN courses c ON c.id=cl.course_id WHERE cl.id=? AND c.tenant_id=?', [req.params.id, req.tenantId]); cacheInvalidate('courses', 'lectures', 'chapters', 'public-prices'); res.json({ ok: true }); }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.delete('/api/admin/chapters/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_lectures'), async (req, res) => {
  try { await pool.query('DELETE ch FROM course_chapters ch JOIN courses c ON c.id=ch.course_id WHERE ch.id=? AND c.tenant_id=?', [req.params.id, req.tenantId]); cacheInvalidate('courses', 'lectures', 'chapters', 'public-prices'); res.json({ ok: true }); }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
// GET /api/admin/therapists — all therapists (including inactive) with slots
router.get('/api/admin/therapists', requireAuth, requireAdminOrStaff, requirePermission('view_consultations'), async (req, res) => {
  try {
    const [therapists] = await pool.query(
      `SELECT id, staff_id, name, specialty, image, experience, rating, title, bio,
       price_egp, price_sar, price_usd, is_consultation_enabled, session_duration_minutes,
       meeting_provider, provider_base_url, featured, sort_order, show_on_home, show_on_about,
       is_active, languages_json, focus_areas_json, qualifications_json, created_at
       FROM therapists WHERE tenant_id = ? ORDER BY sort_order ASC, name ASC`, [req.tenantId]);
    if (therapists.length > 0) {
      const ids = therapists.map(t => t.id);
      const [slots] = await pool.query(
        `SELECT id, therapist_id, day, start_time, end_time, timezone, label, meeting_link, is_active
         FROM therapist_slots WHERE therapist_id IN (${ids.map(() => '?').join(',')}) ORDER BY day, start_time`, ids);
      const slotMap = {};
      slots.forEach(s => { (slotMap[s.therapist_id] = slotMap[s.therapist_id] || []).push(s); });
      therapists.forEach(t => { t.slots = slotMap[t.id] || []; });
    }
    // Authenticated and admin-only: the editor on this screen is where a
    // meeting link is set, so it has to be able to read the current one.
    res.json(therapists.map(row => mapTherapist(row, true)));
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Internal server error' });
  }
});
router.delete('/api/admin/therapists/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_instructors'), async (req, res) => {
  try {
    const [r] = await pool.query('DELETE FROM therapists WHERE id = ? AND tenant_id = ?', [req.params.id, req.tenantId]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Therapist not found' });
    cacheInvalidate('therapists'); res.json({ ok: true });
  }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.delete('/api/admin/testimonials/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_testimonials'), async (req, res) => {
  try {
    const [r] = await pool.query('DELETE FROM testimonials WHERE id = ? AND tenant_id = ?', [req.params.id, req.tenantId]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Testimonial not found' });
    cacheInvalidate('testimonials'); res.json({ ok: true });
  }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Bundles CRUD ───────────────────────────────────────────────────────────────
router.get('/api/admin/bundles', requireAuth, requireAdminOrStaff, requirePermission('view_courses'), async (req, res) => {
  try {
    const limit = parseLimit(req.query.limit, 200, 500);
    const [rows] = await pool.query(
      `SELECT b.*, GROUP_CONCAT(bc.course_id ORDER BY bc.sort_order) AS course_ids_csv
       FROM bundles b
       LEFT JOIN bundle_courses bc ON bc.bundle_id = b.id AND bc.tenant_id=b.tenant_id
       WHERE b.tenant_id = ?
       GROUP BY b.id
       ORDER BY b.sort_order ASC, b.created_at DESC LIMIT ?`, [req.tenantId, limit]
    );
    const [courses] = await pool.query(`SELECT ${COURSE_COLS} FROM courses WHERE is_published = 1 AND tenant_id = ?`, [req.tenantId]);
    // See the note in routes/public.js: passing mapCourse straight to map
    // hands it the index as `materials`.
    const mappedCourses = courses.map(row => mapCourse(row));
    res.json(rows.map(r => mapBundle(r, mappedCourses)));
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/api/admin/bundles', requireAuth, requireAdminOrStaff, requirePermission('manage_bundles'), async (req, res) => {
  try {
    const b = req.body || {};
    const id = textValue(b.id, { field: 'id', label: 'المعرف', max: 36 }) || uuidv4();
    const title        = textValue(b.title, { field: 'title', label: 'عنوان المسار', max: 500, required: true });
    const slug         = textValue(b.slug, { field: 'slug', label: 'رابط المسار (slug)', max: 255 }) || null;
    const titleEn      = b.title_en      ?? b.titleEn      ?? null;
    const shortDesc    = b.short_description ?? b.shortDescription ?? '';
    const videoUrl     = b.video_url     ?? b.videoUrl     ?? null;
    // Same rule as a course's price (routes/admin/catalog.js): no negatives, no text.
    const money = (value, field, label) => numberValue(value, { field, label, min: 0, max: 1e9, fallback: 0 });
    const priceEGP     = money(b.price_egp      ?? b.price?.EGP,         'price_egp', 'السعر بالجنيه');
    const priceSAR     = money(b.price_sar      ?? b.price?.SAR,         'price_sar', 'السعر بالريال');
    const priceUSD     = money(b.price_usd      ?? b.price?.USD,         'price_usd', 'السعر بالدولار');
    const origEGP      = money(b.orig_price_egp ?? b.originalPrice?.EGP, 'orig_price_egp', 'السعر قبل الخصم بالجنيه');
    const origSAR      = money(b.orig_price_sar ?? b.originalPrice?.SAR, 'orig_price_sar', 'السعر قبل الخصم بالريال');
    const origUSD      = money(b.orig_price_usd ?? b.originalPrice?.USD, 'orig_price_usd', 'السعر قبل الخصم بالدولار');
    const detailsJson  = b.details_content_json ?? (b.detailsContent != null ? JSON.stringify(b.detailsContent) : null);
    const isPublished  = b.is_published != null ? (b.is_published ? 1 : 0) : (b.isPublished != null ? (b.isPublished ? 1 : 0) : 0);
    const sortOrder    = numberValue(b.sort_order ?? b.sortOrder, { field: 'sort_order', label: 'الترتيب', min: -1e6, max: 1e6, integer: true, fallback: 0 });
    const courseIds    = b.course_ids    ?? b.courseIds    ?? null;
    const seoText      = (value, max) => (value == null || String(value).trim() === '' ? null : String(value).trim().slice(0, max));
    const seoTitle     = seoText(b.seo_title, 255);
    const seoDesc      = seoText(b.seo_description, 500);
    const seoKeywords  = seoText(b.seo_keywords, 500);
    // «كل كورس ومسار أحدد أنا هو كام ساعة تدريبية بتطلع في الشهادة»: the training hours the track's certificate prints.
    const hoursNumber  = Number(b.hours);
    const hours        = Number.isFinite(hoursNumber) && hoursNumber > 0 && hoursNumber <= 10000 ? hoursNumber : null;
    // The months of access a subscription to this track gets (bundles.access_months). Not sent = left as it is, so a screen that does not know
    // the field cannot wipe it; 0 clears it back to each course's own window.
    const monthsInput  = b.accessMonths ?? b.access_months;
    const accessMonths = monthsInput == null || monthsInput === ''
      ? null
      : numberValue(monthsInput, { field: 'access_months', label: 'مدة الصلاحية بالشهور', min: 0, max: 120, integer: true, fallback: null });
    if (b.id) {
      const [[anyRow]] = await pool.query('SELECT id, (tenant_id = ?) AS owned FROM bundles WHERE id=? LIMIT 1', [req.tenantId, b.id]);
      if (anyRow && !anyRow.owned) return res.status(404).json({ error: 'Bundle not found' });
    }
    // The slug is unique per tenant: another track's slug here would make the
    // upsert below land on that track's row instead of this one.
    if (slug) {
      const [[taken]] = await pool.query('SELECT id FROM bundles WHERE tenant_id=? AND slug=? AND id<>? LIMIT 1', [req.tenantId, slug, id]);
      if (taken) return res.status(409).json({ error: 'رابط المسار (slug) مستخدم لمسار تاني — اختار رابط مختلف.', code: 'SLUG_TAKEN' });
    }
    await pool.query(
      `INSERT INTO bundles (id, tenant_id, title, title_en, slug, short_description, description, thumbnail, video_url,
         price_egp, price_sar, price_usd, orig_price_egp, orig_price_sar, orig_price_usd,
         details_content_json, is_published, sort_order, seo_title, seo_description, seo_keywords, hours, access_months)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         title=VALUES(title), title_en=VALUES(title_en), slug=VALUES(slug), short_description=VALUES(short_description),
         seo_title=VALUES(seo_title), seo_description=VALUES(seo_description), seo_keywords=VALUES(seo_keywords),
         description=VALUES(description), thumbnail=VALUES(thumbnail), video_url=VALUES(video_url),
         price_egp=VALUES(price_egp), price_sar=VALUES(price_sar), price_usd=VALUES(price_usd),
         orig_price_egp=VALUES(orig_price_egp), orig_price_sar=VALUES(orig_price_sar), orig_price_usd=VALUES(orig_price_usd),
         details_content_json=VALUES(details_content_json), is_published=VALUES(is_published),
         sort_order=VALUES(sort_order), hours=VALUES(hours), access_months=COALESCE(VALUES(access_months), access_months), updated_at=CURRENT_TIMESTAMP`,
      [id, req.tenantId, title, titleEn, slug, shortDesc, b.description||'',
       b.thumbnail||'', videoUrl,
       priceEGP, priceSAR, priceUSD, origEGP, origSAR, origUSD,
       detailsJson, isPublished, sortOrder, seoTitle, seoDesc, seoKeywords, hours, accessMonths]
    );
    await syncOnlineTiersFromColumns(pool, { tenantId: req.tenantId, type: 'bundle', itemId: id });
    // Sync courses into bundle_courses join table
    if (Array.isArray(courseIds)) {
      await pool.query('DELETE FROM bundle_courses WHERE tenant_id=? AND bundle_id = ?', [req.tenantId, id]);
      for (let i = 0; i < courseIds.length; i++) {
        await pool.query(
          `INSERT IGNORE INTO bundle_courses (bundle_id, course_id, tenant_id, sort_order)
           SELECT ?,c.id,?,? FROM courses c WHERE c.id=? AND c.tenant_id=? AND c.deleted_at IS NULL`,
          [id, req.tenantId, i, courseIds[i], req.tenantId]
        );
      }
    }
    cacheInvalidate('bundles', 'public-prices');
    res.json({ ok: true, id });
  } catch (e) {
    if (sendFieldError(res, e)) return;
    logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});
// A track with certificates asks what they do: ?certificates=keep or ?certificates=move&moveTo=<course or track id> (lib/catalogItemDelete.js).
router.get('/api/admin/bundles/:id/certificate-impact', requireAuth, requireAdminOrStaff, requirePermission('manage_bundles'), async (req, res) => {
  try { res.json(await certificateImpact(pool, req.tenantId, req.params.id)); }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.delete('/api/admin/bundles/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_bundles'), async (req, res) => {
  try {
    const result = await deleteCatalogItem(pool, {
      tenantId: req.tenantId, kind: 'bundle', id: req.params.id, choice: req.query.certificates, moveToId: req.query.moveTo, req,
      afterDelete: conn => conn.query('DELETE FROM bundle_courses WHERE tenant_id=? AND bundle_id = ?', [req.tenantId, req.params.id]),
    });
    if (!result.ok) return res.status(result.status).json(result.body);
    cacheInvalidate('bundles', 'public-prices');
    res.json({ ok: true, certificates: result.certificates, moved: result.moved, keptBack: result.keptBack });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Quizzes CRUD ──────────────────────────────────────────────────────────────
// Authenticated counterpart to the public GET /api/quizzes — returns the full
// question set including correctIndex so the admin editor can display/edit
// answers. The public route strips correctIndex entirely (LMS-05).
router.get('/api/admin/quizzes', requireAuth, requireAdminOrStaff, requirePermission('view_courses'), async (req, res) => {
  try {
    const limit = parseLimit(req.query.limit, 200, 500);
    const [rows] = await pool.query(
      `SELECT id, course_id, title, questions_json, passing_score, required_for_completion,
              generated_by_ai, source_material, created_at, updated_at
       FROM course_quizzes WHERE tenant_id=? ORDER BY created_at DESC LIMIT ?`, [req.tenantId, limit]);
    res.json(rows.map(r => mapQuiz(r, { includeAnswers: true })));
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.post('/api/admin/quizzes', requireAuth, requireAdminOrStaff, requirePermission('manage_quizzes'), async (req, res) => {
  try {
    const q = req.body;
    const id = q.id || uuidv4();
    const courseId     = q.course_id    ?? q.courseId    ?? null;
    const { title, passingScore, questions } = normalizeQuizDefinition(q);
    const requiredForCompletion = (q.required_for_completion ?? q.requiredForCompletion) !== false;
    // course_id has FK constraint — only insert if a valid course_id is provided
    if (!courseId) return res.status(400).json({ error: 'course_id is required' });
    const [[course]] = await pool.query('SELECT id FROM courses WHERE id=? AND tenant_id=? LIMIT 1', [courseId, req.tenantId]);
    if (!course) return res.status(404).json({ error: 'Course not found' });
    if (q.id) {
      const [[anyRow]] = await pool.query('SELECT id, (tenant_id = ?) AS owned FROM course_quizzes WHERE id=? LIMIT 1', [req.tenantId, q.id]);
      if (anyRow && !anyRow.owned) return res.status(404).json({ error: 'Quiz not found' });
    }
    await pool.query(
      `INSERT INTO course_quizzes
       (id,tenant_id,course_id,title,questions_json,passing_score,required_for_completion,created_at)
       VALUES (?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         title=VALUES(title), questions_json=VALUES(questions_json),
         passing_score=VALUES(passing_score),required_for_completion=VALUES(required_for_completion),
         updated_at=CURRENT_TIMESTAMP`,
      [id, req.tenantId, courseId, title, JSON.stringify(questions), passingScore,
       requiredForCompletion ? 1 : 0,
       // the database takes «YYYY-MM-DD HH:MM:SS»; an ISO string with a «Z» is refused by a strict one (which MariaDB is by default)
       (q.created_at && !Number.isNaN(liveInstant(q.created_at).getTime())) ? sqlUtc(liveInstant(q.created_at)) : sqlUtc(new Date())]
    );
    res.json({ ok: true, id });
  } catch (e) {
    logger.error('[quiz-save]', e.message);
    res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Internal server error' });
  }
});
router.delete('/api/admin/quizzes/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_quizzes'), async (req, res) => {
  try {
    const [r] = await pool.query('DELETE FROM course_quizzes WHERE id = ? AND tenant_id = ?', [req.params.id, req.tenantId]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Quiz not found' });
    res.json({ ok: true });
  }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Live Streams CRUD ─────────────────────────────────────────────────────────
// The panel read the student route, which refuses anyone without a subscriber
// row and hides course-only streams from the rest — so «البث المباشر» listed
// none of the streams it had saved. This one answers the panel, unfiltered.
// Customer service reads and makes lives too («خدمة العملاء ← اللايفات», 19 Nov 2026).
router.get('/api/admin/live-streams', requireAuth, requireAdminOrStaff, requireAnyPermission('view_courses', 'manage_lives'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT ${LIVE_STREAM_COLS}, announced_at, announced_channels, cancelled_at, cancel_reason FROM live_streams WHERE tenant_id=? ORDER BY scheduled_at DESC LIMIT ?`,
      [req.tenantId, parseLimit(req.query.limit, 200, 500)]);
    res.json(rows.map(row => ({ ...mapLiveStream(row), announcedAt: row.announced_at || null, announcedChannels: row.announced_channels || null, cancelledAt: row.cancelled_at || null, cancelReason: row.cancel_reason || null })));
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
// The hour of a live as the administration sends it is the UTC wall clock («YYYY-MM-DD HH:MM»), which a bare `new Date()` would read as the server's local time.
const sqlUtc = date => date.toISOString().slice(0, 19).replace('T', ' ');
const liveInstant = value => {
  if (value instanceof Date) return value;
  const raw = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw) ? new Date(`${raw.replace(' ', 'T')}${raw.length === 16 ? ':00' : ''}Z`) : new Date(raw);
};

router.post('/api/admin/live-streams', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_courses', 'manage_lives'), async (req, res) => {
  try {
    const s = req.body;
    // what goes out with the announcement (the lives screen): checked before anything is saved, applied by announceLiveStream
    try { noticeOptions(s.notice); } catch (error) { return res.status(400).json({ error: error.message }); }
    const id = s.id || uuidv4();
    let streamUrl        = urlValue(s.stream_url ?? s.streamUrl, { field: 'stream_url', label: 'رابط البث' });
    // No time is no time: it used to be «now», so every live saved without one — the old lives brought over on 30 Nov — read the moment of the save (6 Dec 2026, U11).
    // An edit that sends none keeps the live's own.
    let scheduledInput   = s.scheduled_at       ?? s.scheduledAt       ?? null;
    const durationMins   = s.duration_minutes   ?? s.durationMinutes   ?? 60;
    let instructorName = s.instructor_name    ?? s.instructorName    ?? s.instructor ?? null;
    // The lecturer's own account (8 Oct 2026): they open it from «لايفاتي» and are told it is coming.
    const instructorId = String(s.instructor_id ?? s.instructorId ?? '').trim() || null;
    if (instructorId) {
      const [[lecturer]] = await pool.query('SELECT id, name FROM staff WHERE id=? AND tenant_id=? LIMIT 1', [instructorId, req.tenantId]);
      if (!lecturer) return res.status(400).json({ error: 'المحاضر ده مش موجود في الموظفين' });
      if (!String(instructorName || '').trim()) instructorName = lecturer.name;
    }
    const targetIds      = s.target_course_ids_json ??
                           (Array.isArray(s.targetCourseIds) ? JSON.stringify(s.targetCourseIds) : null);
    let platform  = (s.platform  || 'ZOOM').toUpperCase().replace('-','_');
    const visibility= (s.visibility|| 'ALL_SUBSCRIBERS').toUpperCase().replace(/-/g,'_');
    const status    = (s.status    || 'UPCOMING').toUpperCase();
    // the table's own values (live_streams): anything else was a database error, answered with a 500
    if (!['ALL_SUBSCRIBERS', 'COURSE_SUBSCRIBERS', 'COMMUNITY_ALL', 'COMMUNITY_AND_SUBSCRIBERS'].includes(visibility)) return res.status(400).json({ error: 'اختار مين يحضر اللايف من القايمة' });
    if (!['UPCOMING', 'LIVE', 'ENDED', 'CANCELLED'].includes(status)) return res.status(400).json({ error: 'حالة اللايف مش معروفة' });
    let before = null;
    if (s.id) {
      const [[anyRow]] = await pool.query('SELECT id, (tenant_id = ?) AS owned, status, scheduled_at, announced_at, stream_url, host_url, meeting_id, meeting_provider FROM live_streams WHERE id=? LIMIT 1', [req.tenantId, s.id]);
      if (anyRow && !anyRow.owned) return res.status(404).json({ error: 'Live stream not found' });
      if (anyRow?.status === 'CANCELLED') return res.status(409).json({ error: 'اللايف ده اتلغى — اعمل لايف جديد بالميعاد الجديد', code: 'LIVE_CANCELLED' });
      before = anyRow || null;
    }
    // The room. With the institute's Zoom / Google Meet account set up (Settings → the meeting integration) a NEW live typed with no link gets its room from the system:
    // the join link, the host link and the meeting are kept on the live. A live the system made a room for, moved to another time, gets a new room (the old one is taken
    // down). A link typed by hand is the administration's own choice: it is kept as typed, and it replaces a room the system had made. An edit that sends no link
    // changes none: the live keeps the one it has.
    let room = null;
    scheduledInput = scheduledInput ?? before?.scheduled_at ?? null;
    if (scheduledInput == null || scheduledInput === '' || Number.isNaN(liveInstant(scheduledInput).getTime())) return res.status(400).json({ error: 'حدّد تاريخ وساعة اللايف' });
    // stored as the UTC wall clock the database takes (an ISO string with a «Z» is refused by a strict one)
    const scheduledAt = sqlUtc(liveInstant(scheduledInput));
    const movedTime = Boolean(before) && liveInstant(before.scheduled_at).getTime() !== liveInstant(scheduledAt).getTime();
    // the edit form sends the stored link back with every save: that is no new link, only one that differs from the stored one is
    const typedLink = Boolean(streamUrl) && streamUrl !== (before?.stream_url || '');
    if (!typedLink && before) streamUrl = before.stream_url || '';
    const needsRoom = !typedLink && (before ? Boolean(before.meeting_id) && movedTime : true);
    if (needsRoom && (await integrationStatus(req.tenantId)).configured) {
      try {
        room = await createMeeting(req.tenantId, {
          topic: s.title || 'معهد الدراسات النفسية', startLocal: liveInstant(scheduledAt).toISOString().slice(0, 19), timeZone: 'UTC', durationMinutes: durationMins,
        });
      } catch (error) {
        logger.error('[live-streams] meeting provider', error.message);
      }
      if (!room?.joinUrl) return res.status(502).json({ error: 'السيستم معرفش يعمل غرفة اللايف دلوقتي — جرب تاني بعد شوية أو اكتب الرابط بإيدك', code: 'LIVE_ROOM' });
      streamUrl = room.joinUrl;
      platform = room.provider === 'zoom' ? 'ZOOM' : 'MEET';
    }
    if (before?.meeting_id && (room || typedLink)) {
      deleteMeeting(req.tenantId, { provider: before.meeting_provider, meetingId: before.meeting_id }).catch(() => false);
    }
    await pool.query(
      `INSERT INTO live_streams (id, tenant_id, title, instructor_id, instructor_name, scheduled_at, duration_minutes,
         stream_url, platform, visibility, target_course_ids_json, status, description, recording_url, created_at, host_url, meeting_id, meeting_provider)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         title=VALUES(title), instructor_id=VALUES(instructor_id), instructor_name=VALUES(instructor_name),
         scheduled_at=VALUES(scheduled_at), stream_url=VALUES(stream_url),
         platform=VALUES(platform), visibility=VALUES(visibility),
         target_course_ids_json=VALUES(target_course_ids_json),
         status=VALUES(status), description=VALUES(description),
         recording_url=VALUES(recording_url),
         host_url=IF(?, VALUES(host_url), host_url), meeting_id=IF(?, VALUES(meeting_id), meeting_id), meeting_provider=IF(?, VALUES(meeting_provider), meeting_provider)`,
      [id, req.tenantId, s.title||'', instructorId, instructorName||'', scheduledAt, durationMins,
       streamUrl, platform, visibility, targetIds, status,
       s.description||null, s.recording_url||s.recordingUrl||null,
       (s.created_at && !Number.isNaN(liveInstant(s.created_at).getTime())) ? sqlUtc(liveInstant(s.created_at)) : sqlUtc(new Date()),
       room?.hostUrl || null, room?.meetingId || null, room?.provider || null,
       // a made room replaces the old one's fields; a typed link clears them; otherwise they stay
       (room || typedLink) ? 1 : 0, (room || typedLink) ? 1 : 0, (room || typedLink) ? 1 : 0]
    );
    // A new live — or one moved to another time — is announced to the lecturer
    // and the course's clients (lib/liveStreams.js); each message once.
    const moved = movedTime;
    let announced = null;
    if (status === 'UPCOMING' && (!before || !before.announced_at || moved)) {
      announced = await announceLiveStream(pool, { tenantId: req.tenantId, streamId: id, options: s.notice })
        .catch(error => { logger.warn('[live-streams] announce failed', { id, error: error.message }); return null; });
    }
    res.json({ ok: true, id, announced, streamUrl, systemMade: Boolean(room) });
  } catch (e) { if (sendFieldError(res, e)) return; logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.delete('/api/admin/live-streams/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_courses'), async (req, res) => {
  try {
    const [[gone]] = await pool.query('SELECT meeting_id, meeting_provider FROM live_streams WHERE id = ? AND tenant_id = ? LIMIT 1', [req.params.id, req.tenantId]);
    const [r] = await pool.query('DELETE FROM live_streams WHERE id = ? AND tenant_id = ?', [req.params.id, req.tenantId]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Live stream not found' });
    // the room the system made goes with the live (best effort: an empty room costs nothing)
    if (gone?.meeting_id) deleteMeeting(req.tenantId, { provider: gone.meeting_provider, meetingId: gone.meeting_id }).catch(() => false);
    res.json({ ok: true });
  }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Consultations CRUD ────────────────────────────────────────────────────────
router.post('/api/admin/consultations', requireAuth, requireAdminOrStaff, requirePermission('manage_consultations'), async (req, res) => {
  let conn;
  let transactionStarted = false;
  try {
    conn = await pool.getConnection();
    const c = req.body;
    const id = c.id || uuidv4();
    const therapistId = c.therapistId || c.therapist_id;
    const clientName = String(c.clientName || c.client_name || '').trim();
    const clientEmail = String(c.clientEmail || c.client_email || '').trim().toLowerCase();
    // Kept in the one shape every lead has (lib/phoneNumber.js storedPhone).
    const clientPhone = require('../../lib/phoneNumber').storedPhone(c.clientPhone || c.client_phone || '');
    const sessionDate = c.sessionDate || c.session_date;
    const sessionType = String(c.sessionType || c.session_type || 'individual').toUpperCase();
    const status = String(c.status || 'pending').toUpperCase();
    if (!clientName || !therapistId || !sessionDate) return res.status(400).json({ error: 'Client, therapist and session date are required' });
    if (!['INDIVIDUAL', 'COUPLE', 'FAMILY'].includes(sessionType)) return res.status(400).json({ error: 'Invalid session type' });
    if (!['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(status)) return res.status(400).json({ error: 'Invalid consultation status' });
    // A booking the desk takes for a client is held to the rules of every booking (16 Nov 2026 full test): a real phone, a therapist who gives consultations, a day that has not passed.
    const badPhone = !c.id && clientPhone ? require('../../lib/phoneNumber').phoneProblem(clientPhone) : null;
    if (badPhone) return res.status(400).json(badPhone);
    if (!c.id && String(sessionDate).slice(0, 10) < require('../../lib/dates').cairoToday()) {
      return res.status(400).json({ error: 'اليوم ده عدّى — اختار النهارده أو يوم جاي.', code: 'SESSION_DATE_PAST' });
    }
    let listedFee = 0;
    {
      const [[therapist]] = await conn.query(
        `SELECT id, name, price_egp, price_sar, price_usd FROM therapists WHERE id=? AND tenant_id=? AND is_active=1${c.id ? '' : ' AND is_consultation_enabled=1'} LIMIT 1`,
        [therapistId, req.tenantId]);
      if (!therapist) return res.status(404).json({ error: 'Therapist not found' });
      const feeCurrency = ['EGP', 'SAR', 'USD'].includes(c.currency) ? c.currency : 'EGP';
      listedFee = Number(therapist[`price_${feeCurrency.toLowerCase()}`]) || 0;
    }
    let existing = null;
    if (c.id) {
      [[existing]] = await conn.query('SELECT tenant_id FROM consultations WHERE id=? LIMIT 1', [c.id]);
      if (existing && existing.tenant_id !== req.tenantId) return res.status(404).json({ error: 'Consultation not found' });
    }
    await conn.beginTransaction();
    transactionStarted = true;
    await conn.query(
      `INSERT INTO consultations
         (id, tenant_id, therapist_id, client_name, client_email, client_phone,
          session_date, session_type, slot_id, timezone, status, notes, meeting_link,
          amount, currency, session_duration_minutes, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         therapist_id=VALUES(therapist_id), client_name=VALUES(client_name),
         client_email=VALUES(client_email), client_phone=VALUES(client_phone),
         status=VALUES(status), notes=VALUES(notes), meeting_link=VALUES(meeting_link),
         session_date=VALUES(session_date), session_type=VALUES(session_type),
         slot_id=VALUES(slot_id), timezone=VALUES(timezone), amount=VALUES(amount),
         currency=VALUES(currency), session_duration_minutes=VALUES(session_duration_minutes),
         updated_at=CURRENT_TIMESTAMP`,
      [
        id, req.tenantId, therapistId, clientName, clientEmail || null, clientPhone || null,
        sessionDate, sessionType, c.slotId || c.slot_id || null, c.timezone || 'Africa/Cairo',
        status, String(c.notes || '').slice(0, 5000), c.meetingLink || c.meeting_link || null,
        Number(c.amount) || (c.id ? 0 : listedFee), ['EGP', 'SAR', 'USD'].includes(c.currency) ? c.currency : 'EGP',
        Number(c.sessionDurationMinutes || c.session_duration_minutes) || null,
        String(c.createdAt || c.created_at || new Date().toISOString()).slice(0, 19).replace('T', ' '),
      ]
    );
    let leadId = null;
    if (!existing && (clientEmail || clientPhone)) {
      // RIGHT(digits,10) treated two different numbers as one: it is only safe
      // while every number is a 10-digit Egyptian national one, and the institute
      // sells through ONLINE_SAUDI and ONLINE_ABROAD. Egyptian 201012345678 and
      // UK 441012345678 both reduce to 1012345678, so two unrelated people
      // deduped onto one record. Exact spellings only — lib/leadMatching.js.
      const phoneClause = phoneIdentityClause(clientPhone);
      const matchTerms = [];
      const matchParams = [];
      if (phoneClause) { matchTerms.push(phoneClause.sql); matchParams.push(...phoneClause.params); }
      if (clientEmail) { matchTerms.push('LOWER(TRIM(email))=?'); matchParams.push(clientEmail); }
      const matchSql = matchTerms.join(' OR ');
      const [[knownSubscriber]] = matchTerms.length ? await conn.query(
        `SELECT id FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL
          AND (${matchSql}) LIMIT 1 FOR UPDATE`,
        [req.tenantId, ...matchParams]
      ) : [[null]];
      const [[knownLead]] = matchTerms.length ? await conn.query(
        `SELECT id FROM leads WHERE tenant_id=? AND hidden=0
          AND (${matchSql}) LIMIT 1 FOR UPDATE`,
        [req.tenantId, ...matchParams]
      ) : [[null]];
      if (!knownSubscriber && !knownLead) {
        leadId = uuidv4();
        const clientCode = await getNextClientCode(conn, req.tenantId);
        const rep = await getNextSalesRep(req.tenantId, conn, {
          branch: 'OTHER', lead: { source: 'consultation', courseIds: [] },
        });
        await conn.query(
          `INSERT INTO leads
             (id, tenant_id, client_code, name, email, phone, source, status, interest_level,
              lead_type, branch, branch_id, assigned_sales_id, assigned_sales_name, notes, created_at, hidden)
           VALUES (?,?,?,?,?,?,?,'new','medium','consultation','OTHER',?,?,?,?,NOW(),0)`,
          [
            leadId, req.tenantId, clientCode, clientName, clientEmail || null, clientPhone || null,
            'consultation', branchIdForBranch('OTHER'), rep?.id || null, rep?.name || null,
            `Consultation booking with ${String(c.therapistName || '').slice(0, 200)}`,
          ]
        );
        await logLeadEvent(leadId, 'created', 'Consultation booking created lead', { consultationId: id }, req.tenantId, conn);
      }
    }
    await conn.commit();
    transactionStarted = false;
    // The booking's new lead, for the ads (lib/metaCapi.js trackSystemLead).
    if (leadId) void require('../../lib/metaCapi').trackSystemLead({ tenantId: req.tenantId, leadId, name: clientName, email: clientEmail, phone: clientPhone, channel: 'staff', contentName: 'consultation' });
    res.json({ ok: true, id, leadId });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    conn?.release();
  }
});
router.patch('/api/admin/consultations/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_consultations'), async (req, res) => {
  try {
    const { status, notes, meeting_link } = req.body || {};
    // Only what was sent. The bookings list sends the status alone, and this
    // wrote NULL over the notes (a NOT NULL column) and the meeting link.
    const sets = [];
    const params = [];
    if (status !== undefined) {
      // An unknown status (the column is an enum) was a 500 «Data truncated for column 'status'», four times on 20 Oct.
      const next = String(status || 'pending').toUpperCase();
      if (!['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(next)) return res.status(400).json({ error: 'حالة الاستشارة غير معروفة', code: 'CONSULTATION_STATUS' });
      sets.push('status=?'); params.push(next);
    }
    if (notes !== undefined) { sets.push('notes=?'); params.push(String(notes || '')); }
    if (meeting_link !== undefined) { sets.push('meeting_link=?'); params.push(meeting_link || null); }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update' });
    const [r] = await pool.query(
      `UPDATE consultations SET ${sets.join(', ')} WHERE id=? AND tenant_id=?`,
      [...params, req.params.id, req.tenantId]
    );
    if (!r.affectedRows) return res.status(404).json({ error: 'Consultation not found' });
    // Completed: the lecturer's fee is recorded and the client is asked to rate it (lib/consultationCompletion.js).
    if (String(status || '').toUpperCase() === 'COMPLETED') await onConsultationCompleted(pool, { tenantId: req.tenantId, consultationId: req.params.id, actor: req.staffRecord?.id || null });
    res.json({ ok: true });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.delete('/api/admin/consultations/:id', requireAuth, requireAdminOrStaff, requirePermission('remove_consultations'), async (req, res) => {
  try {
    // «لما بحاول أمسح استشارة بيعمل الايرور Consultation not found»: the list also shows a request that exists only as an
    // unpaid order (id «order:<id>», no consultations row yet) with the same delete button. Deleting it removes that order
    // from the waiting list — it is hidden, not erased, like every order — and only while nothing was paid on it.
    const orderId = /^order:(.+)$/.exec(String(req.params.id))?.[1];
    if (orderId) {
      await pool.query(
        "UPDATE orders SET deleted_at=NOW() WHERE id=? AND tenant_id=? AND type='CONSULTATION' AND status='pending' AND deleted_at IS NULL",
        [orderId, req.tenantId]
      );
      await require('../../lib/orderClosure').closeWhatHangsOnOrders(pool, { tenantId: req.tenantId, orderIds: [orderId], reason: 'الاستشارة اتمسحت' });
      return res.json({ ok: true });
    }
    // A booking that is already gone (deleted in another tab, by a colleague) is the state the person asked for.
    await pool.query('DELETE FROM consultations WHERE id = ? AND tenant_id = ?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Financial Reconciliation — enrollments without matching payment ────────────
// POST /api/admin/backfill-payments — one-time: sync paymentHistory from crm_json → payments table
// Idempotent: uses INSERT IGNORE on the payment id so re-runs are safe.
module.exports = router;
