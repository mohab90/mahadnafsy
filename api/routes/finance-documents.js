'use strict';

const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const logger = require('../lib/logger').child({ module: 'finance-documents-route' });
const { pool } = require('../lib/db');
const { isValidDateOnly, dateOnlyInTimeZone, cairoDayBoundsUtc } = require('../lib/dates');
const { resolveFinancialScope } = require('../lib/financialScope');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { bulkOperationLimiter } = require('../middleware/rateLimits');

const view = [requireAuth, requireAdminOrStaff, requirePermission('view_financial')];
const dateRange = query => {
  const to = String(query.to || dateOnlyInTimeZone());
  const from = String(query.from || `${to.slice(0, 4)}-01-01`);
  if (!isValidDateOnly(from) || !isValidDateOnly(to) || from > to) return null;
  const days = (new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000;
  return days <= 366 ? { from, to } : null;
};

router.get('/api/admin/finance/documents', ...view, async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    const range = dateRange(req.query);
    if (!range) return res.status(400).json({ error: 'A valid date range up to 366 days is required' });
    const type = String(req.query.type || '').toLowerCase();
    if (type && !['invoice', 'credit_note'].includes(type)) {
      return res.status(400).json({ error: 'Invalid document type' });
    }
    // range is in Cairo days; issued_at holds an instant (or a picked day at
    // UTC midnight, which falls inside the same Cairo day either way).
    const params = [req.tenantId, ...cairoDayBoundsUtc(range.from, range.to)];
    let where = 'fd.tenant_id=? AND fd.issued_at >= ? AND fd.issued_at < ?';
    if (scope.branchId) { where += ' AND fd.branch_id=?'; params.push(scope.branchId); }
    if (type) { where += ' AND fd.document_type=?'; params.push(type); }
    const [rows] = await pool.query(
      `SELECT fd.id,fd.document_type,fd.document_number,fd.source_type,fd.source_id,
              fd.related_document_id,fd.amount,fd.currency,fd.issued_at,fd.issued_by,fd.branch_id,
              p.subscriber_id,s.name AS subscriber_name
         FROM financial_documents fd
         LEFT JOIN payments p ON fd.source_type IN ('payment','payment_refund')
          AND p.id=fd.source_id AND p.tenant_id=fd.tenant_id
         LEFT JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
        WHERE ${where}
        ORDER BY fd.issued_at DESC,fd.document_number DESC LIMIT 2000`,
      params
    );
    res.json(rows);
  } catch (error) {
    logger.error(error.message);
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not load financial documents' });
  }
});

// «تقرير التقادم»: who owes and how long since they last paid, read from what clients owe (lib/unpaidClients.js allOwingClients → lib/outstandingBalances.js clientOwes), the one
// reading «أرصدة مستحقة», «المتأخرين» and the daily report use. It read the instalment plans, whose days were all ahead, so it showed «0 متأخر» in every band while the
// alert said 8.5 million were late, and it sent every instalment to the browser at once (5.5 million characters; the page stopped answering — 17 Dec 2026 live test).
// The bands and the totals are over everybody; the rows are a page (?limit=&offset=, ?band= one band), the longest silent first.
router.get('/api/admin/finance/ar-aging', requireAuth, requireAdminOrStaff, requirePermission('view_receivables'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    const { allOwingClients, agingBands, AGING_BANDS, LATE_DAYS, daysLateOf } = require('../lib/unpaidClients');
    const today = dateOnlyInTimeZone();
    const owing = await allOwingClients(pool, { tenantId: req.tenantId, branchId: scope.branchId || null, today });
    const { bands, total } = agingBands(owing);
    const band = AGING_BANDS.find(entry => entry.key === String(req.query.band || ''));
    const lower = band ? (AGING_BANDS[AGING_BANDS.indexOf(band) - 1]?.upTo ?? -1) : -1;
    const listed = owing
      .filter(row => !band || ((Number(row.sinceDays) || 0) > lower && (Number(row.sinceDays) || 0) <= band.upTo))
      .sort((a, b) => (Number(b.sinceDays) || 0) - (Number(a.sinceDays) || 0) || b.outstanding - a.outstanding);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 1000);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const rows = listed.slice(offset, offset + limit).map(row => ({
      subscriberId: row.id, subscriberName: row.name || '—', subscriberPhone: row.phone || '', code: row.code, branch: row.branch,
      outstanding: row.outstanding, ...(row.unconverted ? { unconverted: row.unconverted } : {}),
      lastPaid: row.lastPaid, sinceDays: row.sinceDays, daysOverdue: daysLateOf(row), officerName: row.officerName || null,
    }));
    res.json({ asOf: today, branch: scope.branch, branchId: scope.branchId, lateDays: LATE_DAYS, bands, total, rows, count: listed.length, limit, offset });
  } catch (error) {
    logger.error(error.message);
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not load accounts receivable aging' });
  }
});

router.get('/api/admin/finance/audit-package', requireAuth, requireAdminOrStaff, requirePermission('view_profit_reports'), bulkOperationLimiter, async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, { requestedBranch: req.query.branch || null });
    const range = dateRange(req.query);
    if (!range) return res.status(400).json({ error: 'A valid date range up to 366 days is required' });
    const branchSql = scope.branchId ? ' AND branch_id=?' : '';
    const params = scope.branchId
      ? [req.tenantId, range.from, range.to, scope.branchId]
      : [req.tenantId, range.from, range.to];
    // The documents and the audit log are held against UTC instants, the
    // journal against its entry_date — a calendar day — so they bound apart.
    const [fromUtc, toUtc] = cairoDayBoundsUtc(range.from, range.to);
    const instantParams = scope.branchId
      ? [req.tenantId, fromUtc, toUtc, scope.branchId]
      : [req.tenantId, fromUtc, toUtc];
    const [documents, journals, audit] = await Promise.all([
      pool.query(
        `SELECT id,document_type,document_number,source_type,source_id,related_document_id,
                amount,currency,issued_at,issued_by,branch_id
           FROM financial_documents
          WHERE tenant_id=? AND issued_at >= ? AND issued_at < ?${branchSql}
          ORDER BY issued_at,id LIMIT 10000`,
        instantParams
      ).then(([rows]) => rows),
      pool.query(
        `SELECT je.id,je.ref_type,je.ref_id,je.entry_date,je.description,je.total_debit,
                je.total_credit,je.posted_by,je.branch_id,je.created_at,
                JSON_ARRAYAGG(JSON_OBJECT(
                  'account_code',jel.account_code,'account_name',jel.account_name,
                  'debit',jel.debit,'credit',jel.credit
                )) AS journal_lines
           FROM journal_entries je
           JOIN journal_entry_lines jel ON jel.entry_id=je.id
          WHERE je.tenant_id=? AND je.entry_date BETWEEN ? AND ?${scope.branchId ? ' AND je.branch_id=?' : ''}
          GROUP BY je.id ORDER BY je.entry_date,je.id LIMIT 10000`,
        params
      ).then(([rows]) => rows),
      pool.query(
        `SELECT id,entity_type,entity_id,action,old_json,new_json,amount,actor,created_at
           FROM financial_audit_log
          WHERE tenant_id=? AND created_at >= ? AND created_at < ?
          ORDER BY created_at,id LIMIT 10000`,
        instantParams.slice(0, 3)
      ).then(([rows]) => rows),
    ]);
    const packageData = {
      schemaVersion: 1,
      tenantId: req.tenantId,
      scope: { branch: scope.branch, branchId: scope.branchId },
      range,
      generatedAt: new Date().toISOString(),
      generatedBy: req.user?.email || req.user?.uid,
      documents,
      journals,
      financialAudit: audit,
    };
    const canonical = JSON.stringify(packageData);
    const payload = { ...packageData, sha256: crypto.createHash('sha256').update(canonical).digest('hex') };
    res.set('Content-Disposition', `attachment; filename="finance-audit-${range.from}-${range.to}.json"`);
    res.set('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify(payload));
  } catch (error) {
    logger.error(error.message);
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not build financial audit package' });
  }
});

module.exports = router;
