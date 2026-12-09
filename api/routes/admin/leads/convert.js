'use strict';
const { isCollectionJob } = require('../../../constants/permissions');
// A lead's timeline, and turning a lead into a customer.
// One part of routes/admin/leads.js, which puts the parts back together in order.
const { Router } = require('express');
const {
  uuidv4,
  generateTemporaryPassword,
  pool,
  pickCollectionOfficer,
  subscriberMarket,
  mailer,
  tryJson,
  sanitize,
  sendRouteError,
  getNextClientCode,
  createNotification,
  logLeadEvent,
  transitionLead,
  leadScope,
  claimWhatsAppIdentity,
  findAccountByPhone,
  enqueueEmailSequence,
  ADMIN_EMAILS,
  requireAuth,
  requireAdminOrStaff,
  requirePermission,
  VALID_BRANCHES,
  branchIdForBranch,
  staffOwnsEmail,
  STAFF_EMAIL_REFUSAL,
  logger,
  bcrypt,
} = require('./_shared');
const { EMAIL_RE } = require('../../../lib/helpers');

const { followClientIdentity } = require('../../../lib/clientIdentityCopies');
const { toIdentity } = require('../../../lib/phoneNumber');
const { STOPPED_BRANCH_MESSAGE, isBranchDisabled } = require('../../../lib/enabledBranches');
const { escapeHtml } = require('../../../lib/html');
const { clientHoldingPhone, phoneInUse, spellingsOf } = require('../../../lib/phoneDuplicates');

const router = Router();

const COMMUNICATION_LABEL = {
  CALL: '📞 مكالمة', WHATSAPP: '💬 واتساب', EMAIL: '✉️ إيميل', MEETING: '🤝 مقابلة', NOTE: '📝 ملاحظة', PAYMENT_FOLLOWUP: '💰 متابعة دفع',
  NEW_COURSE_SALE: '🎓 بيع كورس', CERTIFICATE: '📜 شهادة', MESSENGER: '💬 ماسنجر', INSTAGRAM: '💬 إنستجرام',
};
/** One line of the lead's timeline for a call, note or message: its kind, which way it went, and what was said. */
function communicationLine(c) {
  const kind = COMMUNICATION_LABEL[String(c.type || '').toUpperCase()] || String(c.type || 'تواصل');
  const way = c.direction === 'IN' ? ' (وارد)' : c.direction === 'OUT' ? ' (صادر)' : '';
  const text = String(c.notes || c.outcome || '').trim().slice(0, 300);
  return `${kind}${way}${text ? `: ${text}` : ''}`;
}

// GET /api/admin/leads/:id/timeline
router.get('/api/admin/leads/:id/timeline', requireAuth, requireAdminOrStaff, requirePermission('view_leads'), async (req, res) => {
  try {
    // Within the caller's own data scope, whatever the role. Only «sales» was held to its own leads, so a collection
    // officer or a branch desk read any lead's timeline (calls, notes, who it was handed to) by its id.
    const scope = leadScope(req, 'l');
    if (scope.none) return res.status(403).json({ error: 'غير مصرح' });
    if (scope.sql) {
      const [[visible]] = await pool.query(`SELECT l.id FROM leads l WHERE l.tenant_id=? AND l.id=?${scope.sql} LIMIT 1`, [req.tenantId, req.params.id, ...scope.params]);
      if (!visible) return res.status(403).json({ error: 'غير مصرح' });
    }
    // ONE timeline in the lead's file (9 Dec 2026, the plan the owner approved): its events, and every call, note and message —
    // WhatsApp, Messenger and Instagram from the inbox are communications rows too (migration 244) — in one list by time.
    const [[rows], [comms]] = await Promise.all([
      pool.query(
        'SELECT id, lead_id, event_type, description, meta_json, at FROM lead_timeline WHERE tenant_id=? AND lead_id=? ORDER BY at DESC LIMIT 200',
        [req.tenantId, req.params.id]),
      pool.query(
        'SELECT id, type, direction, notes, outcome, date FROM communications WHERE tenant_id=? AND lead_id=? ORDER BY date DESC LIMIT 300',
        [req.tenantId, req.params.id]),
    ]);
    const events = rows.map(r => ({
      id: r.id, leadId: r.lead_id, eventType: r.event_type, description: r.description, meta: tryJson(r.meta_json, {}), at: r.at,
    }));
    for (const c of comms) {
      events.push({
        id: `comm-${c.id}`, leadId: req.params.id, eventType: 'communication',
        description: communicationLine(c), meta: { type: c.type, direction: c.direction || null }, at: c.date,
      });
    }
    events.sort((x, y) => new Date(x.at) - new Date(y.at));
    res.json(events);
  } catch (e) { logger.error('[route]', e.message); sendRouteError(res, e); }
});

// ══════════════════════════════════════════════════════════════════════════════
// POST /api/admin/leads/:id/convert — تحويل ليد إلى مشترك تلقائياً
// ══════════════════════════════════════════════════════════════════════════════
router.post('/api/admin/leads/:id/convert', requireAuth, requireAdminOrStaff, requirePermission('manage_leads'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const leadId = req.params.id;
    const tenantId = req.tenantId;
    const requestedCourseId = req.body?.courseId ? String(req.body.courseId) : null;
    const requestedAccess = ['full', 'limited', 'preview'].includes(req.body?.accessMode) ? req.body.accessMode : 'full';
    await conn.beginTransaction();
    transactionStarted = true;
    // 1. Fetch lead
    const [[lead]] = await conn.query(
      `SELECT id, client_code, name, email, phone, source, status, lead_type, branch,
       interest_level, interested_course_ids_json, enrolled_course_id, deal_value,
       assigned_sales_id, assigned_sales_name, assigned_cs_id, assigned_cs_name,
       notes, last_follow_up, next_follow_up_date, crm_json, hidden, score, created_at
       FROM leads WHERE id=? AND tenant_id=? AND hidden=0 LIMIT 1 FOR UPDATE`, [leadId, tenantId]);
    if (!lead) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'العميل المحتمل ده مش موجود أو اتنقل — حدّث الصفحة وابحث عنه تاني.', code: 'LEAD_NOT_FOUND' });
    }
    // Within the caller's own leads, whatever the role — this checked a sales
    // rep's ownership and nobody else's, so any other role holding manage_leads
    // could turn any lead in the institute into a customer.
    const convertScope = leadScope(req, 'l');
    const [[inScope]] = convertScope.none ? [[null]] : await conn.query(
      `SELECT l.id FROM leads l WHERE l.tenant_id=? AND l.id=?${convertScope.sql} LIMIT 1`,
      [tenantId, leadId, ...convertScope.params]);
    if (!inScope) {
      await conn.rollback(); transactionStarted = false;
      return res.status(403).json({ error: 'غير مصرح: يمكنك فقط تحويل الليدز المعيّنة لك' });
    }
    // A collection officer's new customer is not added until the manager has
    // seen the money: «لا يضاف حتي يراجع تحويله ومدفوعاته من حساب المسئول».
    // That is a booking, which goes to review — not this free conversion.
    if (isCollectionJob(req.staffRecord?.role)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(403).json({
        error: 'العميل الجديد من حساب التحصيل بيتسجل بحجز ودفعة، والمسئول بيراجع التحويل ويعتمده — استخدم «حجز / دفعة».',
        code: 'COLLECTION_BOOKING_REQUIRED',
      });
    }

    // 2. Check already converted — return existing subscriber if matched
    const selectedCourseId = requestedCourseId || lead.enrolled_course_id || null;
    if (selectedCourseId) {
      const [[course]] = await conn.query(
        'SELECT id FROM courses WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
        [selectedCourseId, tenantId]
      );
      if (!course) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: 'الكورس المختار مش موجود — حدّث الصفحة واختاره تاني.', code: 'COURSE_NOT_FOUND' });
      }
    }

    // Deleted customers must not match here. Reusing one would point the
    // converted lead at a customer record the app treats as gone: the
    // conversion reports success and the customer never appears. This is the
    // same "does this lead already have a customer" question the reconcile
    // checks ask, and they exclude deleted rows too.
    //
    // The empty-string defaults below are why the blank arms matter: a lead
    // with no email would otherwise match any subscriber whose email is blank.
    //
    // The number is compared by identity, as either of the client's numbers: the
    // lead held «+20 101…» and the client 1012345678, so this missed, the check
    // below then answered «الرقم مستخدم», and the lead could never be closed. The
    // client holding the number is this same person unless both carry an email
    // and the two differ — then it is somebody else on a shared (family) number,
    // and the refusal below names them.
    const leadSpellings = spellingsOf(lead.phone);
    const [[existingSub]] = await conn.query(
      `SELECT id FROM subscribers
       WHERE tenant_id=? AND deleted_at IS NULL
         AND (lead_id=?
              OR (?<>'' AND LOWER(TRIM(email))=LOWER(?))
              OR (${leadSpellings.length ? '(phone IN (?) OR phone2 IN (?))' : '0'}
                  AND (?='' OR email IS NULL OR TRIM(email)='' OR LOWER(TRIM(email))=LOWER(?))))
       ORDER BY lead_id<=>? DESC
       LIMIT 1 FOR UPDATE`,
      [tenantId, leadId, lead.email || '', lead.email || '',
        ...(leadSpellings.length ? [leadSpellings, leadSpellings] : []),
        String(lead.email || '').trim(), String(lead.email || '').trim(), leadId]
    );
    if (existingSub) {
      await conn.query(
        'UPDATE subscribers SET lead_id=COALESCE(lead_id,?), updated_at=NOW() WHERE id=? AND tenant_id=?',
        [leadId, existingSub.id, tenantId]
      );
      await followClientIdentity(conn, { tenantId, subscriberId: existingSub.id });
      await transitionLead({
        tenantId, leadId, toStatus: 'converted', db: conn,
        actor: req.user?.email || 'admin',
        metadata: {
          subscriberId: existingSub.id,
          existingSubscriber: true,
          selectedCourseId,
          entitlementDeferredUntilPayment: Boolean(selectedCourseId),
        },
      });
      await conn.commit(); transactionStarted = false;
      return res.json({ ok: true, subscriber_id: existingSub.id, already_existed: true });
    }

    // 3. Validate required fields
    //
    // This demanded an email. 26,816 of the 27,236 live leads do not have one —
    // the institute takes almost every lead over WhatsApp — so «تحويل لعميل»
    // answered «يجب أن يكون للليد بريد إلكتروني» to 98% of the people it was
    // built for, and the desk had to invent an address to get past it.
    //
    // Nothing downstream actually needed the address. users.email is nullable,
    // users.phone carries its own unique key, and signing in by number is the
    // main route in (see POST /api/auth/login, which resolves a non-email
    // identifier through normalizeWhatsAppNumber). What is required is a name
    // and *some* identity, so the customer can be reached and can log in.
    // An address without its @ or its dot is nobody's mailbox: it is not made a login, nor the client's email (2 Dec 2026, kenzymoamen944gmail.com).
    const typedEmail = String(lead.email || '').toLowerCase().trim();
    const normEmail = EMAIL_RE.test(typedEmail) ? typedEmail : '';
    if (!lead.name || !String(lead.name).trim()) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'يجب أن يكون للّيد اسم قبل التحويل' });
    }
    // Reserved before the INSERT: users.phone is UNIQUE per tenant, and a
    // number already linked to somebody else comes back null rather than
    // taking the whole conversion down on a duplicate key.
    const phoneForUser = await claimWhatsAppIdentity(conn, { tenantId, phone: lead.phone });
    if (!normEmail && !phoneForUser) {
      await conn.rollback(); transactionStarted = false;
      const owned = await findAccountByPhone(conn, { tenantId, phone: lead.phone });
      return res.status(400).json({
        error: owned
          ? 'رقم الواتساب ده مربوط بحساب تاني بالفعل — راجع العميل الموجود أو غيّر الرقم'
          : 'محتاج إيميل أو رقم واتساب صحيح قبل التحويل',
      });
    }

    // One number, one client: «ونمنع اي تكرار» — whoever already holds this number, as their first or second.
    const holder = await clientHoldingPhone(conn, { tenantId, phones: [lead.phone] });
    if (holder) {
      await conn.rollback(); transactionStarted = false;
      const refusal = phoneInUse(holder);
      return res.status(refusal.status).json(refusal.body);
    }

    // 4. Generate subscriber ID + ensure client_code
    const subId = uuidv4();
    let clientCode = lead.client_code || null;
    if (!clientCode) {
      try { clientCode = await getNextClientCode(conn, tenantId); } catch (_) {}
    }

    // 4b. Create user account so the subscriber can log in.
    //
    // Either identity finds an existing account, and either is enough to make
    // a new one. The email column stays NULL rather than empty for a
    // phone-only customer: the unique key is on (tenant_id, email), so a
    // second empty string would collide with the first.
    let tempPass = null;
    let isNewUser = false;
    let existingUser = null;
    // A lead that asked for a stopped branch stays a lead (the owner keeps those to call when it opens, 18 Nov 2026) and is not made a client there
    // (26 Nov 2026: «التجمع واقف … ممنوع تبعتله عملاء»): its branch is changed to a working one first.
    if (lead.branch && await isBranchDisabled(lead.branch, req.tenantId, conn)) {
      await conn.rollback().catch(() => {});
      return res.status(400).json({ error: STOPPED_BRANCH_MESSAGE, code: 'BRANCH_DISABLED' });
    }
    // A lead carrying a staff member's address is not turned into a login for
    // it (lib/staffEmailGuard.js) — the new account would be that staff member.
    if (normEmail && await staffOwnsEmail(conn, req.tenantId, normEmail, ADMIN_EMAILS)) {
      await conn.rollback().catch(() => {});
      return res.status(STAFF_EMAIL_REFUSAL.status).json(STAFF_EMAIL_REFUSAL.body);
    }
    if (normEmail) {
      [[existingUser]] = await conn.query('SELECT id FROM users WHERE tenant_id=? AND LOWER(TRIM(email))=? LIMIT 1', [req.tenantId, normEmail]);
    }
    if (!existingUser) existingUser = await findAccountByPhone(conn, { tenantId, phone: lead.phone });
    if (!existingUser) {
      tempPass = generateTemporaryPassword();
      const hash = await bcrypt.hash(tempPass, 12);
      await conn.query(
        // The lead's number, as the sales team has it: proven, so the account is that client's (lib/autoLinkAccounts.js).
        'INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active, phone_verified_at) VALUES (?,?,?,?,?,?,?,1,IF(? IS NULL, NULL, NOW()))',
        [uuidv4(), req.tenantId, normEmail || null, phoneForUser, hash, sanitize(lead.name, 300), 'user', phoneForUser]
      );
      isNewUser = true;
    }

    // 5. Resolve collection staff
    let csId = lead.assigned_cs_id || null;
    let csName = lead.assigned_cs_name || null;
    if (!csId) {
      const rep = await pickCollectionOfficer(pool, req.tenantId, { market: subscriberMarket({ branch: lead.branch }), branch: lead.branch, registeredBy: req.staffRecord?.id });
      if (rep) { csId = rep.id; csName = rep.name; }
    }

    // 6. Map lead → subscriber fields

    const branch = (lead.branch && VALID_BRANCHES.has(lead.branch)) ? lead.branch : 'ONLINE_EGYPT';
    const branchId = branchIdForBranch(branch);
    // Build crm_json from lead fields
    const crmJson = {
      source: lead.source || null,
      leadType: lead.lead_type || null,
      interestLevel: lead.interest_level || null,
      assignedSalesId:   lead.assigned_sales_id   || null,
      assignedSalesName: lead.assigned_sales_name || null,
      assignedCollectionId:   csId,
      assignedCollectionName: csName,
      notes: lead.notes || null,
      interestedCourseIds: (() => {
        try { return JSON.parse(lead.interested_course_ids_json || '[]'); } catch { return []; }
      })(),
      selectedCourseId,
      convertedFromLeadId: leadId,
      convertedAt: new Date().toISOString(),
    };

    // 7. Insert subscriber
    await conn.query(
      `INSERT INTO subscribers
         (id, client_code, lead_id, name, email, phone, is_active,
          branch, assigned_sales_id, assigned_sales_name,
          assigned_cs_id, assigned_cs_name, notes, crm_json,
          source, tenant_id, branch_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,NOW(),NOW())`,
      [
        subId, clientCode, leadId,
        sanitize(lead.name, 300),
        normEmail || null,
        toIdentity(lead.phone) || null,
        branch,
        lead.assigned_sales_id || null, lead.assigned_sales_name || null,
        csId, csName,
        sanitize(lead.notes, 2000) || null,
        JSON.stringify(crmJson),
        lead.source || 'lead_conversion',
        tenantId,
        branchId,
      ]
    );

    // Course selection is intent, not access. The canonical paid/manual
    // payment workflow grants the entitlement in the same transaction as its
    // journal entry; CRM conversion must never unlock LMS content by itself.

    // 8. Mark lead as CONVERTED and link to subscriber
    await transitionLead({
      tenantId, leadId, toStatus: 'converted', db: conn,
      actor: req.user?.email || 'admin',
      reason: `Lead converted to subscriber: ${clientCode || subId}`,
      metadata: {
        subscriberId: subId,
        selectedCourseId,
        requestedAccess,
        entitlementDeferredUntilPayment: Boolean(selectedCourseId),
      },
    });

    // 9. Log timeline event
    await logLeadEvent(leadId, 'converted',
      `تم تحويله إلى مشترك — كود: ${clientCode || subId}`,
      { subscriber_id: subId, converted_by: req.user?.email || 'admin' },
      tenantId,
      conn
    );

    // 10. Log activity
    await conn.query(
      'INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor) VALUES (?,?,?,?,?,?,?)',
      [uuidv4(), req.tenantId, 'lead_converted', 'leads', leadId,
       `تحويل ليد → مشترك: ${lead.name}`, req.user?.email || 'admin']
    ).catch(() => {});

    await conn.commit();
    transactionStarted = false;

    // 12. Post-commit: send WhatsApp welcome + enqueue registration sequence
    // Queued, once per converted lead: retried by the outbox, not lost here.
    const welcomeTo = require('../../../lib/phoneNumber').toDialable(lead.phone);
    if (welcomeTo) {
      require('../../../lib/outbox').enqueue({
        channel: 'whatsapp', recipient: welcomeTo, tenantId, refType: 'lead', refId: lead.id,
        dedupeKey: `lead-converted-wa:${lead.id}`,
        payload: { message: `أهلاً ${lead.name} 🎉\nتم تفعيل اشتراكك في معهد الدراسات النفسية.\nيسعدنا انضمامك لأسرتنا. 💚`, category: 'crm' },
      }).catch(error => logger.warn('[lead-convert] WhatsApp welcome not queued', { error: error.message }));
    }
    if (lead.email) {
      enqueueEmailSequence({ tenantId, triggerEvent: 'enrollment', recipientEmail: lead.email, recipientName: lead.name }).catch(error => logger.warn('[lead-convert] sequence enqueue failed', { error: error.message }));
    }
    // Send login credentials email if new user account was created.
    // Only where there is an address to send it to — a phone-only customer
    // signs in with the number, and mailing an empty recipient throws.
    if (isNewUser && tempPass && normEmail) {
      mailer.sendMail({
        tenantId,
        from: `"معهد الدراسات النفسية" <${process.env.SMTP_USER || 'info@mahadnafsy.com'}>`,
        to: normEmail,
        subject: 'تم تفعيل حسابك — معهد الدراسات النفسية',
        html: `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
          <h2 style="color:#7c3aed;text-align:center;">معهد الدراسات النفسية</h2>
          <p>مرحباً <strong>${escapeHtml(lead.name)}</strong>،</p>
          <p>يسعدنا إبلاغك بأنه تم تحويلك إلى مشترك فعّال في منصتنا. إليك بيانات الدخول:</p>
          <div style="background:#f5f3ff;border:2px solid #7c3aed;border-radius:8px;padding:16px;text-align:center;margin:16px 0;">
            <p style="margin:0 0 6px;color:#6b7280;font-size:13px;">البريد الإلكتروني</p>
            <strong style="color:#1f2937;">${escapeHtml(normEmail)}</strong>
            <p style="margin:12px 0 6px;color:#6b7280;font-size:13px;">كلمة المرور المؤقتة</p>
            <span style="font-family:monospace;font-size:26px;font-weight:bold;color:#7c3aed;letter-spacing:4px;">${tempPass}</span>
          </div>
          <p>يرجى تغيير كلمة المرور بعد أول تسجيل دخول.</p>
          <a href="https://mahadnafsy.com/login" style="display:inline-block;background:#7c3aed;color:#fff;text-decoration:none;padding:10px 24px;border-radius:8px;font-weight:bold;">الدخول للمنصة ←</a>
          <p style="color:#9ca3af;font-size:12px;margin-top:24px;">معهد الدراسات النفسية — mahadnafsy.com</p>
        </div>`,
      }).catch(e => logger.warn('[lead-convert] credentials email failed:', e.message));
    }
    createNotification('subscriber', '🎉 تحويل ليد → مشترك',
      `${lead.name} تم تحويله من ليد إلى مشترك`,
      { subscriberId: subId, leadId }, tenantId
    ).catch(() => {});

    res.json({ ok: true, subscriber_id: subId, client_code: clientCode, already_existed: false });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[lead-convert]', e.message);
    sendRouteError(res, e);
  } finally { conn.release(); }
});

// POST /api/admin/migrate-branches — one-time migration to normalize old branch values

// GET /api/admin/leads?limit=500&offset=0
// The score formula lives in lib/leadScoreSql.js — shared with the job that
// keeps leads.score current — so the two can never disagree.

module.exports = router;
