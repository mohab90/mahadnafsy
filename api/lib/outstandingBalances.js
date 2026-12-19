'use strict';
// Who owes the institute money, and how much — read by «أرصدة مستحقة», the payment reminders, the period statement (lib/financeStatement.js) and the weekly branch report.
//
// 1 Dec 2026, the owner: what a client owes is read from one function everywhere, the client page's (lib/clientItems.js): each item they hold at the price agreed for it, less
// what was paid here and before the system. This list and the weekly report each added payments.course_expected up in SQL, so a client who holds a course and never paid owed
// nothing, a price changed on the client did not count, and money paid before the system came off another course's debt.
const { pool } = require('./db');
const { clientItems, isCoursePayment, itemKeyOf } = require('./clientItems');
const { loadMoneyCatalogue } = require('./clientMoneyItems');
const { clientCurrency } = require('./clientMarket');
const { loadItemMoney } = require('./itemMoney');
const { safeDateOnly } = require('./dates');
const { egpOf } = require('./paymentEgp');
const { isPlaceholderClient } = require('./placeholderClient');

// Past this many clients the tables are read whole rather than by a list of ids.
const READ_WHOLE_ABOVE = 1000;

/**
 * Every active client of the scope with the items they hold (clientItems) and, on each that still owes, `since`: the day of its first payment, else of its enrolment, else the client's own.
 * `where`/`params` narrow the clients (alias s); `before` (a day) counts only what was paid before it. Returns { clients, rates }.
 * The old import's placeholder accounts (lib/placeholderClient.js: the name is an invented …@mahad.com address and the phone a filler) are left out, so no debt
 * figure counts them (17 Dec 2026 live test: they topped «أرصدة مستحقة» at 60–77 thousand each); `withPlaceholders` keeps them, for a check that wants them.
 */
async function loadClientBalances(db, { tenantId, where = '', params = [], before = null, withPlaceholders = false }) {
  const [read] = await db.query(
    `SELECT s.id, s.name, s.email, s.phone, s.client_code, s.branch, s.market, s.assigned_sales_name, s.assigned_cs_id, s.assigned_cs_name, s.created_at
       FROM subscribers s WHERE s.tenant_id=? AND s.is_active=1 AND s.deleted_at IS NULL${where}`, [tenantId, ...params]);
  const rows = withPlaceholders ? read : read.filter(row => !isPlaceholderClient(row));
  if (!rows.length) return { clients: [], rates: { EGP: 1 } };
  const ids = rows.length > READ_WHOLE_ABOVE ? null : rows.map(row => row.id);
  const some = ids ? ' AND subscriber_id IN (?)' : '';
  const [catalogue, money, [payments], [enrolments]] = await Promise.all([
    loadMoneyCatalogue(db, tenantId),
    loadItemMoney(db, { tenantId, subscriberIds: ids }),
    db.query(
      `SELECT subscriber_id, course_id, bundle_id, amount, currency, payment_type, course_expected, DATE_FORMAT(\`date\`, '%Y-%m-%d') AS paid_day, status FROM payments
        WHERE tenant_id=? AND deleted_at IS NULL${before ? ' AND date < ?' : ''}${some} ORDER BY date, created_at`, [tenantId, ...(before ? [before] : []), ...(ids ? [ids] : [])]),
    db.query(`SELECT subscriber_id, course_id, bundle_id, enrolled_at FROM enrollments WHERE tenant_id=? AND status='active'${some}`, [tenantId, ...(ids ? [ids] : [])]),
  ]);
  const of = list => { const map = new Map(); for (const row of list) { if (!map.has(row.subscriber_id)) map.set(row.subscriber_id, []); map.get(row.subscriber_id).push(row); } return map; };
  const paymentsOf = of(payments); const enrolmentsOf = of(enrolments);
  const clients = rows.map(row => {
    const held = enrolmentsOf.get(row.id) || [];
    const own = money.get(row.id);
    const paymentHistory = (paymentsOf.get(row.id) || []).map(p => ({
      courseId: p.course_id || null, bundleId: p.bundle_id || null, amount: Number(p.amount) || 0, currency: p.currency || 'EGP',
      paymentType: (p.payment_type || 'other').toLowerCase(), courseExpected: p.course_expected != null ? Number(p.course_expected) : undefined,
      at: p.paid_day || '', status: p.status || 'paid',
    }));
    const client = {
      branch: row.branch, market: row.market, phone: row.phone, paymentHistory, customPrices: own?.customPrices || {}, priorPaid: own?.priorPaid || {},
      enrolledCourseIds: [...new Set(held.map(e => e.course_id).filter(Boolean).map(String))], enrolledBundleIds: [...new Set(held.map(e => e.bundle_id).filter(Boolean).map(String))],
    };
    const items = clientItems(client, catalogue, clientCurrency(client)).map(item => {
      const inItem = key => key === item.item || (item.isTrack && item.courseIds.includes(key));
      // Asked of a debt only: an item with nothing left has no age. The payments come in date order, so the first is the earliest.
      if (!(item.remaining > 0)) return { ...item, since: null };
      const paid = paymentHistory.find(p => p.at && isCoursePayment(p) && ['paid', 'pending'].includes(p.status) && inItem(String(itemKeyOf(p))));
      const enrolled = paid ? null : held.filter(e => e.enrolled_at && inItem(e.bundle_id ? `bundle:${e.bundle_id}` : String(e.course_id))).map(e => safeDateOnly(e.enrolled_at)).sort()[0];
      return { ...item, since: paid?.at || enrolled || safeDateOnly(row.created_at) };
    });
    return { row, items };
  });
  return { clients, rates: catalogue.rates };
}

const round2 = value => Math.round(value * 100) / 100;

/**
 * What one client owes, from their items (loadClientBalances): { expected, paid, outstanding } in pounds at the tenant's rates, and `unconverted` — what is owed in a
 * currency with no rate, per currency, never added as pounds. Null when they owe nothing. The one sum every debt figure reads («أرصدة مستحقة», «تقرير التقادم»,
 * «المتأخرين», the daily report): each used to add the items up on its own.
 */
function clientOwes(items, rates) {
  let expected = 0; let paid = 0; let outstanding = 0;
  const unconverted = {};
  for (const item of items) {
    if (!(item.remaining > 0)) continue;
    if (egpOf(1, item.currency, rates) === null) { unconverted[item.currency] = round2((unconverted[item.currency] || 0) + item.remaining); continue; }
    expected += egpOf(item.expected, item.currency, rates);
    paid += egpOf(item.paid, item.currency, rates);
    outstanding += egpOf(item.remaining, item.currency, rates);
  }
  if (!(outstanding > 0) && !Object.keys(unconverted).length) return null;
  return { expected: round2(expected), paid: round2(paid), outstanding: round2(outstanding), unconverted };
}

/** The clients who owe, most first, in pounds at the tenant's rates; what is owed in a currency with no rate is on the row as `unconverted`, never added as pounds. */
async function loadOutstandingBalances(tenantId, subscriberIds = null, scope = null, limit = null) {
  if (subscriberIds && !subscriberIds.length) return [];
  const params = [];
  let where = '';
  if (subscriberIds) { where += ' AND s.id IN (?)'; params.push(subscriberIds); }
  if (scope?.branchId) { where += ' AND s.branch_id=?'; params.push(scope.branchId); }
  else if (scope?.kind === 'assigned_both') {
    where += ' AND (s.assigned_sales_id=? OR s.assigned_cs_id=?)';
    params.push(scope.staffId, scope.staffId);
  } else if (scope?.kind === 'assigned_sales' || scope?.kind === 'assigned_cs') {
    where += ` AND s.${scope.kind === 'assigned_sales' ? 'assigned_sales_id' : 'assigned_cs_id'}=?`;
    params.push(scope.staffId);
  }
  const { clients, rates } = await loadClientBalances(pool, { tenantId, where, params });
  const owing = [];
  for (const { row, items } of clients) {
    const owes = clientOwes(items, rates);
    if (!owes) continue;
    owing.push({
      id: row.id, name: row.name, email: row.email, phone: row.phone, client_code: row.client_code, assigned_sales_name: row.assigned_sales_name, assigned_cs_name: row.assigned_cs_name,
      total_expected: owes.expected, total_paid: owes.paid, outstanding: owes.outstanding, ...(Object.keys(owes.unconverted).length ? { unconverted: owes.unconverted } : {}),
    });
  }
  owing.sort((a, b) => b.outstanding - a.outstanding);
  return limit ? owing.slice(0, limit) : owing;
}

module.exports = { loadClientBalances, loadOutstandingBalances, clientOwes };
