'use strict';

const express = require('express');
const { consultationClock } = require('../../lib/consultationRequests');
const { OPEN_URGENT_SQL, PROMISE_MINUTES, isOverdueUrgent } = require('../../lib/urgentConsultations');
const router = express.Router();
const logger = require('../../lib/logger');
const { pool } = require('../../lib/db');
const { tryJson, parseLimit, parseOffset } = require('../../lib/helpers');
const { cairoToday } = require('../../lib/dates');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission } = require('../../middleware/auth');
const { LECTURER_JOB_ROLES } = require('../../constants/permissions');

router.get('/api/staff/me/preferences', requireAuth, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) return res.status(400).json({ error: 'Tenant context required' });
    const email = String(req.user?.email || '').toLowerCase().trim();
    if (!email) return res.status(400).json({ error: 'No email in token' });
    const [[row]] = await pool.query(
      'SELECT preferences_json FROM staff WHERE tenant_id=? AND LOWER(TRIM(email))=? AND is_active=1 LIMIT 1',
      [tenantId, email]
    );
    // An owner or super-admin signed in by email has no staff row, and personal
    // preferences for such an account are legitimately empty — that is "nothing
    // set", not "not found". Answering 404 put one on every dashboard load for
    // those accounts: noise in the log, and a false alarm to anything watching
    // the error rate.
    if (!row) return res.json({});
    res.json(row.preferences_json ? tryJson(row.preferences_json, {}) : {});
  } catch (error) {
    logger.error('[staff-preferences]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/staff/me/preferences', requireAuth, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) return res.status(400).json({ error: 'Tenant context required' });
    const email = String(req.user?.email || '').toLowerCase().trim();
    if (!email) return res.status(400).json({ error: 'No email in token' });
    const body = req.body || {};
    const preferences = {
      waNumber: typeof body.waNumber === 'string' ? body.waNumber.slice(0, 30) : '',
      waTemplates: Array.isArray(body.waTemplates) ? body.waTemplates.slice(0, 50).map((template) => ({
        id: String(template?.id || '').slice(0, 80),
        title: String(template?.title || '').slice(0, 120),
        body: String(template?.body || '').slice(0, 4000),
      })).filter((template) => template.id && template.title) : [],
      customTags: Array.isArray(body.customTags) ? body.customTags.slice(0, 100).map(tag => String(tag).slice(0, 40)) : [],
    };
    const [result] = await pool.query(
      'UPDATE staff SET preferences_json=? WHERE tenant_id=? AND LOWER(TRIM(email))=? AND is_active=1',
      [JSON.stringify(preferences), tenantId, email]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Staff not found' });
    res.json({ ok: true });
  } catch (error) {
    logger.error('[staff-preferences]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/api/admin/consultations', requireAuth, requireAdminOrStaff, requirePermission('view_consultations'), async (req, res) => {
  try {
    const limit = parseLimit(req.query.limit, 500, 2000);
    // A lecturer, trainer, consultant or expert reads their OWN consultations here, never everyone's: this list carries every client's name, phone,
    // e-mail and the notes of the session, and it went to their account in full (500 rows of other lecturers' clients on every page load).
    const lecturerJob = LECTURER_JOB_ROLES.has(String(req.staffRecord?.role || '').toLowerCase()) && !req.isSuperAdmin;
    const ownOnly = lecturerJob ? 'AND c.therapist_id IN (SELECT id FROM therapists WHERE tenant_id=c.tenant_id AND staff_id=?)' : '';
    // ?paged=1 answers { rows, total, counts } a page at a time for the bookings screen (?view=pending|upcoming|completed|cancelled|all, ?q=, ?therapist=, ?limit= default 50, most 200,
    // ?offset=); the counts are over every booking in reach. Without it the list is the newest ?limit= (500) as before, which the calendar and the other screens read.
    const paged = req.query.paged === '1';
    const view = ['pending', 'upcoming', 'completed', 'cancelled'].includes(String(req.query.view)) ? String(req.query.view) : 'all';
    const reach = lecturerJob ? [req.tenantId, req.staffRecord.id] : [req.tenantId];
    const dayStart = `${cairoToday()} 00:00:00`;
    const filters = []; const filterParams = [];
    if (paged) {
      // An open urgent request («عاجلة خلال 60 دقيقة», lib/urgentConsultations.js) is the desk's until it is done, confirmed or not: it is listed under
      // «طلبات جديدة» and not under «القادمة», whose date it never had — one from 26 Oct sat «مؤكدة» where only «الكل» showed it (17 Dec 2026 live test).
      if (view === 'upcoming') { filters.push(`c.status IN ('CONFIRMED','SCHEDULED') AND (c.session_date IS NULL OR c.session_date >= ?) AND NOT ${OPEN_URGENT_SQL}`); filterParams.push(dayStart); }
      else if (view === 'pending') filters.push(`(c.status = 'PENDING' OR ${OPEN_URGENT_SQL})`);
      else if (view !== 'all') { filters.push('c.status = ?'); filterParams.push(view.toUpperCase()); }
      if (req.query.therapist) { filters.push('c.therapist_id = ?'); filterParams.push(String(req.query.therapist)); }
      const term = String(req.query.q || '').trim().slice(0, 80);
      if (term) {
        const like = `%${term.replace(/[\\%_]/g, match => `\\${match}`)}%`;
        filters.push('(c.client_name LIKE ? OR c.client_phone LIKE ? OR c.client_email LIKE ? OR t.name LIKE ?)'); filterParams.push(like, like, like, like);
      }
    }
    const fromWhere = `FROM consultations c
         LEFT JOIN therapists t ON t.id=c.therapist_id
         LEFT JOIN orders o ON o.id=c.order_id AND o.tenant_id=c.tenant_id
        WHERE c.tenant_id=? AND c.deleted_at IS NULL ${ownOnly}${filters.length ? ` AND ${filters.join(' AND ')}` : ''}`;
    const [rows] = await pool.query(
      `SELECT c.*, t.name AS t_name, t.specialty AS t_specialty, o.status AS order_status
         ${fromWhere}
        ORDER BY ${paged && view === 'pending' ? `${OPEN_URGENT_SQL} DESC, ` : ''}c.created_at DESC${paged ? ', c.id DESC' : ''} LIMIT ?${paged ? ' OFFSET ?' : ''}`,
      [...reach, ...filterParams, paged ? parseLimit(req.query.limit, 50, 200) : limit, ...(paged ? [parseOffset(req.query.offset)] : [])]
    );
    // Requests booked before checkout opened a consultation: the order is all
    // there is, so it is listed as a request waiting for payment rather than
    // left where the desk never looks.
    const waitingWanted = !lecturerJob && (!paged || (['pending', 'all'].includes(view) && !req.query.therapist && !String(req.query.q || '').trim() && parseOffset(req.query.offset) === 0));
    const [waiting] = !waitingWanted ? [[]] : await pool.query(
      `SELECT o.id, o.customer_name, o.customer_email, o.customer_phone, o.amount, o.currency,
              o.notes, o.item_title, o.branch_id, o.subscriber_id, o.created_at
         FROM orders o
        WHERE o.tenant_id=? AND o.type='CONSULTATION' AND o.status='pending' AND o.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM consultations c WHERE c.tenant_id=o.tenant_id AND c.order_id=o.id)
          AND o.item_title NOT LIKE '%اختبار%'
        ORDER BY o.created_at DESC LIMIT 200`,
      [req.tenantId]
    );
    // Mapped, like the therapist portal already does with this same table.
    //
    // These rows went out raw while every consultations screen in the admin
    // reads camelCase, so client, doctor and type all drew «—», the date read
    // «بدون تاريخ», the calendar was empty in every month, and «تأكيد» never
    // appeared. The status and session type are lower-cased for the same
    // reason: both enums are stored upper case and every screen compares them
    // in lower, so the counts on «القادمة» and its filters all read zero.
    const answer = rows.map(row => ({
      id: row.id,
      clientName: row.client_name,
      clientEmail: row.client_email || undefined,
      clientPhone: row.client_phone || undefined,
      therapistId: row.therapist_id,
      therapistName: row.t_name || undefined,
      therapistSpecialty: row.t_specialty || undefined,
      sessionType: String(row.session_type || 'INDIVIDUAL').toLowerCase(),
      sessionDate: row.session_date,
      slotId: row.slot_id || undefined,
      timezone: row.timezone || undefined,
      status: String(row.status || 'PENDING').toLowerCase(),
      notes: row.notes || '',
      amount: row.amount === null ? undefined : Number(row.amount),
      currency: row.currency || undefined,
      sessionDurationMinutes: row.session_duration_minutes || undefined,
      meetingLink: row.meeting_link || undefined,
      subscriberId: row.subscriber_id || undefined,
      branchId: row.branch_id || undefined,
      createdAt: row.created_at,
      // session_date holds the hour the customer picked, Cairo's wall clock,
      // not an instant; the driver builds its Date on the process clock, so the
      // hour is read back the same way. 00:00 is a booking with no hour.
      sessionTime: consultationClock(row),
      orderId: row.order_id || undefined,
      paidAt: row.paid_at || undefined,
      source: row.source || undefined,
      awaitingPayment: Boolean(row.order_id) && !row.paid_at && String(row.order_status || '').toLowerCase() !== 'paid',
      // Open and past the hour the site promises: drawn red and first.
      overdueUrgent: isOverdueUrgent({ source: row.source, status: row.status, createdAt: row.created_at }),
    })).concat(waiting.map(order => {
      const notes = (() => { try { return JSON.parse(order.notes || '{}') || {}; } catch { return {}; } })();
      const legacy = notes.consultationData || {};
      const express = String(notes.subtype || legacy.sessionType || '').toLowerCase() === 'express';
      return {
        id: `order:${order.id}`,
        clientName: order.customer_name || legacy.clientName || 'عميل',
        clientEmail: order.customer_email || undefined,
        clientPhone: order.customer_phone || legacy.clientPhone || undefined,
        therapistId: notes.therapistId || legacy.therapistId || undefined,
        sessionType: 'individual',
        sessionDate: notes.sessionDate || legacy.sessionDate || order.created_at,
        status: 'pending',
        notes: order.item_title || '',
        amount: Number(order.amount) || undefined,
        currency: order.currency || undefined,
        subscriberId: order.subscriber_id || undefined,
        branchId: order.branch_id || undefined,
        createdAt: order.created_at,
        orderId: order.id,
        source: express ? 'site_express' : 'site_regular',
        awaitingPayment: true,
        orderOnly: true,
      };
    }));
    if (!paged) return res.json(answer);
    const waitingRows = answer.slice(rows.length);
    const waitingMatch = !String(req.query.q || '').trim() && !req.query.therapist && ['pending', 'all'].includes(view);
    const [[waitingStat]] = lecturerJob ? [[{ n: 0 }]] : await pool.query(
      "SELECT COUNT(*) AS n FROM orders o WHERE o.tenant_id=? AND o.type='CONSULTATION' AND o.status='pending' AND o.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM consultations c WHERE c.tenant_id=o.tenant_id AND c.order_id=o.id) AND o.item_title NOT LIKE '%اختبار%'", [req.tenantId]);
    const waitingTotal = Math.min(Number(waitingStat.n) || 0, 200);
    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total, COALESCE(SUM(c.status='PENDING' OR ${OPEN_URGENT_SQL}), 0) AS pending, COALESCE(SUM(c.status='COMPLETED'), 0) AS completed, COALESCE(SUM(c.status='CANCELLED'), 0) AS cancelled,
              COALESCE(SUM(c.status IN ('CONFIRMED','SCHEDULED') AND (c.session_date IS NULL OR c.session_date >= ?) AND NOT ${OPEN_URGENT_SQL}), 0) AS upcoming,
              COALESCE(SUM(${OPEN_URGENT_SQL} AND c.created_at < DATE_SUB(NOW(), INTERVAL ${PROMISE_MINUTES} MINUTE)), 0) AS overdueUrgent
         FROM consultations c WHERE c.tenant_id=? AND c.deleted_at IS NULL ${ownOnly}`, [dayStart, ...reach]);
    const [[filtered]] = await pool.query(`SELECT COUNT(*) AS n ${fromWhere}`, [...reach, ...filterParams]);
    res.json({
      rows: [...answer.slice(0, rows.length), ...(parseOffset(req.query.offset) === 0 ? waitingRows : [])],
      total: Number(filtered.n) + (waitingMatch ? waitingTotal : 0),
      counts: { all: Number(count.total) + waitingTotal, pending: Number(count.pending) + waitingTotal, upcoming: Number(count.upcoming), completed: Number(count.completed), cancelled: Number(count.cancelled), overdueUrgent: Number(count.overdueUrgent) },
    });
  } catch (error) {
    logger.error('[admin-consultations]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
