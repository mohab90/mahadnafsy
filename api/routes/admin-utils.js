'use strict';
const logger = require('../lib/logger');
const express = require('express');
const { paymentEgpSql } = require('../lib/paymentEgp');
const router  = express.Router();
const { uuidv4 } = require('../lib/id');

const { pool } = require('../lib/db');
const { tryJson, sendRouteError } = require('../lib/helpers');
const { streamCsv } = require('../lib/csvExport');
const { sendEmail } = require('../lib/email');
const { sendWhatsApp } = require('../lib/whatsapp');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission, requireAdminOrOnlineManagerOrCollection, requireAdminOrOnlineManager } = require('../middleware/auth');
const { financialRecordMatches, financialScopeClause, requireWholeBooks, resolveFinancialScope } = require('../lib/financialScope');
const { DEFAULT_TENANT_ID, resolveTenantId } = require('../lib/tenantScope');
const { bulkOperationLimiter } = require('../middleware/rateLimits');
const { leadScope } = require('../lib/leadAccess');
const { sqlCairoToday, cairoToday, cairoClock, addDaysToDateOnly, cairoDayStartUtc } = require('../lib/dates');
const { itemBalances, balanceFor, itemKey } = require('../lib/agreedPrice');
const { weeklyMoney } = require('../lib/weeklySummary');
const { escapeHtml } = require('../lib/html');
const { itemTitle, parseItem } = require('../lib/clientCourseActions');
const { logClientEvent } = require('../lib/clientHistory');
const { refundRoom } = require('../lib/refunds');

// Timers belong to the central worker. Starting them from a route module made
// every clustered API process send the same reminders and summaries again.
const ROUTE_LOCAL_CRONS_ENABLED = false;

// ═══════════════════════════════════════════════════════════════════════════
// NOTE: IP Whitelist routes moved to misc.js (uses dedicated ip_whitelist table)
// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: GDPR — Export & Delete subscriber data ───────────────────────
// ═══════════════════════════════════════════════════════════════════════════

// Stop legacy clients before the former partial implementations below. The
// reviewed privacy workflow is the only supported export/erasure boundary.
router.get(
  '/api/admin/subscribers/:id/export-data',
  requireAuth,
  requireAdminOrStaff,
  requirePermission('export_subscribers'),
  (_req, res) => res.status(410).json({
    error: 'Use /api/admin/subscribers/:id/privacy-export',
    code: 'PRIVACY_WORKFLOW_REQUIRED',
  })
);
router.delete(
  '/api/admin/subscribers/:id/delete-data',
  requireAuth,
  requireAdminOrStaff,
  requirePermission('delete_subscribers'),
  bulkOperationLimiter,
  (_req, res) => res.status(410).json({
    error: 'Use the reviewed privacy request workflow',
    code: 'PRIVACY_WORKFLOW_REQUIRED',
  })
);

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Auto DB Backup status ────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════

// Where the cron script actually writes. It defaults to the same path the
// script does, so the screen reports the real backups without needing an env
// var nobody set: BACKUP_DIR was unset in production and the old default,
// /tmp/mahad_backups, did not exist — so this screen showed nothing while 23
// healthy dumps sat on disk. A backup screen that looks identical whether
// backups work or not is worse than no screen.
const BACKUP_DIR = process.env.BACKUP_DIR || process.env.MAHAD_BACKUP_DIR || '/var/backups/mahad-db';
const MIN_CREDIBLE_BYTES = Number(process.env.MAHAD_BACKUP_MIN_BYTES || 1_000_000);

function readBackupFiles() {
  const fs = require('fs');
  const path = require('path');
  let names = [];
  try { names = fs.readdirSync(BACKUP_DIR); } catch { return { dir: BACKUP_DIR, readable: false, files: [] }; }
  const files = names
    .filter(name => name.endsWith('.sql.gz'))
    .map(name => {
      try {
        const stat = fs.statSync(path.join(BACKUP_DIR, name));
        return { name, bytes: stat.size, at: stat.mtime.toISOString(), credible: stat.size >= MIN_CREDIBLE_BYTES };
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => b.at.localeCompare(a.at));
  return { dir: BACKUP_DIR, readable: true, files };
}

router.get('/api/admin/backup-status', requireAuth, requireAdmin, async (req, res) => {
  try {
    // Reported from the files themselves. It used to read a site_config value
    // that only the "backup now" button writes, so it showed the last time a
    // human clicked rather than the last time a backup was taken — and it kept
    // showing that date however long the real backups had been failing.
    const { dir, readable, files } = readBackupFiles();
    const newest = files.find(file => file.credible) || null;
    const ageHours = newest ? (Date.now() - Date.parse(newest.at)) / 3.6e6 : null;
    res.json({
      lastBackupAt: newest?.at || null,
      lastBackupBytes: newest?.bytes || null,
      backupDir: dir,
      directoryReadable: readable,
      totalBackups: files.length,
      staleOrMissing: !newest || ageHours > 48,
      // A file too small to be a real dump is a failure that looks like a
      // success, which is exactly what the empty .partial archives were.
      undersizedFiles: files.filter(file => !file.credible).length,
    });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// How close the server's signing secrets are to the 370-day boot refusal
// (lib/productionConfig.js). The admin's system card shows it from day 330 —
// the dates only, never a secret — so a restart after day 370 is not the first
// anyone hears of it.
router.get('/api/admin/system/secret-rotation', requireAuth, requireAdmin, (_req, res) => {
  res.json(require('../lib/productionConfig').secretRotationStatus());
});

// What the watchdog last found, and how it is set (lib/opsWatchdog.js) — the owner's answer to «هل في حاجة غلط دلوقتي؟».
router.get('/api/admin/system/watchdog', requireAuth, requireAdmin, (_req, res) => {
  const watchdog = require('../lib/opsWatchdog');
  res.json({ ...watchdog.status(), liveNow: watchdog.trafficFindings().map(({ key, title, body }) => ({ key, title, body })) });
});

router.post('/api/admin/backup-now', requireAuth, requireAdmin, async (req, res) => {
  try {
    // Count rows to give a meaningful snapshot summary
    const tables = ['subscribers', 'leads', 'payments', 'enrollments', 'courses', 'support_tickets', 'tasks'];
    const counts = {};
    for (const t of tables) {
      const [[r]] = await pool.query(`SELECT COUNT(*) AS n FROM \`${t}\``).catch(() => [[{n:0}]]);
      counts[t] = r.n;
    }
    await pool.query(
      "INSERT INTO site_config (`key`, `value`) VALUES ('last_backup_at', ?) ON DUPLICATE KEY UPDATE `value`=VALUES(`value`)",
      [new Date().toISOString()]
    );
    res.json({ ok: true, triggeredAt: new Date().toISOString(), counts, note: 'Full mysqldump is triggered by cron on the server. Configure BACKUP_CRON in .env.' });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/backups — list backup logs from DB + check file existence
router.get('/api/admin/backups', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [logs] = await pool.query(
      'SELECT * FROM backup_logs ORDER BY created_at DESC LIMIT 30'
    ).catch(() => [[]]);

    const fs = require('fs');
    const withSize = logs.map(row => ({
      ...row,
      fileExists: row.filename ? fs.existsSync(require('path').join(BACKUP_DIR, row.filename)) : false,
    }));

    // The dumps on disk are listed alongside the log rows. backup_logs is
    // written by whatever last recorded a run; the cron script writes files.
    // Showing only the table made a working backup look like no backup at all.
    const onDisk = readBackupFiles();
    res.json({
      backups: withSize,
      backupDir: BACKUP_DIR,
      files: onDisk.files.slice(0, 30),
      directoryReadable: onDisk.readable,
    });
  } catch (e) { logger.error('[backups-list]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/backups/download/:filename — stream backup file to client
router.get('/api/admin/backups/download/:filename', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { filename } = req.params;
    const path = require('path');
    const fs   = require('fs');

    // The name has to be one the directory actually contains. The previous
    // guard was a pattern, `mahad_backup_*.sql.gz`, and the backups are named
    // `mahadnafsy_db_<stamp>.sql.gz` — so every real backup was rejected as an
    // invalid filename and none of them could be downloaded. Matching against
    // the listing fixes that and rules out traversal by construction rather
    // than by getting a regular expression right.
    //
    // This also used to re-declare BACKUP_DIR with the old /tmp default,
    // shadowing the module-level one, so it looked in a directory that does
    // not exist.
    const available = readBackupFiles();
    if (!filename || !available.files.some(file => file.name === filename)) {
      return res.status(404).json({ error: 'File not found' });
    }
    const filePath = path.join(BACKUP_DIR, filename);

    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', filename.endsWith('.gz') ? 'application/gzip' : 'application/sql');
    fs.createReadStream(filePath).pipe(res);
  } catch (e) { logger.error('[backup-download]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Revenue Forecasting ─────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════

router.get('/api/admin/forecast', requireAuth, requireAdminOrStaff, requirePermission('view_reports'), requireWholeBooks, async (req, res) => {
  try {
    // Last 12 months actuals
    const [monthly] = await pool.query(`
      SELECT DATE_FORMAT(date, '%Y-%m') AS month, SUM(${paymentEgpSql('payments')}) AS revenue, COUNT(*) AS count
      FROM payments WHERE tenant_id=? AND date >= DATE_SUB(NOW(), INTERVAL 12 MONTH) AND ${paymentEgpSql('payments')} > 0
        AND status='paid' AND deleted_at IS NULL
      GROUP BY month ORDER BY month ASC
    `, [req.tenantId]);
    // Simple linear regression on last 6 months to forecast next 3
    const recent = monthly.slice(-6);
    let forecast = [];
    if (recent.length >= 2) {
      const n = recent.length;
      const xs = recent.map((_, i) => i);
      const ys = recent.map(r => parseFloat(r.revenue) || 0);
      const xMean = xs.reduce((s, x) => s + x, 0) / n;
      const yMean = ys.reduce((s, y) => s + y, 0) / n;
      const slope = xs.reduce((s, x, i) => s + (x - xMean) * (ys[i] - yMean), 0) /
                    xs.reduce((s, x) => s + Math.pow(x - xMean, 2), 0);
      const intercept = yMean - slope * xMean;
      const lastMonth = recent[recent.length - 1].month;
      for (let f = 1; f <= 3; f++) {
        const [year, mon] = lastMonth.split('-').map(Number);
        const d = new Date(year, mon - 1 + f, 1);
        const fMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        forecast.push({ month: fMonth, revenue: Math.max(0, Math.round(intercept + slope * (n - 1 + f))), isForecast: true });
      }
    }
    res.json({ monthly, forecast });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: CSV Export ───────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════

// The whole table, streamed (lib/csvExport.js): the exports below were cut at 10,000 / 10,000 / 20,000 rows without a word.
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

// GET /api/admin/export/subscribers — every client as CSV
router.get('/api/admin/export/subscribers', requireAuth, requireAdmin, bulkOperationLimiter, async (req, res) => {
  try {
    await streamCsv(res, {
      filename: `subscribers-${cairoToday()}.csv`,
      columns: [
        { label: 'ID', value: r => r.id }, { label: 'الاسم', value: r => r.name }, { label: 'الإيميل', value: r => r.email }, { label: 'الهاتف', value: r => r.phone },
        { label: 'الحالة', value: r => (r.is_active ? 'نشط' : 'موقوف') }, { label: 'المصدر', value: r => r.source },
        { label: 'عدد الكورسات', value: r => r.courses_count }, { label: 'إجمالي المدفوعات', value: r => r.total_paid }, { label: 'تاريخ التسجيل', value: r => r.created_at },
      ],
      fetchPage: async (after, size) => (await pool.query(
        `SELECT s.id, s.name, s.email, s.phone, s.is_active, s.source, s.created_at,
                (SELECT COUNT(DISTINCT e.course_id) FROM enrollments e WHERE e.subscriber_id = s.id AND e.tenant_id = s.tenant_id AND e.status = 'active') AS courses_count,
                COALESCE((SELECT SUM(${paymentEgpSql('p')}) FROM payments p WHERE p.subscriber_id = s.id AND p.tenant_id = s.tenant_id AND p.status = 'paid' AND p.deleted_at IS NULL), 0) AS total_paid
           FROM subscribers s
          WHERE s.tenant_id = ?${after ? ' AND (s.created_at < ? OR (s.created_at = ? AND s.id < ?))' : ''}
          ORDER BY s.created_at DESC, s.id DESC LIMIT ?`,
        after ? [req.tenantId, after.created_at, after.created_at, after.id, size] : [req.tenantId, size]))[0],
    });
  } catch (e) { logger.error('[route]', e.message); if (!res.headersSent) res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/export/leads — every lead the person may see as CSV
router.get('/api/admin/export/leads', requireAuth, requireAdminOrStaff, requirePermission('export_leads'), bulkOperationLimiter, async (req, res) => {
  try {
    // `export_leads` is granted to the sales role by default, so the export obeys exactly the row-level scope of the on-screen lists: assigned_sales for a rep,
    // the branch set for a branch role, everything for admins/managers.
    const scope = leadScope(req, 'leads');
    await streamCsv(res, {
      filename: `leads-${cairoToday()}.csv`,
      columns: [
        { label: 'ID', value: r => r.id }, { label: 'الاسم', value: r => r.name }, { label: 'الإيميل', value: r => r.email }, { label: 'الهاتف', value: r => r.phone },
        { label: 'المرحلة', value: r => r.status }, { label: 'المصدر', value: r => r.source }, { label: 'المسؤول', value: r => r.assigned_to_name },
        { label: 'قيمة الصفقة', value: r => r.deal_value }, { label: 'تاريخ المتابعة', value: r => r.follow_up_date }, { label: 'تاريخ الإضافة', value: r => r.created_at },
      ],
      fetchPage: async (after, size) => (scope.none ? [] : (await pool.query(
        `SELECT id, name, email, phone, status, source, assigned_sales_name AS assigned_to_name, deal_value, next_follow_up_date AS follow_up_date, created_at
           FROM leads WHERE tenant_id = ? AND hidden = 0${scope.sql}${after ? ' AND (created_at < ? OR (created_at = ? AND id < ?))' : ''}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
        [req.tenantId, ...scope.params, ...(after ? [after.created_at, after.created_at, after.id] : []), size]))[0]),
    });
  } catch (e) { logger.error('[route]', e.message); if (!res.headersSent) res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/export/payments?dateFrom=&dateTo=&status=&branch= — every payment as CSV (all of them, or the Cairo days asked for), in the pounds the books count
router.get('/api/admin/export/payments', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), bulkOperationLimiter, async (req, res) => {
  try {
    const { dateFrom, dateTo, status } = req.query;
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    let where = 'p.tenant_id = ? AND p.deleted_at IS NULL';
    const params = [req.tenantId];
    // Cairo days, to the end of the last one (`<= '2026-10-31'` stopped at its first second).
    if (DAY.test(String(dateFrom || ''))) { where += ' AND p.date >= ?'; params.push(cairoDayStartUtc(String(dateFrom))); }
    if (DAY.test(String(dateTo || ''))) { where += ' AND p.date < ?'; params.push(cairoDayStartUtc(addDaysToDateOnly(String(dateTo), 1))); }
    if (['paid', 'pending', 'failed', 'refunded'].includes(String(status || ''))) { where += ' AND p.status = ?'; params.push(String(status)); }
    if (scope.branchId) { where += ' AND p.branch_id = ?'; params.push(scope.branchId); }
    await streamCsv(res, {
      filename: `payments-${cairoToday()}.csv`,
      columns: [
        { label: 'ID', value: r => r.id }, { label: 'التاريخ', value: r => r.date }, { label: 'اسم العميل', value: r => r.subscriber_name }, { label: 'الإيميل', value: r => r.subscriber_email },
        { label: 'البند', value: r => r.item_title }, { label: 'المبلغ', value: r => r.amount }, { label: 'العملة', value: r => r.currency }, { label: 'بالجنيه', value: r => r.amount_egp },
        { label: 'نوع الدفع', value: r => r.payment_type }, { label: 'طريقة الدفع', value: r => r.payment_method }, { label: 'الحالة', value: r => r.status },
        { label: 'رقم المعاملة', value: r => r.transaction_id }, { label: 'الموظف', value: r => r.staff_name }, { label: 'ملاحظة', value: r => r.note },
      ],
      fetchPage: async (after, size) => (await pool.query(
        `SELECT p.id, p.date, s.name AS subscriber_name, s.email AS subscriber_email, p.item_title, p.amount, p.currency, p.amount_egp, p.payment_type, p.payment_method,
                p.status, p.transaction_id, p.staff_name, p.note
           FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
          WHERE ${where}${after ? ' AND (p.date < ? OR (p.date = ? AND p.id < ?))' : ''}
          ORDER BY p.date DESC, p.id DESC LIMIT ?`,
        [...params, ...(after ? [after.date, after.date, after.id] : []), size]))[0],
    });
  } catch (e) { if (!e.statusCode) logger.error('[route]', e.message); if (!res.headersSent) sendRouteError(res, e); }
});

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Daily Follow-up Reminder (runs at 9:00 AM Cairo time) ──────
// ═══════════════════════════════════════════════════════════════════════════
let _lastFollowUpReminderDay = '';
if (ROUTE_LOCAL_CRONS_ENABLED) setInterval(async () => {
  try {
    // Cairo's hour and day from Intl: a fixed +2 was an hour early all summer.
    const clock = cairoClock();
    const cairoHour = Math.floor(clock.minutes / 60);
    const today = clock.date;
    if (cairoHour !== 9 || today === _lastFollowUpReminderDay) return;
    _lastFollowUpReminderDay = today;
    // Find all overdue follow-ups with assigned staff emails
    const [overdue] = await pool.query(`
      SELECT l.id, l.name AS lead_name, l.phone, l.status,
             l.next_follow_up_date,
             DATEDIFF(${sqlCairoToday()}, l.next_follow_up_date) AS days_overdue,
             st.name AS staff_name, st.email AS staff_email
      FROM leads l
      JOIN staff st ON st.id=l.assigned_sales_id AND st.tenant_id=l.tenant_id
      WHERE l.tenant_id=?
        AND l.hidden = 0
        AND l.next_follow_up_date < ${sqlCairoToday()}
        AND l.status NOT IN ('CONVERTED','LOST','CLOSED')
        AND st.email IS NOT NULL AND st.email != ''
      ORDER BY st.id, l.next_follow_up_date ASC
      LIMIT 500
    `, [DEFAULT_TENANT_ID]);
    if (!overdue.length) return;
    // Group by staff email
    const byStaff = {};
    for (const row of overdue) {
      if (!byStaff[row.staff_email]) byStaff[row.staff_email] = { name: row.staff_name, leads: [] };
      byStaff[row.staff_email].leads.push(row);
    }
    let emailsSent = 0;
    for (const [email, { name, leads }] of Object.entries(byStaff)) {
      const rows = leads.map(l =>
        `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(l.lead_name||'—')}</td>
         <td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(l.phone||'—')}</td>
         <td style="padding:6px 10px;border-bottom:1px solid #eee;color:#e53e3e;font-weight:bold">${l.days_overdue} يوم</td>
         <td style="padding:6px 10px;border-bottom:1px solid #eee">${l.next_follow_up_date}</td></tr>`
      ).join('');
      const html = `
        <div dir="rtl" style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f9fafb;border-radius:12px">
          <h2 style="color:#2d3748;margin-bottom:8px">📋 تذكير: متابعات متأخرة</h2>
          <p style="color:#4a5568">أهلاً ${escapeHtml(name)}، لديك <strong style="color:#e53e3e">${leads.length}</strong> متابعة متأخرة تحتاج إجراء اليوم:</p>
          <table style="width:100%;border-collapse:collapse;background:#fff;border-radius:8px;overflow:hidden;margin-top:12px">
            <thead><tr style="background:#fed7d7;color:#822727">
              <th style="padding:8px 10px;text-align:right">العميل</th>
              <th style="padding:8px 10px;text-align:right">الهاتف</th>
              <th style="padding:8px 10px;text-align:center">تأخر</th>
              <th style="padding:8px 10px;text-align:center">كان مقرراً</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
          <p style="color:#718096;font-size:13px;margin-top:16px">يرجى تسجيل الدخول إلى النظام وإجراء المتابعات اللازمة.</p>
        </div>`;
      try {
        await sendEmail(email, `تذكير: ${leads.length} متابعة متأخرة — معهد الدراسات النفسية`, html,
          { category: 'staff_alert' });
        emailsSent++;
      } catch (_) {}
    }
    logger.info(`[FollowUpReminder] Sent ${emailsSent} emails for ${overdue.length} overdue leads`);
    await pool.query(
      'INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor) VALUES (?,?,?,?,?,?,?)',
      [uuidv4(), DEFAULT_TENANT_ID, 'auto_reminder', 'leads', null, `تذكير متابعات تلقائي — ${overdue.length} ليد لـ ${emailsSent} موظف`, 'system']
    ).catch(() => {});
  } catch (e) { logger.warn('[FollowUpReminder] error:', e.message); }
}, 60 * 60 * 1000); // check every hour

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Daily Installment Overdue Reminder (9 AM Cairo) ─────────────
// ── Finds active installment_plans with unpaid overdue installments and   ──
// ── sends WhatsApp to subscriber + email summary to admin.               ──
// ═══════════════════════════════════════════════════════════════════════════
let _lastInstallmentReminderDay = '';
if (ROUTE_LOCAL_CRONS_ENABLED) setInterval(async () => {
  try {
    const clock     = cairoClock();
    const cairoHour = Math.floor(clock.minutes / 60);
    const today     = clock.date;
    if (cairoHour !== 9 || today === _lastInstallmentReminderDay) return;
    _lastInstallmentReminderDay = today;

    // Fetch all active installment plans with subscriber contact info
    const [plans] = await pool.query(`
      SELECT ip.id, ip.tenant_id, ip.title, ip.total_amount, ip.currency,
             ip.installments_count, ip.installment_amounts, ip.due_dates, ip.paid_dates,
             s.id AS sub_id, s.name AS sub_name, s.phone AS sub_phone, s.email AS sub_email
      FROM installment_plans ip
      JOIN subscribers s ON s.id = ip.subscriber_id AND s.tenant_id=ip.tenant_id
      WHERE ip.status = 'active'
      LIMIT 2000
    `);

    if (!plans.length) return;

    const overdueList = [];
    for (const plan of plans) {
      const dueDates   = tryJson(plan.due_dates,   []);
      const paidDates  = tryJson(plan.paid_dates,  []);
      const amounts    = tryJson(plan.installment_amounts, []);

      for (let i = 0; i < plan.installments_count; i++) {
        const due = dueDates[i];
        if (!due || paidDates[i]) continue; // no due date or already paid
        if (due >= today) continue;          // not yet overdue
        overdueList.push({
          planId:    plan.id,
          tenantId:  plan.tenant_id,
          planTitle: plan.title,
          subId:     plan.sub_id,
          subName:   plan.sub_name,
          subPhone:  plan.sub_phone,
          subEmail:  plan.sub_email,
          currency:  plan.currency,
          amount:    amounts[i] || (plan.total_amount / plan.installments_count),
          dueDate:   due,
          daysOverdue: Math.round((new Date(today) - new Date(due)) / 86400000),
          installmentNum: i + 1,
          totalInstallments: plan.installments_count,
        });
      }
    }

    if (!overdueList.length) return;

    let waSent = 0;
    // Send WhatsApp to each subscriber (deduplicated — one message per subscriber)
    const notifiedSubs = new Set();
    for (const item of overdueList) {
      const subscriberKey = `${item.tenantId}:${item.subId}`;
      if (!item.subPhone || notifiedSubs.has(subscriberKey)) continue;
      notifiedSubs.add(subscriberKey);

      // Collect all overdue installments for this subscriber
      const subItems = overdueList.filter(x => x.tenantId === item.tenantId && x.subId === item.subId);
      const lines = subItems.map(x =>
        `• ${x.planTitle} — القسط ${x.installmentNum}/${x.totalInstallments} (${x.amount.toLocaleString()} ${x.currency}) — متأخر ${x.daysOverdue} يوم`
      ).join('\n');

      const msg =
        `مرحباً ${item.subName}،\n\n` +
        `نود تذكيركم بأن لديكم أقساط متأخرة في معهد الدراسات النفسية:\n\n` +
        `${lines}\n\n` +
        `يُرجى التواصل مع الفريق لترتيب السداد.\nشكراً لتعاونكم 🙏`;

      // Direct: the run reports how many went, number by number.
      const result = await sendWhatsApp(item.subPhone, msg, { tenantId: item.tenantId, category: 'crm' });
      if (result.ok) waSent++;
    }

    // Send email summary to admin
    const tableRows = overdueList.map(item =>
      `<tr>
        <td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(item.subName || '—')}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(item.subPhone || '—')}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #eee">${escapeHtml(item.planTitle)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #eee">${item.installmentNum}/${item.totalInstallments}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #eee;font-weight:bold">${item.amount.toLocaleString()} ${item.currency}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #eee;color:#e53e3e;font-weight:bold">${item.daysOverdue} يوم</td>
        <td style="padding:6px 10px;border-bottom:1px solid #eee">${item.dueDate}</td>
      </tr>`
    ).join('');

    const adminHtml = `
      <div dir="rtl" style="font-family:Arial,sans-serif;padding:20px;max-width:800px">
        <h2 style="color:#2d3748">تقرير الأقساط المتأخرة — ${today}</h2>
        <p style="color:#718096">يوجد <strong>${overdueList.length}</strong> قسط متأخر لـ <strong>${notifiedSubs.size}</strong> مشترك</p>
        <table style="width:100%;border-collapse:collapse;font-size:13px">
          <thead>
            <tr style="background:#f7fafc;text-align:right">
              <th style="padding:8px 10px;border-bottom:2px solid #e2e8f0">المشترك</th>
              <th style="padding:8px 10px;border-bottom:2px solid #e2e8f0">الهاتف</th>
              <th style="padding:8px 10px;border-bottom:2px solid #e2e8f0">الخطة</th>
              <th style="padding:8px 10px;border-bottom:2px solid #e2e8f0">القسط</th>
              <th style="padding:8px 10px;border-bottom:2px solid #e2e8f0">المبلغ</th>
              <th style="padding:8px 10px;border-bottom:2px solid #e2e8f0">التأخر</th>
              <th style="padding:8px 10px;border-bottom:2px solid #e2e8f0">تاريخ الاستحقاق</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
        <p style="margin-top:16px;color:#718096;font-size:12px">
          تم إرسال تذكير واتساب لـ ${waSent} مشترك.
        </p>
      </div>`;

    try {
      await sendEmail(
        process.env.SMTP_USER || 'info@mahadnafsy.com',
        `تقرير أقساط متأخرة — ${overdueList.length} قسط — ${today}`,
        adminHtml,
        { category: 'staff_alert' }
      );
    } catch (_) {}

    const tenantStats = overdueList.reduce((stats, item) => {
      stats[item.tenantId] = (stats[item.tenantId] || 0) + 1;
      return stats;
    }, {});
    for (const [tenantId, overdueCount] of Object.entries(tenantStats)) {
      const notifiedCount = [...notifiedSubs].filter((key) => key.startsWith(`${tenantId}:`)).length;
      await pool.query(
        'INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor) VALUES (?,?,?,?,?,?,?)',
        [uuidv4(), tenantId, 'auto_reminder', 'installments', null,
         `تذكير أقساط تلقائي — ${overdueCount} قسط متأخر، واتساب لـ ${notifiedCount} مشترك`,
         'system']
      ).catch(() => {});
    }

    logger.info(`[InstallmentReminder] ${overdueList.length} overdue installments, WA sent: ${waSent}`);
  } catch (e) { logger.warn('[InstallmentReminder] error:', e.message); }
}, 60 * 60 * 1000); // check every hour

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Refund Requests System ──────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════


// POST /api/me/refund-request — subscriber submits refund request
router.post('/api/me/refund-request', requireAuth, async (req, res) => {
  try {
    const uid = req.user?.uid;
    const tenantId = req.tenantId || resolveTenantId(req) || DEFAULT_TENANT_ID;
    // Match by email too — a normal email/password customer's JWT uid is their
    // users-table id, not the subscriber's firebase_uid/id, so uid-only lookup
    // failed for real customers (refund request returned "Subscriber not found").
    const email = (req.user?.email || '').toLowerCase().trim();
    // Deleted customers are excluded, and the email arm is dropped when the
    // account has no email: `LOWER(TRIM(email))=''` matches every subscriber
    // stored with a blank email, and this is the identity a refund is
    // requested under.
    const [[sub]] = await pool.query(
      `SELECT id, name, email FROM subscribers
        WHERE tenant_id=? AND deleted_at IS NULL
          AND (firebase_uid=? OR id=?${email ? ' OR LOWER(TRIM(email))=?' : ''})
        LIMIT 1`,
      email ? [tenantId, uid, uid, email] : [tenantId, uid, uid]);
    if (!sub) return res.status(404).json({ error: 'Subscriber not found' });
    const { payment_id, amount, currency = 'EGP', reason } = req.body;
    const requestedAmount = Number(amount);
    if (!reason || !Number.isFinite(requestedAmount) || requestedAmount <= 0) return res.status(400).json({ error: 'reason and a positive amount are required' });
    if (!payment_id) return res.status(400).json({ error: 'payment_id is required' });
    const [[payment]] = await pool.query(
      "SELECT id, subscriber_id, amount, currency, payment_method, source FROM payments WHERE id=? AND subscriber_id=? AND tenant_id=? AND status='paid' AND deleted_at IS NULL LIMIT 1",
      [payment_id, sub.id, tenantId]
    );
    if (!payment) return res.status(404).json({ error: 'Eligible payment not found' });
    // Up to the payment, not exactly it. A customer asking for part of their
    // money back is a normal request; the desk decides what is actually
    // returned, and applyRefundReversal records a part of it as its own
    // negative row. This used to demand the exact amount, which made a partial
    // refund impossible to even ask for.
    // Less what already went back on it: the rule the approval keeps (lib/refunds.js refundRoom).
    const { refusal } = await refundRoom(pool, tenantId, payment, requestedAmount);
    if (refusal) return res.status(409).json({ error: refusal });
    if (String(currency).toUpperCase() !== String(payment.currency).toUpperCase()) {
      return res.status(400).json({ error: 'Refund currency must match payment currency' });
    }
    if (/paymob/i.test(`${payment.payment_method || ''} ${payment.source || ''}`)) {
      return res.status(409).json({ error: 'Paymob refunds are suspended until the gateway review is complete' });
    }
    const [[existingRequest]] = await pool.query(
      "SELECT id FROM refund_requests WHERE tenant_id=? AND payment_id=? AND status='PENDING' LIMIT 1",
      [tenantId, payment_id]
    );
    if (existingRequest) return res.status(409).json({ error: 'A pending refund already exists for this payment' });
    const id = uuidv4();
    await pool.query(
      'INSERT INTO refund_requests (id, tenant_id, subscriber_id, payment_id, amount, currency, reason) VALUES (?,?,?,?,?,?,?)',
      [id, tenantId, sub.id, payment_id || null, requestedAmount, currency, String(reason).substring(0, 1000)]
    );
    // Notify admin via email
    sendEmail(
      process.env.SMTP_USER || 'info@mahadnafsy.com',
      `طلب استرداد جديد — ${sub.name}`,
      `<div dir="rtl" style="font-family:Arial,sans-serif;padding:20px">
        <h2 style="color:#2d3748">طلب استرداد جديد</h2>
        <p><strong>العميل:</strong> ${escapeHtml(sub.name)} (${escapeHtml(sub.email || '—')})</p>
        <p><strong>المبلغ:</strong> ${escapeHtml(amount)} ${escapeHtml(currency)}</p>
        <p><strong>السبب:</strong> ${escapeHtml(reason)}</p>
        <p style="color:#718096;font-size:13px">تسجيل الدخول للنظام لمراجعة الطلب</p>
      </div>`,
      { tenantId, category: 'staff_alert' }
    ).catch(() => {});
    res.json({ ok: true, id });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/refund-requests/by-admin — admin initiates a refund request for a subscriber
//
// «استرداد جزئي لكورس محدد للعميل … عند الاسترداد لازم يتحدد دفعه العميل …
// مش لازم الخطوه دي ممكن نلغيها لان في عملاء مش متسجلها دفعات». The payment is
// optional now: a refund names the payment it comes out of, or the course it is
// for (course_item: a course id, or 'bundle:<id>') — or both, the course then
// being the payment's. Without a payment the amount is held to what the client
// paid for that course here and before the system, when anything is recorded.
// A function of its own so the ticket screen can open a refund from a problem (routes/support.js, convert-to-refund)
// through the very same checks, without holding the permission to decide refunds.
// A2 (6 Dec 2026): opening a refund is a function of the request that says what to answer, { status, body }, so a ticket turned into a
// refund calls it directly with no stand-in response object; the route below is the only place that writes to the response.
const answer = (status, body) => ({ status, body });
// 7 Dec 2026, the owner: a refund is for a course, a certificate, a consultation or something else, and it rests on what the client booked. The kind a payment
// was taken as (payments.payment_type) is the kind of refund it gives back.
const REFUND_TYPES = ['COURSE', 'CERTIFICATE', 'CONSULTATION', 'OTHER'];
const refundTypeOfPayment = paymentType => ({ CERTIFICATE: 'CERTIFICATE', CONSULTATION: 'CONSULTATION', BOOK: 'OTHER', CARNEH: 'OTHER', OTHER: 'OTHER' })[String(paymentType || '').toUpperCase()] || 'COURSE';
// What to open is `body` (the form, or a ticket's refund — A4, 9 Dec 2026); `req` is who opens it.
async function openRefund(req, body = req.body || {}) {
  try {
    const { subscriber_id, payment_id, amount, currency = 'EGP', reason, refund_method, course_item } = body;
    const askedType = String(body.refund_type || '').trim().toUpperCase();
    const requestedAmount = Number(amount);
    if (!subscriber_id || !reason || !Number.isFinite(requestedAmount) || requestedAmount <= 0) {
      return answer(400, { error: 'subscriber_id, reason and a positive amount are required' });
    }
    if (askedType && !REFUND_TYPES.includes(askedType)) {
      return answer(400, { error: 'نوع الاسترداد لازم يكون كورس أو شهادة أو استشارة أو أخرى' });
    }
    if (!payment_id && askedType && askedType !== 'COURSE') {
      return answer(400, { error: 'استرداد الشهادة أو الاستشارة أو غيرهم بيتعمل من الدفعة اللي العميل دفعها: اختارها' });
    }
    if (!payment_id && !course_item) {
      return answer(400, { error: 'اختار الدفعة أو الكورس اللي الاسترداد ليه' });
    }
    const actor = req.staffRecord?.name || req.user?.email || 'admin';
    const tenantId = req.tenantId || resolveTenantId(req) || DEFAULT_TENANT_ID;
    const [[subInTenant]] = await pool.query(
      'SELECT id, branch_id, assigned_cs_id, assigned_sales_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1',
      [subscriber_id, tenantId]
    );
    if (!subInTenant) return answer(404, { error: 'Subscriber not found' });
    // Whoever opens a request is held to their own clients' scope (the accounts and managers see all).
    if (!financialRecordMatches(resolveFinancialScope(req, { allowAssigned: true }), subInTenant)) {
      return answer(404, { error: 'Subscriber not found' });
    }
    let payment = null;
    if (payment_id) {
      [[payment]] = await pool.query(
        `SELECT id, subscriber_id, amount, currency, payment_method, source, course_id, bundle_id, payment_type
           FROM payments
          WHERE id=? AND subscriber_id=? AND tenant_id=? AND status='paid' AND deleted_at IS NULL
          LIMIT 1`,
        [payment_id, subscriber_id, tenantId]
      );
      if (!payment) return answer(404, { error: 'Eligible payment not found' });
      if (askedType && askedType !== refundTypeOfPayment(payment.payment_type)) {
        return answer(400, { error: 'الدفعة دي مش من نوع الاسترداد اللي اخترته: اختار دفعة من نفس النوع' });
      }
      // Same rule as the customer's own request above and as the approval: up to what is still on the payment, not exactly it (lib/refunds.js refundRoom).
      const { refusal } = await refundRoom(pool, tenantId, payment, requestedAmount);
      if (refusal) return answer(409, { error: refusal });
      if (String(currency).toUpperCase() !== String(payment.currency).toUpperCase()) {
        return answer(400, { error: 'Refund currency must match payment currency' });
      }
      if (/paymob/i.test(`${payment.payment_method || ''} ${payment.source || ''}`)) {
        return answer(409, { error: 'Paymob refunds are suspended until the gateway review is complete' });
      }
      // Skip if a PENDING refund request already exists for this payment.
      const [[existing]] = await pool.query(
        "SELECT id FROM refund_requests WHERE tenant_id=? AND payment_id=? AND status='PENDING' LIMIT 1",
        [tenantId, payment_id]
      );
      if (existing) return answer(200, { ok: true, id: existing.id, skipped: true });
    }
    const item = String(course_item || '').trim().slice(0, 80)
      || (payment ? itemKey({ courseId: payment.course_id, bundleId: payment.bundle_id }) : '') || null;
    let refundCurrency = payment ? payment.currency : String(currency || 'EGP').toUpperCase();
    if (!payment) {
      // The box it leaves from, by name — «خزنة الدقي - كاش» — so the boxes
      // report nets it there. A rail code, or «same as the payment» with no
      // payment, would open a box of its own.
      if (!refund_method || refund_method === 'same_as_payment') {
        return answer(400, { error: 'اختار الخزنة اللي الفلوس هتخرج منها' });
      }
      const balance = balanceFor(await itemBalances(pool, { tenantId, subscriberId: subscriber_id }), item);
      // Only a course the client booked (enrolled, paid for, or paid before the system): a refund rests on the booking.
      if (!balance) return answer(400, { error: 'الكورس ده مش من حجوزات العميل: اختار كورس محجوز له' });
      const paidForItem = (Number(balance?.paid) || 0) + (Number(balance?.priorPaid) || 0);
      if (paidForItem > 0 && requestedAmount - paidForItem > 0.01) {
        return answer(409, { error: `مبلغ الاسترداد أكبر من المدفوع للكورس ده (${paidForItem})` });
      }
      if (balance?.currency) refundCurrency = balance.currency;
    }

    // The subscriber has to exist.
    //
    // subscriber_id arrives from the caller and went straight into the row. Five
    // requests on production pointed at ids with no subscriber behind them —
    // auto-generated lifecycle refunds of 50 EGP each, for people the system
    // could no longer name. They were cleared; this is what stops more.
    //
    // The sibling route above resolves the subscriber first and passes sub.id,
    // which is why it never produced one of these.
    const [[refundSubscriber]] = await pool.query(
      'SELECT id FROM subscribers WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
      [subscriber_id, tenantId]
    );
    if (!refundSubscriber) {
      return answer(404, { error: 'Subscriber not found — cannot open a refund request against a client that does not exist' });
    }

    // branch_id: the refunds screen is scoped by it, and without it a branch
    // manager never saw a request for one of their own clients.
    const id = uuidv4();
    await pool.query(
      // created_by: whoever opens it does not approve it (lib/hrLimits.js actorIdOf; finance/refunds.js).
      'INSERT INTO refund_requests (id, tenant_id, branch_id, subscriber_id, payment_id, amount, currency, reason, refund_method, status, course_item, refund_type, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, tenantId, subInTenant.branch_id || null, subscriber_id, payment_id || null, requestedAmount, refundCurrency,
        String(reason).substring(0, 1000), refund_method || null, 'PENDING', item, payment ? refundTypeOfPayment(payment.payment_type) : 'COURSE', require('../lib/hrLimits').actorIdOf(req)]
    );
    await pool.query(
      'INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor) VALUES (?,?,?,?,?,?,?)',
      [uuidv4(), tenantId, 'refund_created', 'refund_requests', id, `طلب استرداد بقيمة ${amount} ${refundCurrency} — بواسطة ${actor}`, actor]
    ).catch(() => {});
    const title = item ? await itemTitle(pool, tenantId, parseItem(item)) : null;
    await logClientEvent(pool, {
      tenantId, subscriberId: subscriber_id, action: 'refund_requested', actor,
      label: `طلب استرداد ${requestedAmount} ${refundCurrency}${title ? ` لـ«${title}»` : ''}${payment ? '' : ' (بدون دفعة مسجّلة)'} — ${String(reason).slice(0, 300)}`,
    });
    return answer(200, { ok: true, id });
  } catch (e) { logger.error('[route]', e.message); return answer(500, { error: 'Internal server error' }); }
}

async function createRefundByAdmin(req, res) {
  const out = await openRefund(req);
  return res.status(out.status).json(out.body);
}

// Opening a request is customer service's (manage_inbox) and, since 2 Dec 2026, every desk that takes money from its own clients — sales, collection, the Dokki desk (manage_payments): it waits PENDING, held to their own clients' reach. Deciding it is the administration's (PUT /api/admin/finance/refunds/:id).
router.post('/api/admin/refund-requests/by-admin', requireAuth, requireAdminOrStaff, requireAnyPermission('approve_refunds', 'manage_inbox', 'manage_payments'), createRefundByAdmin);
router.createRefundByAdmin = createRefundByAdmin;
router.openRefund = openRefund;

// GET /api/admin/refund-requests — list all refund requests
router.get('/api/admin/refund-requests', requireAuth, requireAdminOrStaff, requirePermission('view_financial'), async (req, res) => {
  try {
    const { status } = req.query;
    const tenantId = req.tenantId || resolveTenantId(req) || DEFAULT_TENANT_ID;
    let sql = `
      SELECT r.id, r.tenant_id, r.branch_id, r.subscriber_id, r.payment_id, r.amount, r.currency, r.reason, r.status, r.admin_note,
             r.refund_method, r.created_at, r.resolved_at, r.resolved_by, r.refunded_amount, r.decision_note, r.escalated_at, r.escalated_by,
             r.blamed_staff_id, r.blame_note, r.deleted_at, r.refunded_at, r.course_item, r.refund_type, r.ticket_id, r.ticket_code,
             (r.ticket_history IS NOT NULL) AS has_ticket_history,
             s.name AS subscriber_name, s.email AS subscriber_email, s.phone AS subscriber_phone,
             p.payment_type, p.payment_method, p.date AS payment_date
      FROM refund_requests r
      JOIN subscribers s ON s.id = r.subscriber_id
      LEFT JOIN payments p ON p.id = r.payment_id AND p.tenant_id=r.tenant_id AND p.deleted_at IS NULL
      WHERE r.tenant_id=? AND s.tenant_id=r.tenant_id
    `;
    const params = [tenantId];
    // Narrowed to whose customers they are. The 'all' roles — accountant, the
    // managers — get an empty clause and keep the whole queue.
    const refundScope = resolveFinancialScope(req, { allowAssigned: true });
    const scoped = financialScopeClause(refundScope, { branchColumn: 's.branch_id', subscriberAlias: 's' });
    sql += scoped.sql;
    params.push(...scoped.params);
    if (status && status !== 'all') { sql += ' AND r.status = ?'; params.push(status); }
    // Unresolved first: a work queue that is cut at 500 must cut off the finished ones, not the oldest open ones.
    sql += " ORDER BY (r.status IN ('PENDING','HANDLING')) DESC, r.created_at DESC LIMIT 500";
    const [rows] = await pool.query(sql, params);
    res.json(rows);
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// The history of the problem a refund came from (the list carries only a flag: it can be long).
router.get('/api/admin/refund-requests/:id/ticket-history', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'manage_inbox'), async (req, res) => {
  try {
    const tenantId = req.tenantId || resolveTenantId(req) || DEFAULT_TENANT_ID;
    const refundScope = resolveFinancialScope(req, { allowAssigned: true });
    const scoped = financialScopeClause(refundScope, { branchColumn: 's.branch_id', subscriberAlias: 's' });
    const [[row]] = await pool.query(
      `SELECT r.ticket_id, r.ticket_code, r.ticket_history FROM refund_requests r JOIN subscribers s ON s.id = r.subscriber_id AND s.tenant_id=r.tenant_id
        WHERE r.tenant_id=? AND r.id=?${scoped.sql} LIMIT 1`, [tenantId, req.params.id, ...scoped.params]);
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({ ticketId: row.ticket_id, ticketCode: row.ticket_code, history: row.ticket_history || '' });
  } catch (e) { logger.error('[refund ticket-history]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// NOTE: refund approval/rejection is handled by PUT /api/admin/finance/refunds/:id
// in api/routes/finance.js (the endpoint CustomerInboxTab.tsx actually calls),
// which now uses the shared lib/refunds.js#applyRefundReversal(). A duplicate
// PATCH /api/admin/refund-requests/:id used to live here — confirmed to have
// zero frontend callers (grep across admin/ for 'refund-requests/' found only
// the unrelated POST .../by-admin creation endpoint) — and was removed rather
// than kept in sync with two copies of the same ~60 lines of financial logic.

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Weekly Performance Summary Email ─────────────────────────────
// Sent every Sunday at 8:00 AM Cairo time (UTC+2 or +3, from Intl) to all admin emails.
// Covers the last 7 days: revenue, new leads, new subscribers, top staff.
// ═══════════════════════════════════════════════════════════════════════════
let _lastWeeklySummaryDate = '';
if (ROUTE_LOCAL_CRONS_ENABLED) setInterval(async () => {
  try {
    const now = new Date();
    const clock     = cairoClock(now);
    const cairoHour = Math.floor(clock.minutes / 60);
    const cairoDow  = new Date(`${clock.date}T00:00:00Z`).getUTCDay(); // 0=Sunday
    const today     = clock.date;
    if (cairoDow !== 0 || cairoHour !== 8 || today === _lastWeeklySummaryDate) return;
    _lastWeeklySummaryDate = today;

    const weekAgo = addDaysToDateOnly(today, -7);
    const weekAgoUtc = cairoDayStartUtc(weekAgo);

    // The week's money, in pounds (lib/weeklySummary.js): riyals and dollars at their stored pound value, certificates apart.
    const money = await weeklyMoney(pool, { tenantId: DEFAULT_TENANT_ID, today }).catch(() => ({ totalEgp: 0, courseEgp: 0, certificateEgp: 0, previousTotalEgp: 0, changePct: null, unconverted: 0 }));

    // New leads
    const [[{ newLeads }]] = await pool.query(
      `SELECT COUNT(*) AS newLeads FROM leads WHERE tenant_id=? AND created_at >= ?`,
      [DEFAULT_TENANT_ID, weekAgoUtc]
    ).catch(() => [[{ newLeads: 0 }]]);

    // New subscribers
    const [[{ newSubs }]] = await pool.query(
      `SELECT COUNT(*) AS newSubs FROM subscribers WHERE tenant_id=? AND created_at >= ?`,
      [DEFAULT_TENANT_ID, weekAgoUtc]
    ).catch(() => [[{ newSubs: 0 }]]);

    // Conversion rate
    const convRate = newLeads > 0 ? Math.round((newSubs / newLeads) * 100) : 0;

    // Top 3 performing staff by commissions this week
    const [topStaff] = await pool.query(
      `SELECT s.name, COALESCE(SUM(c.commission_amount),0) AS earned
       FROM crm_commissions c
       LEFT JOIN staff s ON s.id=c.staff_id AND s.tenant_id=c.tenant_id
       WHERE c.tenant_id=? AND c.created_at >= ?
       GROUP BY c.staff_id ORDER BY earned DESC LIMIT 3`, [DEFAULT_TENANT_ID, weekAgo]
    ).catch(() => [[]]);

    const topStaffHtml = topStaff.length > 0
      ? topStaff.map((s, i) => `<li>${['🥇','🥈','🥉'][i]} <strong>${s.name || 'غير معروف'}</strong> — ${Number(s.earned).toLocaleString()} ج</li>`).join('')
      : '<li>لا توجد بيانات</li>';

    const revenueChange = money.changePct === null ? 'N/A' : money.changePct.toFixed(1);
    const revenueArrow = money.totalEgp >= money.previousTotalEgp ? '📈' : '📉';
    const moneySplit = `كورسات ${Number(money.courseEgp).toLocaleString()} · شهادات ${Number(money.certificateEgp).toLocaleString()}${money.otherEgp ? ` · أخرى ${Number(money.otherEgp).toLocaleString()}` : ''}`
      + (money.unconverted ? ` · ${money.unconverted} دفعة بعملة أجنبية من غير قيمة بالجنيه مش محسوبة` : '');

    const adminEmails = (process.env.ADMIN_EMAILS || '').split(',').filter(Boolean);
    if (!adminEmails.length) return;

    const subject = `📊 التقرير الأسبوعي — ${today} | معهد الدراسات النفسية`;
    const html = `
      <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:600px;margin:0 auto;background:#f8fafc;padding:24px;border-radius:12px">
        <h2 style="color:#1e3a5f;margin-bottom:4px">📊 التقرير الأسبوعي</h2>
        <p style="color:#64748b;font-size:13px">الفترة: ${weekAgo} ← ${today}</p>
        <hr style="border:none;border-top:2px solid #e2e8f0;margin:16px 0">

        <table style="width:100%;border-collapse:collapse">
          <tr>
            <td style="padding:12px;background:#fff;border-radius:8px;text-align:center;width:25%">
              <div style="font-size:24px;font-weight:900;color:#10b981">${Number(money.totalEgp).toLocaleString()}</div>
              <div style="font-size:11px;color:#64748b">تحصيل الأسبوع (ج)</div>
              <div style="font-size:11px;color:#64748b">${moneySplit}</div>
              <div style="font-size:11px">${revenueArrow} ${revenueChange}% من الأسبوع السابق</div>
            </td>
            <td style="width:8px"></td>
            <td style="padding:12px;background:#fff;border-radius:8px;text-align:center;width:25%">
              <div style="font-size:24px;font-weight:900;color:#3b82f6">${Number(newLeads)}</div>
              <div style="font-size:11px;color:#64748b">ليدات جديدة</div>
            </td>
            <td style="width:8px"></td>
            <td style="padding:12px;background:#fff;border-radius:8px;text-align:center;width:25%">
              <div style="font-size:24px;font-weight:900;color:#8b5cf6">${Number(newSubs)}</div>
              <div style="font-size:11px;color:#64748b">مشتركون جدد</div>
            </td>
            <td style="width:8px"></td>
            <td style="padding:12px;background:#fff;border-radius:8px;text-align:center;width:25%">
              <div style="font-size:24px;font-weight:900;color:#f59e0b">${convRate}%</div>
              <div style="font-size:11px;color:#64748b">معدل التحويل</div>
            </td>
          </tr>
        </table>

        <div style="background:#fff;border-radius:8px;padding:16px;margin-top:16px">
          <h3 style="color:#374151;margin:0 0 10px">🏆 أفضل الموظفين هذا الأسبوع</h3>
          <ul style="padding-right:20px;margin:0;color:#374151;line-height:2">${topStaffHtml}</ul>
        </div>

        <p style="color:#94a3b8;font-size:11px;text-align:center;margin-top:20px">
          هذا التقرير يُرسَل تلقائياً كل أحد الساعة 8 صباحاً — معهد الدراسات النفسية
        </p>
      </div>`;

    for (const email of adminEmails) {
      await sendEmail({ to: email, subject, html, category: 'staff_alert' }).catch(e =>
        logger.warn('[WeeklyEmail] send error:', e.message)
      );
    }
    logger.info(`[WeeklyEmail] Sent to ${adminEmails.length} admin(s) for week ${today}`);
  } catch (e) { logger.warn('[WeeklyEmail] error:', e.message); }
}, 60 * 60 * 1000);

module.exports = router;
