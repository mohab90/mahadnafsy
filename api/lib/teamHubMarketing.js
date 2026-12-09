'use strict';

/**
 * «تقارير وأداء التسويق» in the one shape of every department's page (lib/teamHub.js, 25 Nov 2026). Marketing's «team» is its lead sources: each source with the
 * leads it brought in the period, how many were reached, became interested and converted, and the course money those clients paid in the period. Above them: the
 * leads, the conversion, the money, the leads nobody touched for two days — and, for whoever already reads the books (view_financial), the marketing spend of the
 * period (expenses of the marketing category) and what a lead and a conversion cost. The leads and the money are narrowed to what the viewer may see, as the old
 * «نظرة عامة» of مركز التسويق did (GET /api/admin/marketing/overview).
 */
const { pool } = require('./db');
const { addDaysToDateOnly, cairoDayBoundsUtc, sqlCairoWall } = require('./dates');
const { leadScope } = require('./leadAccess');
const { salesPaymentSql } = require('./salesMoney');
const { financialScopeClause, resolveFinancialScope } = require('./financialScope');
const { leadSourceLabel } = require('./leadSourceLabels');
const { loadExpenseCategories } = require('./expenseCategories');
const { hasPermission } = require('../constants/permissions');
const { INTERESTED_LEAD_STATUSES, CONVERTED_LIST, CONVERTED_SQL } = require('./leadStatuses');
const { paymentEgpSql } = require('./paymentEgp');

const sqlList = list => `(${list.map(status => `'${status}'`).join(',')})`;
const { num, pct, change, previousRange, rank, kpi, daySeries, alertIf } = require('./teamHubKit');

// Interested counts the ones who went on to convert too: they were interested first.
const INTERESTED = sqlList([...INTERESTED_LEAD_STATUSES, ...CONVERTED_LIST]);
const CONVERTED = CONVERTED_SQL;
const MARKETING_LABEL = /تسويق|اعلان|إعلان|ads|marketing/i;

/** The expense codes that are marketing: MARKETING, and any category of the institute's own list named for marketing or ads. */
const marketingCodes = categories => [...new Set(['MARKETING', ...categories.filter(item => MARKETING_LABEL.test(item.label) || MARKETING_LABEL.test(item.code)).map(item => item.code)])];

async function figures(viewer, { tenantId, from, to }) {
  const leads = leadScope(viewer, 'l');
  const money = financialScopeClause(resolveFinancialScope(viewer, { allowAssigned: true }), { branchColumn: 'p.branch_id', subscriberAlias: 's' });
  const [fromUtc, toUtc] = cairoDayBoundsUtc(from, to);
  const dayAfter = addDaysToDateOnly(to, 1);
  const [[bySource], [[paid]], [revenueBySource]] = await Promise.all([
    leads.none ? [[]] : pool.query(
      `SELECT COALESCE(NULLIF(l.source, ''), 'غير محدد') AS source, COUNT(*) AS leads,
              -- «اتكلمنا معاهم» is what the sales hub counts: a call or message logged on the lead (lib/teamDailyReport.js), not a status moved off «جديد»
              -- (9 Dec 2026 report: the two screens meant two things by one word).
              SUM(EXISTS(SELECT 1 FROM communications c WHERE c.tenant_id = l.tenant_id AND c.lead_id = l.id)) AS contacted,
              SUM(l.status IN ${INTERESTED}) AS interested, SUM(l.status IN ${CONVERTED}) AS converted
         FROM leads l WHERE l.tenant_id = ? AND l.hidden = 0${leads.sql} AND l.created_at >= ? AND l.created_at < ? GROUP BY 1`,
      [tenantId, ...leads.params, fromUtc, toUtc]),
    pool.query(
      `SELECT COALESCE(SUM(${paymentEgpSql('p')}), 0) AS revenue, COUNT(*) AS payments
         FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.status IN ('paid','confirmed') AND p.deleted_at IS NULL AND ${paymentEgpSql('p')} > 0 AND ${salesPaymentSql('p')}${money.sql} AND p.date >= ? AND p.date < ?`,
      [tenantId, ...money.params, from, dayAfter]),
    // The money of the period by the source of the client's lead.
    pool.query(
      `SELECT COALESCE(NULLIF(l.source, ''), 'غير محدد') AS source, SUM(${paymentEgpSql('p')}) AS revenue
         FROM payments p JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
         JOIN leads l ON l.id = s.lead_id AND l.tenant_id = s.tenant_id
        WHERE p.tenant_id = ? AND p.status IN ('paid','confirmed') AND p.deleted_at IS NULL AND ${paymentEgpSql('p')} > 0 AND ${salesPaymentSql('p')}${money.sql}${leads.sql}
          AND p.date >= ? AND p.date < ? GROUP BY 1`,
      [tenantId, ...money.params, ...leads.params, from, dayAfter]),
  ]);
  return { bySource, revenue: Math.round(num(paid?.revenue)), payments: num(paid?.payments), revenueBySource };
}

async function marketingHub({ tenantId, from, to, viewer }) {
  const who = viewer || { tenantId, staffRecord: null, isSuperAdmin: true };
  const seesSpend = Boolean(who.isSuperAdmin) || hasPermission(who.staffRecord, 'view_financial');
  const previous = previousRange(from, to);
  const leads = leadScope(who, 'l');
  const [fromUtc, toUtc] = cairoDayBoundsUtc(from, to);
  const [now, before, [line], [[stale]], spend] = await Promise.all([
    figures(who, { tenantId, from, to }),
    figures(who, { tenantId, from: previous.from, to: previous.to }),
    leads.none ? [[]] : pool.query(
      `SELECT DATE_FORMAT(${sqlCairoWall('l.created_at')}, '%Y-%m-%d') AS k, COUNT(*) AS v, SUM(l.status IN ${CONVERTED}) AS v2
         FROM leads l WHERE l.tenant_id = ? AND l.hidden = 0${leads.sql} AND l.created_at >= ? AND l.created_at < ? GROUP BY k`, [tenantId, ...leads.params, fromUtc, toUtc]),
    leads.none ? [[{ n: 0 }]] : pool.query(
      `SELECT COUNT(*) AS n FROM leads l WHERE l.tenant_id = ? AND l.hidden = 0${leads.sql}
          AND LOWER(COALESCE(NULLIF(l.status, ''), 'new')) = 'new' AND l.created_at < NOW() - INTERVAL 2 DAY`, [tenantId, ...leads.params]),
    seesSpend ? spendOf(tenantId, from, to, previous) : Promise.resolve(null),
  ]);
  const revenueBy = new Map();
  for (const row of now.revenueBySource) { const label = leadSourceLabel(row.source); revenueBy.set(label, (revenueBy.get(label) || 0) + num(row.revenue)); }
  const merged = new Map();
  for (const row of now.bySource) {
    const label = leadSourceLabel(row.source);
    const into = merged.get(label) || { id: label, name: label, leads: 0, contacted: 0, interested: 0, converted: 0 };
    into.leads += num(row.leads); into.contacted += num(row.contacted); into.interested += num(row.interested); into.converted += num(row.converted);
    merged.set(label, into);
  }
  const prevBy = new Map();
  for (const row of before.bySource) { const label = leadSourceLabel(row.source); prevBy.set(label, (prevBy.get(label) || 0) + num(row.leads)); }
  const rows = [...merged.values()].map(row => ({
    ...row, drill: false, contactRate: pct(row.contacted, row.leads), conversion: pct(row.converted, row.leads), revenueEgp: Math.round(revenueBy.get(row.name) || 0),
    changes: { leads: change(row.leads, prevBy.get(row.name) ?? null) },
  }));
  rank(rows, 'leads');
  const sum = (list, key) => list.reduce((total, row) => total + num(row[key]), 0);
  const total = sum(rows, 'leads'); const converted = sum(rows, 'converted');
  const prevTotal = sum(before.bySource, 'leads'); const prevConverted = sum(before.bySource, 'converted');
  // A lead does not cost under five pounds: below that the ads are not in the books, and the cost is not one to decide on (6 Dec 2026, L8: «تكلفة الليد 1 ج»
  // from 201 pounds of marketing expenses over 12,000 leads). The figure stays, said to be partial, with an alert to record the ads.
  const cpl = total > 0 && spend?.now > 0 ? Math.round(spend.now / total) : null;
  const spendMissing = !!spend && total > 0 && (spend.now <= 0 || spend.now / total < MIN_REAL_LEAD_COST);
  const partial = spendMissing ? { sub: 'ناقص: مصروف الإعلانات مش متسجل كله' } : {};
  return {
    rowLabel: 'المصدر',
    kpis: [
      kpi('leads', 'ليدز جديدة', total, 'int', { before: prevTotal }),
      kpi('contacted', 'من ليدز الفترة اتكلمنا معاهم', sum(rows, 'contacted'), 'int', { sub: `${pct(sum(rows, 'contacted'), total) ?? 0}% من الليدز` }),
      kpi('interested', 'مهتمين', sum(rows, 'interested'), 'int'),
      kpi('converted', 'اتحوّلوا عملاء', converted, 'int', { before: prevConverted, tone: 'emerald' }),
      kpi('conversion', 'نسبة التحويل', pct(converted, total), 'pct', { before: pct(prevConverted, prevTotal), tone: 'indigo' }),
      kpi('revenue', 'إيراد محصّل', now.revenue, 'egp', { before: before.revenue, tone: 'emerald', sub: `${now.payments} دفعة` }),
      ...(spend ? [
        kpi('spend', 'مصروف التسويق', spend.now, 'egp', { before: spend.before, goodWhenUp: false, sub: 'من مصروفات بند التسويق' }),
        kpi('cpl', 'تكلفة الليد', cpl, 'egp', { goodWhenUp: false, ...partial }),
        kpi('cpa', 'تكلفة العميل', converted > 0 && spend.now > 0 ? Math.round(spend.now / converted) : null, 'egp', { goodWhenUp: false, ...partial }),
      ] : []),
    ],
    columns: [
      { key: 'leads', label: 'ليدز', format: 'int', trend: true }, { key: 'contactRate', label: 'اتكلمنا معاهم', format: 'pct' },
      { key: 'interested', label: 'مهتمين', format: 'int' }, { key: 'converted', label: 'اتحوّلوا', format: 'int' },
      { key: 'conversion', label: 'نسبة التحويل', format: 'pct' }, { key: 'revenueEgp', label: 'إيراد عملاءه', format: 'egp' },
    ],
    rows,
    podiumKey: 'converted',
    alerts: [
      ...alertIf(stale?.n, { key: 'untouched', tone: 'amber', text: `${num(stale?.n)} ليد جديد من أكتر من يومين محدش كلمه`, to: '/dashboard/leads' }),
      ...alertIf(spendMissing ? 1 : 0, { key: 'spend-missing', tone: 'amber', text: `مصروف التسويق المسجل في الفترة ${Math.round(spend?.now || 0).toLocaleString('en-US')} ج بس لـ ${total.toLocaleString('en-US')} ليد — سجّل مصروف الإعلانات في المصروفات (بند التسويق) علشان تكلفة الليد والعميل تبقى حقيقية`, to: '/dashboard/financial/expenses' }),
    ],
    series: { label: 'الليدز يوم بيوم', format: 'int', secondLabel: 'اتحوّلوا', ...daySeries(from, to, line, { second: true }) },
    breakdowns: [
      { key: 'funnel', title: 'مسار الليد', format: 'int', rows: [
        { label: 'الليدز الواردة', value: total }, { label: 'اتكلمنا معاهم', value: sum(rows, 'contacted') },
        { label: 'مهتمين', value: sum(rows, 'interested') }, { label: 'اتحوّلوا عملاء', value: converted },
      ].map(step => ({ ...step, sub: `(${pct(step.value, total) ?? 0}%)` })) },
    ],
    note: `الليدز اللي اتسجلت في الفترة حسب مصدرها. «إيراد عملاءه» = الفلوس اللي دفعها في الفترة عملاء جم من المصدر ده.${spend ? ' تكلفة الليد = مصروف بند التسويق في الفترة ÷ الليدز الجديدة.' : ''}`,
    previous,
  };
}

const MIN_REAL_LEAD_COST = 5;

async function spendOf(tenantId, from, to, previous) {
  const codes = marketingCodes(await loadExpenseCategories(tenantId).catch(() => []));
  const marks = codes.map(() => '?').join(',');
  const [[row]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN e.date >= ? AND e.date < ? THEN COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0)) END), 0) AS cur,
            COALESCE(SUM(CASE WHEN e.date >= ? AND e.date < ? THEN COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0)) END), 0) AS prev
       FROM expenses e WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND UPPER(e.category) IN (${marks}) AND e.date >= ? AND e.date < ?`,
    [from, addDaysToDateOnly(to, 1), previous.from, addDaysToDateOnly(previous.to, 1), tenantId, ...codes, previous.from, addDaysToDateOnly(to, 1)]);
  return { now: Math.round(num(row?.cur)), before: Math.round(num(row?.prev)) };
}

module.exports = { marketingHub, marketingCodes };
