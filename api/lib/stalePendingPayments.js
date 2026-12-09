'use strict';
// «الدفعة المعلّقة أكتر من 3 أيام ليها مسئول» (9 Dec 2026, the plan the owner approved). A payment recorded into anything but the Dokki desk boxes waits for
// the accountant to confirm it against the transfer that brought it (lib/paymentApprovalPolicy.js). One left waiting more than three days had nobody's name on
// it: the only alert was a route-local timer that was switched off. Now each accountant is told, by name, once a Cairo day, how many are waiting, for how much
// and since when — or, with no active accountant, the managers who may confirm any payment.

const { cairoToday } = require('./dates');
const { createNotification } = require('./notification');

const TITLE = 'دفعات مستنية تأكيدك من أكتر من 3 أيام';
const STALE_DAYS = 3;

/** The payments waiting more than STALE_DAYS days, per tenant: { count, egp, oldest }. */
async function stalePendingByTenant(db) {
  const [rows] = await db.query(
    `SELECT tenant_id, COUNT(*) AS n, COALESCE(SUM(amount_egp), 0) AS egp, MIN(created_at) AS oldest
       FROM payments
      WHERE status = 'pending' AND deleted_at IS NULL AND created_at < NOW() - INTERVAL ${STALE_DAYS} DAY
      GROUP BY tenant_id`);
  return rows.map(row => ({ tenantId: row.tenant_id, count: Number(row.n) || 0, egp: Math.round(Number(row.egp) || 0), oldest: row.oldest }));
}

/** Who answers for them: every active accountant; with none, the admins and managers. */
async function responsibleFor(db, tenantId) {
  const [staff] = await db.query(
    `SELECT id, LOWER(role) AS role FROM staff WHERE tenant_id = ? AND is_active = 1 AND deleted_at IS NULL AND LOWER(role) IN ('accountant', 'admin', 'manager')`,
    [tenantId]);
  const accountants = staff.filter(s => s.role === 'accountant');
  return (accountants.length ? accountants : staff).map(s => s.id);
}

/** Tells each responsible person once a Cairo day; a second run the same day (a restart) adds nothing. Returns how many were told. */
async function alertStalePendingPayments(db, { today = cairoToday() } = {}) {
  let told = 0;
  for (const tenant of await stalePendingByTenant(db)) {
    if (!tenant.count) continue;
    const oldest = tenant.oldest ? new Date(tenant.oldest).toISOString().slice(0, 10) : '';
    const message = `${tenant.count} دفعة مستنية التأكيد من أكتر من ${STALE_DAYS} أيام، مجموعها ${tenant.egp.toLocaleString('en-US')} جنيه، أقدمها من ${oldest}. أكّدها أو ارفضها من «المراجعة».`;
    for (const staffId of await responsibleFor(db, tenant.tenantId)) {
      const [[already]] = await db.query(
        'SELECT 1 AS ok FROM notifications WHERE tenant_id = ? AND recipient_staff_id = ? AND title = ? AND JSON_UNQUOTE(JSON_EXTRACT(data_json, \'$.day\')) = ? LIMIT 1',
        [tenant.tenantId, staffId, TITLE, today]);
      if (already) continue;
      await createNotification('warning', TITLE, message, { link: '/dashboard?tab=orders', day: today, count: tenant.count, egp: tenant.egp }, tenant.tenantId, staffId);
      told += 1;
    }
  }
  return told;
}

module.exports = { alertStalePendingPayments, stalePendingByTenant, responsibleFor, TITLE, STALE_DAYS };
