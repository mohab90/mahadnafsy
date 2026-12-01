'use strict';
const { dueOn } = require('../../lib/leadFollowUps');
const logger = require('../../lib/logger');
const { escapeHtml } = require('../../lib/html');
const { uuidv4 } = require('../../lib/id');
const { pool } = require('../../lib/db');
const { mailer, sendEmail } = require('../../lib/email');
const { toDialable } = require('../../lib/phoneNumber');
const { requireAuth, requireAdmin, requireSuperAdmin, requireAdminOrStaff } = require('../../middleware/auth');
const { DEFAULT_TENANT } = require('../../middleware/tenantContext');
const { logLoginAttempt } = require('../../lib/loginAudit');
const { createNotification } = require('../../lib/notification');
const { cairoToday, addDaysToDateOnly, cairoDayBoundsUtc, cairoDayStartUtc, msUntilCairoTime } = require('../../lib/dates');
const { paymentEgpSql } = require('../../lib/paymentEgp');

const { forEachActiveTenant } = require('../../lib/scheduledTenants');

async function logLogin(userId, email, req, status, failureReason = null) {
  return logLoginAttempt({ userId, email, req, status, failureReason });
}

// GET /api/admin/security/login-history?limit=50&email=&status=

/**
 * Run a job for every tenant at HH:00 on Cairo's clock, every day.
 *
 * Re-armed after each run rather than repeated every 24 hours, which drifts an
 * hour each time Egypt changes its clocks. The re-arm looks a minute ahead, so
 * a timer that fires a hair early cannot find "today's 07:00" still to come
 * and run the job twice.
 */
function dailyAtCairo(hour, label, run) {
  const arm = lookAheadMs => {
    const ms = msUntilCairoTime(hour, 0, new Date(Date.now() + lookAheadMs)) + lookAheadMs;
    setTimeout(() => {
      forEachActiveTenant(run);
      arm(60 * 1000);
    }, ms).unref?.();
    logger.info(`[${label}] scheduled — next run at ${String(hour).padStart(2, '0')}:00 Cairo, in ${Math.round(ms / 3600000)}h`);
  };
  arm(0);
}

async function sendDailyReport(tenantId = DEFAULT_TENANT) {
  try {
    const today = cairoToday();
    const yesterday = addDaysToDateOnly(cairoToday(), -1);
    // created_at is a UTC instant; today is a Cairo day. Comparing the two
    // directly counted from 02:00/03:00 Cairo to the same hour the next day.
    const [dayStart, dayEnd] = cairoDayBoundsUtc(today);
    const monthStart = cairoDayStartUtc(`${today.slice(0, 7)}-01`);

    const [[{ revenue }]] = await pool.query(
      `SELECT COALESCE(SUM(${paymentEgpSql('payments')}),0) AS revenue FROM payments WHERE tenant_id=? AND status='paid' AND date >= ? AND date < ? AND deleted_at IS NULL`, [tenantId, dayStart, dayEnd]);
    const [[{ new_leads }]] = await pool.query(
      `SELECT COUNT(*) AS new_leads FROM leads WHERE tenant_id=? AND created_at >= ? AND created_at < ?`, [tenantId, dayStart, dayEnd]);
    const [[{ new_clients }]] = await pool.query(
      `SELECT COUNT(*) AS new_clients FROM subscribers WHERE tenant_id=? AND created_at >= ? AND created_at < ?`, [tenantId, dayStart, dayEnd]);
    const [[{ pending_payments }]] = await pool.query(
      `SELECT COUNT(*) AS pending_payments FROM payments WHERE tenant_id=? AND status='pending' AND amount > 0 AND deleted_at IS NULL`, [tenantId]);
    const [[{ failed_logins }]] = await pool.query(
      `SELECT COUNT(*) AS failed_logins FROM login_history WHERE tenant_id=? AND status='failed' AND created_at >= ? AND created_at < ?`, [tenantId, dayStart, dayEnd]).catch(() => [[{ failed_logins: 0 }]]);
    const [[{ month_revenue }]] = await pool.query(
      `SELECT COALESCE(SUM(${paymentEgpSql('payments')}),0) AS month_revenue FROM payments WHERE tenant_id=? AND status='paid' AND date >= ? AND deleted_at IS NULL`, [tenantId, monthStart]);

    // Get admin emails from DB settings
    const [adminStaff] = await pool.query(`SELECT email FROM staff WHERE tenant_id=? AND UPPER(role)='ADMIN' AND email IS NOT NULL LIMIT 5`, [tenantId]).catch(() => [[]]);

    if (!adminStaff.length) return;

    // This used to read a `settings` table that does not exist in this schema.
    // The statement threw on every run and the .catch turned it into {}, so the
    // environment below is what has actually configured the mailer all along —
    // it just took a failed query each time to get there.
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER) return;

    // secure has to follow the port: 465 is implicit TLS, and asking for
    // STARTTLS there never connects. lib/email.js has always done this; this
    // copy hard-coded false, so the daily report could not have been delivered
    // on the configured port even with working credentials.
    const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
    const transporter = require('nodemailer').createTransport({
      host: process.env.SMTP_HOST,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    const html = `
      <div dir="rtl" style="font-family:Cairo,Arial,sans-serif;max-width:600px;margin:auto;padding:24px;background:#f8fafc;border-radius:12px;">
        <h2 style="color:#6C63FF;margin-bottom:4px;">📊 التقرير اليومي — ${today}</h2>
        <p style="color:#64748b;font-size:13px;margin-bottom:24px;">ملخص أداء المعهد النفسي</p>
        <table style="width:100%;border-collapse:collapse;">
          <tr style="background:#6C63FF;color:#fff;">
            <th style="padding:10px;text-align:right;">المؤشر</th>
            <th style="padding:10px;text-align:right;">اليوم</th>
          </tr>
          <tr style="background:#fff;"><td style="padding:10px;border-bottom:1px solid #f1f5f9;">💰 الإيرادات</td><td style="padding:10px;border-bottom:1px solid #f1f5f9;font-weight:bold;color:#16a34a;">${Number(revenue).toLocaleString('ar-EG-u-nu-latn')} ج.م</td></tr>
          <tr style="background:#f8fafc;"><td style="padding:10px;border-bottom:1px solid #f1f5f9;">👥 عملاء محتملون جدد</td><td style="padding:10px;border-bottom:1px solid #f1f5f9;font-weight:bold;">${new_leads}</td></tr>
          <tr style="background:#fff;"><td style="padding:10px;border-bottom:1px solid #f1f5f9;">✅ عملاء مسجلون جدد</td><td style="padding:10px;border-bottom:1px solid #f1f5f9;font-weight:bold;">${new_clients}</td></tr>
          <tr style="background:#f8fafc;"><td style="padding:10px;border-bottom:1px solid #f1f5f9;">⏳ مدفوعات معلقة</td><td style="padding:10px;border-bottom:1px solid #f1f5f9;font-weight:bold;color:#d97706;">${pending_payments}</td></tr>
          <tr style="background:#fff;"><td style="padding:10px;border-bottom:1px solid #f1f5f9;">🔴 محاولات دخول فاشلة</td><td style="padding:10px;border-bottom:1px solid #f1f5f9;font-weight:bold;color:${failed_logins >= 10 ? '#dc2626' : '#374151'};">${failed_logins}</td></tr>
          <tr style="background:#f8fafc;"><td style="padding:10px;">📈 إيرادات الشهر الحالي</td><td style="padding:10px;font-weight:bold;color:#6C63FF;">${Number(month_revenue).toLocaleString('ar-EG-u-nu-latn')} ج.م</td></tr>
        </table>
        <p style="color:#94a3b8;font-size:11px;margin-top:20px;text-align:center;">تم الإرسال تلقائياً من النظام — المعهد النفسي</p>
      </div>`;

    for (const admin of adminStaff) {
      await transporter.sendMail({
        from: process.env.SMTP_USER,
        to: admin.email,
        subject: `📊 تقرير يومي — ${today} | المعهد النفسي`,
        html,
      }).catch(e => logger.warn('[daily-report] send error:', e.message));
    }
    logger.info(`[daily-report] sent to ${adminStaff.length} admin(s)`);
  } catch (e) { logger.warn('[daily-report] error:', e.message); }
}

// Schedule: every day at 07:00 Cairo. It said «server time», and the server
// runs in UTC, so the report went out at 10:00 in summer and 09:00 in winter.
function scheduleDailyReport() {
  dailyAtCairo(7, 'daily-report', sendDailyReport);
}

// GET /api/admin/reports/daily-preview — preview what the daily report would look like

// pushAdminNotif() used to live here, writing into `admin_notifications` — a
// second, parallel notification table nothing in the admin UI ever read
// (NotifInboxMgmtTab.tsx was wired to yet a THIRD thing, the marketing-
// broadcast list — see NOT-01/NOT-03). createNotification() (lib/notification.js)
// writes the one real `notifications` table the header bell actually polls;
// callers below now use that instead.

// The scheduled reminders below queue their WhatsApp messages rather than
// sending them in the loop: retried, paced and visible in «رسايل العملاء»
// like every other message the system sends on its own.
function queueReminderWhatsApp({ tenantId, phone, message, category, dedupeKey }) {
  const recipient = toDialable(phone);
  if (!recipient) return;
  require('../../lib/outbox').enqueue({
    channel: 'whatsapp', recipient, tenantId, dedupeKey, payload: { message, category },
  }).catch(error => logger.warn('[reminders] WhatsApp not queued', error.message));
}

async function runFollowUpReminders(tenantId = DEFAULT_TENANT) {
  try {
    const today = cairoToday();
    // Leads due for follow-up today, as every screen counts them
    // (lib/leadFollowUps.js) — this read the column alone and took archived
    // leads with it, so the 08:00 message and the bell disagreed.
    const due = dueOn(today);
    const [leads] = await pool.query(`
      SELECT l.id, l.name, l.phone, l.email,
             l.next_follow_up_date, l.status, l.source, l.assigned_sales_id,
             st.name AS staff_name, st.phone AS staff_phone, st.email AS staff_email
      FROM leads l
      LEFT JOIN staff st ON st.id = l.assigned_sales_id AND st.tenant_id = l.tenant_id
      WHERE l.tenant_id = ?${due.sql}
      LIMIT 100`, [tenantId, ...due.params]);

    let sent = 0;
    // Batch-check which leads were already reminded today (1 query instead of N)
    const _fuKeys = leads.map(l => `followup_${l.id}_${today}`);
    const [_fuSentRows] = leads.length ? await pool.query(
      `SELECT ref_id FROM reminder_log WHERE tenant_id=? AND type='followup' AND ref_id IN (${_fuKeys.map(() => '?').join(',')}) AND sent_at >= ? AND sent_at < ?`, [tenantId, ..._fuKeys, ...cairoDayBoundsUtc(today)]
    ).catch(() => [[]]) : [[]];
    const _fuDone = new Set(_fuSentRows.map(r => r.ref_id));
    for (const lead of leads) {
      const logKey = `followup_${lead.id}_${today}`;
      if (_fuDone.has(logKey)) continue;

      // WhatsApp to assigned staff
      if (lead.staff_phone) {
        const msg = `🔔 تذكير متابعة\nالعميل المحتمل: ${lead.name}\nالهاتف: ${lead.phone || '—'}\nالمصدر: ${lead.source || '—'}\nالحالة: ${lead.status || '—'}\n\nيرجى التواصل اليوم 📞`;
        // Through the outbox, keyed like the reminder log: a second run on the
        // same day (a restart, a second process) queues nothing new.
        queueReminderWhatsApp({ tenantId, phone: lead.staff_phone, message: msg, category: 'staff_alert', dedupeKey: `${logKey}:staff` });
      }

      // Email to assigned staff
      if (lead.staff_email) {
        mailer.sendMail({
          tenantId,
          from: process.env.SMTP_FROM || process.env.SMTP_USER,
          to: lead.staff_email,
          subject: `🔔 تذكير متابعة — ${lead.name}`,
          html: `<div dir="rtl" style="font-family:Arial;padding:16px;background:#f8fafc;border-radius:8px;">
            <h3 style="color:#6C63FF;">تذكير متابعة عميل محتمل</h3>
            <table style="border-collapse:collapse;width:100%">
              <tr><td style="padding:6px 12px;font-weight:bold;">الاسم</td><td style="padding:6px 12px;">${escapeHtml(lead.name)}</td></tr>
              <tr style="background:#fff"><td style="padding:6px 12px;font-weight:bold;">الهاتف</td><td style="padding:6px 12px;">${escapeHtml(lead.phone || '—')}</td></tr>
              <tr><td style="padding:6px 12px;font-weight:bold;">الحالة</td><td style="padding:6px 12px;">${escapeHtml(lead.status || '—')}</td></tr>
              <tr style="background:#fff"><td style="padding:6px 12px;font-weight:bold;">المصدر</td><td style="padding:6px 12px;">${escapeHtml(lead.source || '—')}</td></tr>
            </table>
            <p style="color:#94a3b8;font-size:12px;margin-top:16px;">أُرسل تلقائياً — المعهد النفسي</p>
          </div>`,
        }).catch(() => {});
      }

      // To the rep whose follow-up it is, as one line for the day; to
      // management only while the lead has nobody.
      createNotification('info', '📞 متابعات النهارده', `${lead.name} — موعد متابعته النهارده`,
        { link: '/dashboard?tab=leads', leadId: lead.id, lastName: lead.name }, tenantId, lead.assigned_sales_id || null,
        { coalesceMinutes: 24 * 60, summarize: (count, data) => `عندك ${count} متابعة النهارده — آخرهم ${data.lastName || 'ليد'}` }
      ).catch(() => {});

      // Log to avoid re-send
      pool.query(`INSERT IGNORE INTO reminder_log (type, ref_id, tenant_id) VALUES ('followup', ?, ?)`, [logKey, tenantId]).catch(() => {});
      sent++;
    }
    if (sent > 0) logger.info(`[followup-reminders] sent ${sent} reminder(s) for ${today}`);
  } catch (e) { logger.warn('[followup-reminders] error:', e.message); }
}

// Run daily at 08:00 Cairo (was 08:00 UTC — 11:00 in a Cairo summer).
function scheduleFollowUpReminders() {
  dailyAtCairo(8, 'followup-reminders', runFollowUpReminders);
}

// Every open ticket in the system had passed its first-response window, which
// is what happens when nothing ever raises its hand: a ticket that breaches its
// SLA looks exactly like one that arrived a minute ago until somebody scrolls
// far enough. This notifies the assignee — and management for the worst ones —
// once per ticket, so a backlog announces itself instead of accumulating.
async function runSlaBreachSweep(tenantId = DEFAULT_TENANT) {
  try {
    const [rows] = await pool.query(
      `SELECT t.id, t.subject, t.assigned_to, t.priority, t.created_at,
              TIMESTAMPDIFF(HOUR, t.created_at, NOW()) AS age_hours
         FROM support_tickets t
        WHERE t.tenant_id=? AND t.deleted_at IS NULL
          AND t.status IN ('open','in_progress')
          AND t.first_response_at IS NULL
          AND t.sla_due_at IS NOT NULL AND t.sla_due_at < NOW()
          AND t.sla_breach_notified_at IS NULL
        ORDER BY t.sla_due_at ASC
        LIMIT 100`, [tenantId]);
    // Say so even when there is nothing to flag. Without this line a sweep
    // that ran and found nothing and a sweep that never ran look identical in
    // the log, and a scheduled job you cannot confirm ran is one you cannot
    // trust — which is exactly the state this was in.
    if (!rows.length) { logger.info(`[sla-sweep] no breached tickets for ${tenantId}`); return; }

    for (const t of rows) {
      await createNotification(
        'ticket', '⏰ تذكرة تجاوزت وقت الرد',
        `«${t.subject || 'تذكرة'}» مستنية ${t.age_hours} ساعة بدون رد`,
        { ticketId: t.id }, tenantId, t.assigned_to || null
      ).catch(() => {});
      // Unowned, or a full day late: management needs to see it too.
      if (!t.assigned_to || t.age_hours >= 24) {
        await createNotification(
          'ticket', '⚠️ تذكرة متأخرة تحتاج تدخل',
          `«${t.subject || 'تذكرة'}» — ${t.age_hours} ساعة${t.assigned_to ? '' : ' وبدون مسؤول'}`,
          { ticketId: t.id }, tenantId, null
        ).catch(() => {});
      }
      // Marked so the same ticket is not re-announced every hour; the flag is
      // what makes this a nudge rather than a source of noise.
      await pool.query(
        'UPDATE support_tickets SET sla_breach_notified_at=NOW() WHERE id=? AND tenant_id=?',
        [t.id, tenantId]).catch(() => {});
    }
    logger.info(`[sla-sweep] ${rows.length} breached ticket(s) flagged for ${tenantId}`);
  } catch (e) { logger.warn('[sla-sweep] error:', e.message); }
}

function scheduleSlaBreachSweep() {
  // Hourly: a first-response window is measured in hours, so a daily check
  // would report a breach up to a day after it mattered.
  setTimeout(() => {
    forEachActiveTenant(runSlaBreachSweep);
    setInterval(() => forEachActiveTenant(runSlaBreachSweep), 60 * 60 * 1000).unref?.();
  }, 5 * 60 * 1000).unref?.();
  logger.info('[sla-sweep] scheduled — hourly, first run in 5m');
}

// A site account and a client record with the same number or the same proven e-mail are one person: linked once an hour for the whole tenant (lib/autoLinkAccounts.js), on top of
// the moments that matter (a client saved, an account made or its e-mail proven).
function scheduleAccountLinking() {
  const { autoLinkAccounts } = require('../../lib/autoLinkAccounts');
  const sweep = tenantId => autoLinkAccounts(pool, { tenantId });
  setTimeout(() => {
    forEachActiveTenant(sweep);
    setInterval(() => forEachActiveTenant(sweep), 60 * 60 * 1000).unref?.();
  }, 3 * 60 * 1000).unref?.();
  logger.info('[auto-link-accounts] scheduled — hourly, first run in 3m');
}

// Certificates earn themselves: half the course watched and 90% of it paid;
// and «شهادات المعهد», 90% paid whatever was watched (lib/instituteCertificates.js).
// Hourly, on the same footing as the SLA sweep — either watching or paying
// can be the event that completes the pair, and neither knows about the other.
function scheduleAutoCertificateSweep() {
  const { runAutoCertificateSweep } = require('../../lib/autoCertificate');
  const { sweepInstituteCertificates } = require('../../lib/instituteCertificates');
  const { fillAutoEnglishNames } = require('../../lib/englishNameAuto');
  // 25 Nov 2026: then an English name for every certificate holder who has none (lib/englishNameAuto.js).
  const sweep = tenantId => runAutoCertificateSweep(tenantId).then(() => sweepInstituteCertificates(tenantId))
    .then(() => fillAutoEnglishNames(pool, { tenantId })).catch(error => logger.warn('[auto-certificate] sweep failed', error.message));
  setTimeout(() => {
    forEachActiveTenant(sweep);
    setInterval(() => forEachActiveTenant(sweep), 60 * 60 * 1000).unref?.();
  }, 7 * 60 * 1000).unref?.();
  logger.info('[auto-certificate] scheduled — hourly, first run in 7m');
}

// «تذكير قبل الاستشارة»: the lecturer and the client are reminded an hour before a confirmed session
// (lib/consultationReminders.js). Every ten minutes; each message once, however many sweeps see the session.
function scheduleConsultationReminders() {
  const { sendDueConsultationReminders } = require('../../lib/consultationReminders');
  const tick = tenantId => sendDueConsultationReminders(pool, { tenantId })
    .catch(error => logger.warn('[consultation-reminders]', error.message));
  setTimeout(() => {
    forEachActiveTenant(tick);
    setInterval(() => forEachActiveTenant(tick), 10 * 60 * 1000);
  }, 3 * 60 * 1000);
  logger.info('[consultation-reminders] scheduled — every 10m, first run in 3m');
}

// The Dokki manager's Saturday report, the morning brief of the day's rounds and,
// once switched on, the absence follow-up (lib/dokkiWeeklyReport.js,
// lib/dokkiDailyBrief.js, lib/dokkiAbsenceFollowUp.js). Hourly; each message once.
function scheduleDokkiAutomation() {
  const { sendDueDokkiWeeklyReports } = require('../../lib/dokkiWeeklyReport');
  const { runAbsenceFollowUp } = require('../../lib/dokkiAbsenceFollowUp');
  const { sendDueDokkiDailyBriefs } = require('../../lib/dokkiDailyBrief');
  // Independent: a failed report must not hold the follow-up back, or the reverse.
  const tick = tenantId => Promise.all([
    sendDueDokkiWeeklyReports(pool, { tenantId }).catch(error => logger.warn('[dokki-weekly-report]', error.message)),
    runAbsenceFollowUp(pool, { tenantId }).catch(error => logger.warn('[dokki-absence-follow-up]', error.message)),
    sendDueDokkiDailyBriefs(pool, { tenantId }).catch(error => logger.warn('[dokki-daily-brief]', error.message)),
    require('../../lib/dokkiLateAlert').alertDokkiLate(pool, { tenantId }).catch(error => logger.warn('[dokki-late-alert]', error.message)),
    // The 28-day rule's late instalments, to the responsible employee and to management (lib/installmentLateAlert.js).
    require('../../lib/installmentLateAlert').alertLateInstalments(pool, { tenantId }).catch(error => logger.warn('[installment-late-alert]', error.message)),
  ]);
  setTimeout(() => {
    forEachActiveTenant(tick);
    setInterval(() => forEachActiveTenant(tick), 60 * 60 * 1000).unref?.();
  }, 11 * 60 * 1000).unref?.();
}

// «التقرير الأسبوعي للفروع» on WhatsApp, Saturday morning, once switched on
// (lib/weeklyBranchReport.js). Hourly; each number once a week.
function scheduleWeeklyBranchReport() {
  const { sendDueWeeklyBranchReports } = require('../../lib/weeklyBranchReport');
  const tick = tenantId => sendDueWeeklyBranchReports(pool, { tenantId })
    .catch(error => logger.warn('[weekly-branch-report]', error.message));
  setTimeout(() => {
    forEachActiveTenant(tick);
    setInterval(() => forEachActiveTenant(tick), 60 * 60 * 1000).unref?.();
  }, 13 * 60 * 1000).unref?.();
}

// A payment waiting on the accountant is money the institute has not decided
// about yet. One waiting more than a day is a payment nobody is looking at.
// Announced once per payment — the flag is what keeps this a nudge rather
// than an hourly complaint about the same row.
async function runPaymentReviewSweep(tenantId = DEFAULT_TENANT) {
  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.amount, p.currency, p.amount_egp, p.payment_method, p.created_at, p.staff_name,
              s.name AS subscriber_name,
              TIMESTAMPDIFF(HOUR, p.created_at, NOW()) AS age_hours
         FROM payments p
         LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
        WHERE p.tenant_id=? AND p.status='pending' AND p.deleted_at IS NULL
          AND p.created_at < NOW() - INTERVAL 24 HOUR
          AND p.review_overdue_notified_at IS NULL
        ORDER BY p.created_at ASC LIMIT 100`, [tenantId]);
    if (!rows.length) { logger.info(`[payment-review] nothing overdue for ${tenantId}`); return; }

    for (const row of rows) {
      const who = row.subscriber_name || row.staff_name || "عميل";
      // amount_egp is empty until a payment is approved (or converted), so a payment waiting for review read «null ج.م». It is the
      // amount it was entered in, in that currency, when there is no pound figure yet.
      // The method and the currency in words (26 Nov 2026, logic sweep: the alert read «500 EGP … — CASH»).
      const CURRENCY_WORD = { EGP: 'ج.م', SAR: 'ر.س', USD: 'دولار' };
      const shown = row.amount_egp != null ? `${Number(row.amount_egp)} ج.م` : `${Number(row.amount)} ${CURRENCY_WORD[String(row.currency || 'EGP').toUpperCase()] || row.currency}`;
      const { canonicalChannel } = require('../../lib/paymentChannels');
      const method = /^\s*(cash|كاش)\s*$/i.test(String(row.payment_method || '')) ? 'كاش' : canonicalChannel(row.payment_method);
      await createNotification(
        'payment', '⏰ دفعة مستنية مراجعة أكتر من 24 ساعة',
        `${shown} من «${who}»${row.payment_method ? ` — ${method}` : ''} · مستنية ${row.age_hours} ساعة`,
        { paymentId: row.id }, tenantId, null
      ).catch(() => {});
      await pool.query(
        'UPDATE payments SET review_overdue_notified_at=NOW() WHERE id=? AND tenant_id=?',
        [row.id, tenantId]).catch(() => {});
    }
    logger.info(`[payment-review] ${rows.length} overdue payment(s) flagged for ${tenantId}`);
  } catch (e) { logger.warn('[payment-review] error:', e.message); }
}

function schedulePaymentReviewSweep() {
  setTimeout(() => {
    forEachActiveTenant(runPaymentReviewSweep);
    setInterval(() => forEachActiveTenant(runPaymentReviewSweep), 60 * 60 * 1000).unref?.();
  }, 9 * 60 * 1000).unref?.();
  logger.info('[payment-review] scheduled — hourly, first run in 9m');
}

// GET /api/admin/leads/due-today — list leads due for follow-up today

async function runPaymentDueReminders(tenantId = DEFAULT_TENANT) {
  try {
    const today = cairoToday();
    const in3days = addDaysToDateOnly(cairoToday(), 3);
    const in1day  = addDaysToDateOnly(cairoToday(), 1);

    // Find pending installment payments coming due
    const [pending] = await pool.query(`
      SELECT p.id, p.subscriber_id, p.amount, p.currency, p.date AS due_date,
             s.name, s.phone, s.email, s.client_code
      FROM payments p
      JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.status = 'pending'
        AND p.is_installment = 1
        AND ((p.date >= ? AND p.date < DATE_ADD(?, INTERVAL 1 DAY))
          OR (p.date >= ? AND p.date < DATE_ADD(?, INTERVAL 1 DAY))) AND p.deleted_at IS NULL
      LIMIT 200`, [tenantId, in3days, in3days, in1day, in1day]);

    let sent = 0;
    // Batch-check which payments were already reminded today (1 query instead of N)
    const _pdKeys = pending.map(p => `payment_due_${p.id}_${today}`);
    const [_pdSentRows] = pending.length ? await pool.query(
      `SELECT ref_id FROM reminder_log WHERE tenant_id=? AND type='payment_due' AND ref_id IN (${_pdKeys.map(() => '?').join(',')}) AND sent_at >= ? AND sent_at < ?`, [tenantId, ..._pdKeys, ...cairoDayBoundsUtc(today)]
    ).catch(() => [[]]) : [[]];
    const _pdDone = new Set(_pdSentRows.map(r => r.ref_id));
    for (const p of pending) {
      const logKey = `payment_due_${p.id}_${today}`;
      if (_pdDone.has(logKey)) continue;

      const daysLeft = Math.round((new Date(p.due_date) - new Date(today)) / 86400000);
      const amountFmt = `${Number(p.amount).toLocaleString('ar-EG-u-nu-latn')} ${p.currency || 'ج.م'}`;

      // WhatsApp to client
      if (p.phone) {
        const msg = `مرحباً ${p.name} 👋\nهذا تذكير بموعد دفعتك القادمة:\n💰 المبلغ: ${amountFmt}\n📅 الموعد: ${p.due_date} (خلال ${daysLeft} يوم${daysLeft === 1 ? '' : 'أ'})\n\nشكراً لثقتك في معهد الدراسات النفسية 💚`;
        queueReminderWhatsApp({ tenantId, phone: p.phone, message: msg, category: 'crm', dedupeKey: logKey });
      }

      // Email to client
      if (p.email) {
        mailer.sendMail({
          tenantId,
          from: process.env.SMTP_FROM || process.env.SMTP_USER,
          to: p.email,
          subject: `تذكير بموعد الدفع — ${p.due_date}`,
          html: `<div dir="rtl" style="font-family:Cairo,Arial;max-width:500px;margin:auto;padding:24px;background:#f8fafc;border-radius:12px;">
            <h3 style="color:#6C63FF;">تذكير بموعد دفعة</h3>
            <p>مرحباً <strong>${escapeHtml(p.name)}</strong>،</p>
            <p>نودّ تذكيرك بموعد دفعتك القادمة:</p>
            <div style="background:#fff;border-radius:8px;padding:16px;border:1px solid #e2e8f0;">
              <p>💰 <strong>المبلغ:</strong> ${amountFmt}</p>
              <p>📅 <strong>تاريخ الاستحقاق:</strong> ${p.due_date}</p>
              <p>⏳ <strong>المتبقي:</strong> ${daysLeft} يوم</p>
            </div>
            <p style="margin-top:16px;">شكراً لثقتك في <strong>معهد الدراسات النفسية</strong> 💚</p>
            <p style="color:#94a3b8;font-size:11px;">أُرسل تلقائياً</p>
          </div>`,
        }).catch(() => {});
      }

      pool.query(`INSERT IGNORE INTO reminder_log (type, ref_id, tenant_id) VALUES ('payment_due', ?, ?)`, [logKey, tenantId]).catch(() => {});
      sent++;
    }
    if (sent > 0) logger.info(`[payment-reminders] sent ${sent} reminder(s)`);
  } catch (e) { logger.warn('[payment-reminders] error:', e.message); }
}

// Run daily at 09:00 Cairo (was 09:00 UTC — 12:00 in a Cairo summer).
function schedulePaymentReminders() {
  dailyAtCairo(9, 'payment-reminders', runPaymentDueReminders);
}

// GET /api/admin/payments/due-upcoming?days=7 — payments due soon

async function getSysConfig(section, tenantId) {
  const { getTenantSetting } = require('../../lib/tenantSettings');
  return getTenantSetting(`sys_${section}`, { tenantId, fallback: null });
}
// Helper to save system config section
async function setSysConfig(section, value, tenantId, actorId = null) {
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting(`sys_${section}`, value, { tenantId, actorId });
}

// Default system config (used when nothing saved yet)
const SYS_DEFAULTS = {
  branches: [
    { key: 'DAQQI',        label: 'دقي',               is_active: true },
    { key: 'TAGAMOA',      label: 'التجمع الخامس',      is_active: true },
    { key: 'ONLINE_EGYPT', label: 'أونلاين - مصر',      is_active: true },
    { key: 'ONLINE_SAUDI', label: 'أونلاين - السعودية', is_active: true },
    { key: 'ONLINE_ABROAD', label: 'أونلاين - الخارج',  is_active: true },
    { key: 'OTHER',        label: 'أخرى',               is_active: true },
  ],
  currencies: [
    { code: 'EGP', symbol: 'ج.م', name: 'جنيه مصري',    is_default: true,  is_active: true },
    { code: 'SAR', symbol: 'ر.س', name: 'ريال سعودي',   is_default: false, is_active: true },
    { code: 'USD', symbol: '$',   name: 'دولار أمريكي', is_default: false, is_active: true },
    { code: 'EUR', symbol: '€',   name: 'يورو',          is_default: false, is_active: false },
  ],
  countries: [
    { code: 'EG', name: 'مصر',        flag: '🇪🇬', is_active: true },
    { code: 'SA', name: 'السعودية',   flag: '🇸🇦', is_active: true },
    { code: 'AE', name: 'الإمارات',   flag: '🇦🇪', is_active: true },
    { code: 'KW', name: 'الكويت',     flag: '🇰🇼', is_active: true },
    { code: 'QA', name: 'قطر',        flag: '🇶🇦', is_active: true },
    { code: 'JO', name: 'الأردن',     flag: '🇯🇴', is_active: true },
    { code: 'LB', name: 'لبنان',      flag: '🇱🇧', is_active: true },
    { code: 'MA', name: 'المغرب',     flag: '🇲🇦', is_active: true },
    { code: 'SD', name: 'السودان',    flag: '🇸🇩', is_active: true },
    { code: 'OTHER', name: 'أخرى',   flag: '🌍', is_active: true },
  ],
  payment_methods: [
    { key: 'cash',          label: 'كاش',              icon: '💵', is_active: true },
    { key: 'visa',          label: 'فيزا / بطاقة',     icon: '💳', is_active: true },
    { key: 'instapay',      label: 'إنستاباي',         icon: '📱', is_active: true },
    { key: 'bank_transfer', label: 'تحويل بنكي',       icon: '🏦', is_active: true },
    // Live. sys_payment_gateway — the stored setting the payment flow actually
    // reads — has active_provider 'paymob' in mode 'live', and card payments
    // are arriving. This list said the opposite, and it is the one served
    // publicly at /api/admin/sys-config/public, so the catalogue the public
    // pages read disagreed with the gateway that takes the money. Nothing gates
    // payment on this flag, which is why the contradiction went unnoticed
    // rather than breaking checkout.
    { key: 'paymob',        label: 'PayMob',            icon: '🔌', is_active: true },
    { key: 'vodafone_cash', label: 'فودافون كاش',      icon: '📲', is_active: true },
    { key: 'other',         label: 'أخرى',             icon: '📦', is_active: true },
  ],
  session_types: [
    { key: 'INDIVIDUAL', label: 'فردي',    is_active: true },
    { key: 'COUPLE',     label: 'زوجي',    is_active: true },
    { key: 'FAMILY',     label: 'عائلي',   is_active: true },
    { key: 'GROUP',      label: 'جماعي',   is_active: false },
  ],
  lead_sources: [
    { key: 'facebook',    label: 'فيسبوك',       is_active: true },
    { key: 'instagram',   label: 'إنستجرام',     is_active: true },
    { key: 'website',     label: 'الموقع',       is_active: true },
    { key: 'referral',    label: 'توصية',         is_active: true },
    { key: 'whatsapp',    label: 'واتساب',        is_active: true },
    { key: 'call',        label: 'اتصال مباشر',  is_active: true },
    { key: 'other',       label: 'أخرى',         is_active: true },
  ],
  // The one list, shared with lib/expenseCategories.js which every expense route reads.
  expense_categories: require('../../lib/expenseCategories').DEFAULT_EXPENSE_CATEGORIES.map(item => ({ ...item })),
  general: {
    institute_name:    'معهد الدراسات النفسية',
    institute_name_en: 'Institute of Psychological Studies',
    website_url:       'https://mahadnafsy.com',
    support_email:     'info@mahadnafsy.com',
    support_phone:     '',
    default_currency:  'EGP',
    default_timezone:  'Africa/Cairo',
    vat_percent:       14,
    invoice_prefix:    'INV',
    session_duration_default: 60,
    working_days:      ['Sunday','Monday','Tuesday','Wednesday','Thursday'],
  },
  nationalities: [
    { key: 'EGYPTIAN',             label: 'مصري',                   is_active: true },
    { key: 'NON_EGYPTIAN_EGYPT',   label: 'غير مصري (مقيم بمصر)',   is_active: true },
    { key: 'SAUDI_RESIDENT',       label: 'مقيم بالسعودية',         is_active: true },
    { key: 'INTERNATIONAL',        label: 'دولي',                   is_active: true },
  ],
  staff_roles: [
    { key: 'ADMIN',           label: 'مدير',              is_active: true },
    { key: 'MANAGER',         label: 'مشرف',              is_active: true },
    { key: 'SALES',           label: 'مبيعات',            is_active: true },
    { key: 'CONSULTANT',      label: 'مستشار / معالج',    is_active: true },
    { key: 'INSTRUCTOR',      label: 'محاضر',             is_active: true },
    { key: 'TRAINER',         label: 'مدرب',              is_active: true },
    { key: 'SUPPORT',         label: 'دعم عملاء',         is_active: true },
    { key: 'COLLECTION',      label: 'تحصيل',             is_active: true },
    { key: 'ACCOUNTANT',      label: 'محاسب',             is_active: true },
    { key: 'RECEPTION_DAQQI', label: 'استقبال دقي',       is_active: true },
    { key: 'RECEPTION_TAGAMOA', label: 'استقبال التجمع',  is_active: true },
    { key: 'EXPERT',          label: 'خبير',              is_active: false },
    { key: 'OTHER',           label: 'أخرى',              is_active: true },
  ],
  cert_pricing: [
    { type: 'social_solidarity',  label: 'شهادة تضامن اجتماعي', price_egyptian: 500,  price_non_egyptian: 700,  price_saudi: 800,  price_international: 1000 },
    { type: 'ain_shams',          label: 'جامعة عين شمس',        price_egyptian: 800,  price_non_egyptian: 1000, price_saudi: 1200, price_international: 1500 },
    { type: 'experience_external',label: 'خبرة خارجي',           price_egyptian: 400,  price_non_egyptian: 600,  price_saudi: 700,  price_international: 900  },
    { type: 'practice_external',  label: 'مزاولة خارجي',         price_egyptian: 400,  price_non_egyptian: 600,  price_saudi: 700,  price_international: 900  },
    { type: 'national_council',   label: 'المجلس القومي',         price_egyptian: 600,  price_non_egyptian: 800,  price_saudi: 1000, price_international: 1200 },
    { type: 'american_board',     label: 'البورد الأمريكي',       price_egyptian: 1200, price_non_egyptian: 1500, price_saudi: 1800, price_international: 2000 },
    { type: 'institute',          label: 'شهادة معهد',            price_egyptian: 300,  price_non_egyptian: 450,  price_saudi: 500,  price_international: 700  },
  ],
  financial: {
    consultation_price:        400,
    installment_down_pct:       30,
    max_installment_months:     12,
    default_lead_sla_hours:     24,
    lead_auto_archive_days:     90,
    vat_percent:                14,
    invoice_prefix:          'INV',
    session_duration_default:   60,
  },
  // Payment gateway. The settings screen (admin PaymentSettingsTab) has always
  // read and written this section, but it was never declared here — so every
  // save came back "Unknown section: payment_gateway" and no Paymob credential
  // could be stored at all. Shape mirrors DEFAULT_CONFIG in that component.
  payment_gateway: {
    active_provider: 'manual',
    mode: 'sandbox',
    manual: {
      enabled: true,
      require_proof_review: true,
      supported_methods: ['cash', 'instapay', 'bank_transfer', 'vodafone_cash'],
    },
    paymob: {
      enabled: false,
      merchant_id: '',
      api_key: '',
      secret_key: '',
      hmac_secret: '',
      integration_id_card: '',
      integration_id_wallet: '',
      iframe_id: '',
      webhook_url: '/api/webhooks/paymob',
      callback_url: '/success',
    },
  },
  // The OTP settings screen reads and writes this section. It was missing from
  // this table, so GET ?section=otp_provider answered `null` — which the page
  // then dereferenced (`data.email`) and reported as "فشل تحميل إعدادات OTP" —
  // and PUT was rejected outright as an unknown section, so nothing could be
  // saved either.
  //
  // Delivery order is WhatsApp first: the live send path in routes/auth.js goes
  // through the connected messaging channel before falling back to SMTP.
  otp_provider: {
    preferred_channel: 'whatsapp',
    fallback_order: ['whatsapp', 'email', 'sms'],
    length: 6,
    expiry_minutes: 10,
    resend_cooldown_seconds: 60,
    max_attempts: 5,
    email: {
      enabled: true, provider: 'smtp', from_email: '',
      smtp_host: '', smtp_port: 587, smtp_user: '', smtp_password: '', secure: false,
    },
    whatsapp: {
      enabled: true, provider: 'wapilot', instance_id: '', api_token: '',
      template: 'رمز التحقق الخاص بك هو {{code}}',
    },
    sms: { enabled: false, provider: 'vonage', api_key: '', api_secret: '', sender_id: 'MAHAD' },
  },
  // «مصادر الليد» (admin LeadSourcesSettingsTab) — the Facebook page's Lead Ads,
  // the sheets, the API sources. Missing here like the two above: on 7 Oct 2026
  // the owner connected the page and both saves came back «Unknown section»,
  // so no connector could ever be stored. The defaults are the ones the server
  // reads them with (lib/saasSettings.js).
  lead_source_connectors: require('../../lib/saasSettings').DEFAULT_LEAD_SOURCE_CONNECTORS,
  // «مساحات الفروع» (admin BranchWorkspacesTab), missing the same way.
  branch_workspaces: require('../../lib/saasSettings').DEFAULT_BRANCH_WORKSPACES,
};

// GET /api/admin/sys-config — get all sections or specific section

const KV_ALLOWED_KEYS = ['tasks_board', 'support_tickets', 'sales_motiv_posts', 'automation_rules'];

// GET /api/admin/kv/:key

// The timers above used to start the moment this file was required, so every
// process that loaded the routes ran them: two web instances sent the daily
// report and the reminders twice (their locks are skipped, not waited for, and
// a quick run frees the lock before the other process fires). They start from
// lib/routeJobs.js now, only in the process that owns the jobs (MAHAD_ROLE).
function startSharedRouteJobs() {
  scheduleDailyReport();
  scheduleFollowUpReminders();
  // And the day's follow-ups as in-app notifications, to each owner and a team one to the managers.
  require('../../lib/followUpDigest').scheduleFollowUpDigest();
  scheduleSlaBreachSweep();
  scheduleAccountLinking();
  scheduleAutoCertificateSweep();
  scheduleDokkiAutomation();
  scheduleWeeklyBranchReport();
  schedulePaymentReviewSweep();
  schedulePaymentReminders();
  scheduleConsultationReminders();
  scheduleCampaignPages();
  // The Facebook and Instagram posts whose hour has come.
  require('../../lib/socialPublisher').scheduleSocialPosts();
}

// A WhatsApp campaign's next page of recipients, every minute, while its queue is less than half an hour ahead (lib/whatsappCampaigns.js).
function scheduleCampaignPages() {
  const { continueQueuedCampaigns } = require('../../lib/whatsappCampaigns');
  setInterval(() => { continueQueuedCampaigns().catch(error => logger.warn('[wa-campaign-pages]', error.message)); }, 60 * 1000);
  logger.info('[wa-campaign-pages] scheduled — every 1m');
}

module.exports = { startSharedRouteJobs, logLogin, sendDailyReport, scheduleDailyReport, runFollowUpReminders, scheduleFollowUpReminders, runPaymentDueReminders, schedulePaymentReminders, getSysConfig, setSysConfig, SYS_DEFAULTS, KV_ALLOWED_KEYS };
